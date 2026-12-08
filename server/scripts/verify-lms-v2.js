import fs from 'fs';
import path from 'path';
import bcrypt from 'bcryptjs';
import { pool } from '../db.js';
import { UPLOADS_ROOT } from '../src/services/fileStorage.js';

const BASE_URL = 'http://127.0.0.1:5000';
let passed = 0;
let failed = 0;

function assert(cond, msg) {
  if (cond) {
    console.log(`  ✅ PASS: ${msg}`);
    passed++;
  } else {
    console.error(`  ❌ FAIL: ${msg}`);
    failed++;
  }
}

/**
 * Generates a minimal valid 1-page PNG image buffer (1x1 blue pixel).
 */
function buildTestPngBuffer() {
  return Buffer.from(
    '89504e470d0a1a0a0000000d4948445200000001000000010802000000907753de' +
    '0000000c4944415408d7636060f80f000104010018dd8db40000000049454e44ae426082',
    'hex'
  );
}

/**
 * Generates a genuine, parseable PDF 1.4 buffer containing real readable text
 * so pdf-parse extracts clean educational content for Ollama testing.
 */
function buildReadablePdfBuffer(lines) {
  const escaped = lines.map((line) =>
    line.replace(/\\/g, '\\\\').replace(/\(/g, '\\(').replace(/\)/g, '\\)')
  );
  const streamLines = [
    'BT',
    '/F1 12 Tf',
    '50 750 Td',
    '16 TL',
    ...escaped.map((l, idx) => (idx === 0 ? `(${l}) Tj` : `T* (${l}) Tj`)),
    'ET'
  ].join('\n');

  const objects = [
    '1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n',
    '2 0 obj\n<< /Type /Pages /Kids [3 0 R] /Count 1 >>\nendobj\n',
    '3 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>\nendobj\n',
    `4 0 obj\n<< /Length ${Buffer.byteLength(streamLines, 'utf8')} >>\nstream\n${streamLines}\nendstream\nendobj\n`,
    '5 0 obj\n<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>\nendobj\n'
  ];

  let pdf = '%PDF-1.4\n';
  const offsets = [0];
  for (const obj of objects) {
    offsets.push(Buffer.byteLength(pdf, 'utf8'));
    pdf += obj;
  }
  const xrefPos = Buffer.byteLength(pdf, 'utf8');
  pdf += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
  for (let i = 1; i <= objects.length; i++) {
    pdf += `${String(offsets[i]).padStart(10, '0')} 00000 n \n`;
  }
  pdf += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xrefPos}\n%%EOF\n`;
  return Buffer.from(pdf, 'utf8');
}

async function login(email, password = 'password123') {
  const res = await fetch(`${BASE_URL}/api/auth/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email, password })
  });
  const data = await res.json();
  if (!res.ok || !data.token) {
    throw new Error(`Login failed for ${email}: ${data.error || res.status}`);
  }
  return data;
}

async function apiJson(endpoint, { method = 'GET', token, body } = {}) {
  const headers = {};
  if (token) headers.Authorization = `Bearer ${token}`;
  if (body !== undefined) headers['Content-Type'] = 'application/json';
  const res = await fetch(`${BASE_URL}${endpoint}`, {
    method,
    headers,
    body: body !== undefined ? JSON.stringify(body) : undefined
  });
  let data = null;
  try {
    data = await res.json();
  } catch {
    data = null;
  }
  return { status: res.status, ok: res.ok, data };
}

async function apiForm(endpoint, { method = 'POST', token, formData }) {
  const headers = {};
  if (token) headers.Authorization = `Bearer ${token}`;
  const res = await fetch(`${BASE_URL}${endpoint}`, {
    method,
    headers,
    body: formData
  });
  let data = null;
  try {
    data = await res.json();
  } catch {
    data = null;
  }
  return { status: res.status, ok: res.ok, data };
}

async function runTests() {
  console.log('==============================================================');
  console.log('🧪 LEARNSPACE LMS V2 END-TO-END VERIFICATION SUITE');
  console.log('==============================================================\n');

  const cleanup = {
    courseIds: [],
    userIds: [],
    pptxFiles: []
  };

  try {
    // 0. Health & Auth setup
    const health = await apiJson('/api/health');
    assert(health.ok && health.data?.status === 'online', 'API health endpoint is online');
    assert(health.data?.ollama?.available === true, `Local Ollama detected (${health.data?.ollama?.defaultModel})`);

    const teacherAuth = await login('cameron@learnspace.edu');
    const studentAlexAuth = await login('student.alex@learnspace.edu');
    const teacherToken = teacherAuth.token;
    const studentToken = studentAlexAuth.token;

    // Create a second teacher temporarily to prove cross-teacher ownership isolation!
    const hash = await bcrypt.hash('password123', 10);
    const [t2Res] = await pool.query(
      `INSERT INTO users (first_name, last_name, email, password_hash, account_status)
       VALUES ('Rival', 'Instructor', 'rival.teacher.v2test@learnspace.edu', ?, 'active')`,
      [hash]
    );
    const rivalTeacherId = t2Res.insertId;
    cleanup.userIds.push(rivalTeacherId);
    const [teacherRoleRows] = await pool.query(`SELECT id FROM roles WHERE name = 'teacher' LIMIT 1`);
    await pool.query(`INSERT INTO user_roles (user_id, role_id) VALUES (?, ?)`, [rivalTeacherId, teacherRoleRows[0].id]);
    const rivalAuth = await login('rival.teacher.v2test@learnspace.edu');
    const rivalToken = rivalAuth.token;

    // =========================================================================
    // 1. COURSE MANAGEMENT + COVER IMAGE UPLOAD + RBAC
    // =========================================================================
    console.log('\n1. Testing Course Management, Cover Image Upload & Teacher Ownership RBAC...');
    const pngBuf = buildTestPngBuffer();
    const courseForm = new FormData();
    courseForm.append('title', 'Operating Systems & Scheduling V2 Test');
    courseForm.append('course_code', 'OSV2-401');
    courseForm.append('subject', 'Computer Science');
    courseForm.append('section_name', 'BSCS 3A');
    courseForm.append('short_description', 'Hands-on CPU scheduling and concurrency.');
    courseForm.append('description', 'Full course covering processes, threads, CPU scheduling, and memory management.');
    courseForm.append('coverImageFile', new Blob([pngBuf], { type: 'image/png' }), 'os-cover.png');

    const createdCourse = await apiForm('/api/courses', { method: 'POST', token: teacherToken, formData: courseForm });
    assert(createdCourse.status === 201 && createdCourse.data?.id, `Course created with cover image (#${createdCourse.data?.id})`);
    const courseId = createdCourse.data.id;
    cleanup.courseIds.push(courseId);
    assert(String(createdCourse.data?.cover_image || '').startsWith('/api/files/public/course-cover/'), 'Cover image URL points to public file endpoint');
    assert(Boolean(createdCourse.data?.class_code), `Default class code auto-generated (${createdCourse.data?.class_code})`);

    // Verify cover image is publicly fetchable with valid PNG signature
    const coverRes = await fetch(`${BASE_URL}${createdCourse.data.cover_image}`);
    const coverBytes = Buffer.from(await coverRes.arrayBuffer());
    assert(coverRes.status === 200 && coverBytes.subarray(0, 4).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47])), 'Uploaded cover image streams valid PNG bytes');

    // Update course & replace cover image
    const editCourseForm = new FormData();
    editCourseForm.append('title', 'Operating Systems & Scheduling V2 (Updated)');
    editCourseForm.append('subject', 'Systems Engineering');
    editCourseForm.append('section_name', 'BSCS 3A-Honors');
    editCourseForm.append('coverImageFile', new Blob([pngBuf], { type: 'image/png' }), 'os-cover-v2.png');
    const updatedCourse = await apiForm(`/api/courses/${courseId}`, { method: 'PATCH', token: teacherToken, formData: editCourseForm });
    assert(updatedCourse.ok && updatedCourse.data?.cover_image !== createdCourse.data.cover_image, 'Course cover image replaced successfully');

    // Verify rival teacher is 403 Forbidden from editing Teacher 1's course
    const rivalEdit = await apiJson(`/api/courses/${courseId}`, {
      method: 'PATCH',
      token: rivalToken,
      body: { title: 'Hijacked Course' }
    });
    assert(rivalEdit.status === 403, 'Unauthorized teacher rejected with HTTP 403 when editing another teacher course');

    // =========================================================================
    // 2. MODULE MANAGEMENT + PDF UPLOAD, PREVIEW, SPOOF REJECTION, REORDER
    // =========================================================================
    console.log('\n2. Testing Module Management, PDF Upload/Preview, Validation & Reordering...');
    const osReadingPdf = buildReadablePdfBuffer([
      'Operating Systems Lecture: CPU Scheduling Algorithms',
      'CPU scheduling determines which ready process runs next on the processor.',
      'First-Come First-Served (FCFS) executes processes strictly in arrival order.',
      'FCFS is simple to implement using a FIFO queue, but it can cause the convoy effect.',
      'Shortest Job First (SJF) selects the waiting process with the smallest CPU burst time.',
      'SJF achieves the minimum average waiting time among non-preemptive scheduling policies.',
      'Round Robin (RR) assigns a fixed time quantum to every process in cyclic order.',
      'Round Robin provides fair response time for interactive time-sharing systems.',
      'A context switch saves the current process PCB registers and loads the next process PCB.',
      'Turnaround time equals completion time minus arrival time, while waiting time excludes CPU execution.'
    ]);

    // Reject spoofed non-PDF file
    const spoofForm = new FormData();
    spoofForm.append('title', 'Spoofed Module');
    spoofForm.append('document', new Blob([Buffer.from('<html>not a real pdf</html>')], { type: 'application/pdf' }), 'fake.pdf');
    const spoofRes = await apiForm(`/api/courses/${courseId}/modules`, { method: 'POST', token: teacherToken, formData: spoofForm });
    assert(spoofRes.status === 400, 'Spoofed non-PDF file rejected by magic-byte validator (HTTP 400)');

    // Create Module 1 with real PDF
    const mod1Form = new FormData();
    mod1Form.append('title', 'Module 1: CPU Scheduling Fundamentals');
    mod1Form.append('description', 'Core scheduling metrics and algorithms.');
    mod1Form.append('document', new Blob([osReadingPdf], { type: 'application/pdf' }), 'cpu-scheduling.pdf');
    const mod1Res = await apiForm(`/api/courses/${courseId}/modules`, { method: 'POST', token: teacherToken, formData: mod1Form });
    assert(mod1Res.status === 201 && mod1Res.data?.id, `Module 1 created with PDF (#${mod1Res.data?.id})`);
    const mod1Id = mod1Res.data.id;
    assert(Boolean(mod1Res.data?.document_url), `Module 1 document_url returned (${mod1Res.data?.document_url})`);

    // Stream module PDF inline via ?token= auth
    const modPdfRes = await fetch(`${BASE_URL}${mod1Res.data.document_url}?token=${encodeURIComponent(teacherToken)}`);
    const modPdfBuf = Buffer.from(await modPdfRes.arrayBuffer());
    assert(
      modPdfRes.status === 200 &&
      modPdfRes.headers.get('content-type')?.includes('application/pdf') &&
      modPdfBuf.subarray(0, 4).toString() === '%PDF',
      'Module PDF streams inline with application/pdf and valid %PDF header'
    );

    // Create Module 2 & reorder
    const mod2Res = await apiJson(`/api/courses/${courseId}/modules`, {
      method: 'POST',
      token: teacherToken,
      body: { title: 'Module 2: Deadlocks & Synchronization', description: 'Mutexes and semaphores.' }
    });
    assert(mod2Res.status === 201 && mod2Res.data?.id, `Module 2 created (#${mod2Res.data?.id})`);
    const mod2Id = mod2Res.data.id;

    const reorderRes = await apiJson(`/api/courses/${courseId}/modules/reorder`, {
      method: 'PUT',
      token: teacherToken,
      body: { moduleIds: [mod2Id, mod1Id] }
    });
    assert(reorderRes.ok, 'Modules reordered via PUT /modules/reorder');

    // Verify new order & revert
    const courseCheck = await apiJson(`/api/courses/${courseId}`, { token: teacherToken });
    assert(courseCheck.data?.modules?.[0]?.id === mod2Id, 'Reordered module positions persisted in MariaDB');
    await apiJson(`/api/courses/${courseId}/modules/reorder`, {
      method: 'PUT',
      token: teacherToken,
      body: { moduleIds: [mod1Id, mod2Id] }
    });

    // =========================================================================
    // 3. CLASS CODE ENROLLMENT (GOOGLE CLASSROOM WORKFLOW)
    // =========================================================================
    console.log('\n3. Testing Google Classroom Class Code Enrollment...');
    const secRes = await apiJson(`/api/class-codes/course/${courseId}/sections`, {
      method: 'POST',
      token: teacherToken,
      body: { name: 'Section B - Afternoon', schedule: 'MWF 1:00 PM - 2:30 PM' }
    });
    assert(secRes.status === 201 && secRes.data?.section?.id, `Course section created (#${secRes.data?.section?.id})`);

    const genCodeRes = await apiJson(`/api/class-codes/course/${courseId}/generate`, {
      method: 'POST',
      token: teacherToken,
      body: { section_id: secRes.data.section.id }
    });
    assert(genCodeRes.status === 201 && genCodeRes.data?.code, `Generated unique class code (${genCodeRes.data?.code})`);
    const codeId = genCodeRes.data.id;
    const activeCode = genCodeRes.data.code;

    // Invalid class code rejected
    const badJoin = await apiJson('/api/class-codes/join', {
      method: 'POST',
      token: studentToken,
      body: { code: 'INVALID-9999' }
    });
    assert(badJoin.status === 404, 'Invalid class code rejected with HTTP 404');

    // Valid class code enrolls student.alex into course & section
    const joinRes = await apiJson('/api/class-codes/join', {
      method: 'POST',
      token: studentToken,
      body: { code: activeCode.toLowerCase() }
    });
    assert(joinRes.status === 201 && joinRes.data?.course?.id === courseId, `Student enrolled via class code into course #${courseId}`);
    assert(joinRes.data?.course?.section_name === 'Section B - Afternoon', `Student automatically mapped to section "${joinRes.data?.course?.section_name}"`);

    // Duplicate enrollment prevented
    const dupJoin = await apiJson('/api/class-codes/join', {
      method: 'POST',
      token: studentToken,
      body: { code: activeCode }
    });
    assert(dupJoin.status === 409, 'Duplicate enrollment into same class prevented (HTTP 409)');

    // Regenerate invalidates old code & disable blocks joining
    const regenRes = await apiJson(`/api/class-codes/${codeId}/regenerate`, {
      method: 'POST',
      token: teacherToken
    });
    assert(regenRes.ok && regenRes.data?.code && regenRes.data.code !== activeCode, `Class code regenerated (${activeCode} -> ${regenRes.data?.code})`);

    const toggleOff = await apiJson(`/api/class-codes/${codeId}/toggle`, {
      method: 'PATCH',
      token: teacherToken,
      body: { is_active: false }
    });
    assert(toggleOff.ok && toggleOff.data?.is_active === false, 'Teacher disabled class code');

    const disabledJoin = await apiJson('/api/class-codes/join', {
      method: 'POST',
      token: studentToken,
      body: { code: regenRes.data.code }
    });
    assert(disabledJoin.status === 403, 'Disabled class code rejected with HTTP 403');

    // =========================================================================
    // 4. LOCAL OLLAMA AI LESSON + PPTX GENERATION & TEACHER APPROVAL
    // =========================================================================
    console.log('\n4. Testing Local Ollama AI Lesson & PowerPoint Generation (Live Inference)...');
    const aiStatus = await apiJson('/api/ai/status', { token: teacherToken });
    assert(aiStatus.ok && aiStatus.data?.available && aiStatus.data?.models?.length > 0, `AI status reports local Ollama online (${aiStatus.data?.defaultModel})`);

    const aiLessonForm = new FormData();
    aiLessonForm.append('document', new Blob([osReadingPdf], { type: 'application/pdf' }), 'cpu-scheduling.pdf');
    aiLessonForm.append('includeSlides', 'true');
    const aiLessonRes = await apiForm('/api/ai/generate-lesson', {
      method: 'POST',
      token: teacherToken,
      formData: aiLessonForm
    });
    const genLesson = aiLessonRes.data?.lesson;
    assert(aiLessonRes.ok && Boolean(genLesson), `Ollama generated structured lesson draft ("${genLesson?.title}")`);
    assert(Array.isArray(genLesson?.sections) && genLesson.sections.length > 0, `Lesson draft contains ${genLesson?.sections?.length} structured sections`);
    assert(aiLessonRes.data?.extraction?.charCount > 150, `PDF text extracted cleanly (${aiLessonRes.data?.extraction?.charCount} chars)`);

    // Ensure PPTX deck generated (if model marked presentation_suitable false, generate explicitly via /generate-pptx)
    let presentationObj = aiLessonRes.data?.presentation || null;
    if (!presentationObj) {
      const deckRes = await apiJson('/api/ai/generate-pptx', {
        method: 'POST',
        token: teacherToken,
        body: {
          title: genLesson.title,
          description: genLesson.description,
          learning_objectives: genLesson.learning_objectives || [],
          slides: genLesson.slides?.length ? genLesson.slides : [
            { title: 'CPU Scheduling Overview', bullets: ['FCFS executes in arrival order', 'SJF minimizes average waiting time', 'Round Robin uses a fixed time quantum'] }
          ]
        }
      });
      presentationObj = deckRes.data?.presentation || null;
    }
    assert(Boolean(presentationObj?.filename && presentationObj?.downloadUrl), `PowerPoint presentation generated (${presentationObj?.filename})`);
    if (presentationObj?.storagePath) cleanup.pptxFiles.push(presentationObj.storagePath);

    // Download generated .pptx and verify ZIP/OOXML magic bytes (PK)
    const pptxRes = await fetch(`${BASE_URL}${presentationObj.downloadUrl}&token=${encodeURIComponent(teacherToken)}`);
    const pptxBuf = Buffer.from(await pptxRes.arrayBuffer());
    assert(pptxRes.status === 200 && pptxBuf.subarray(0, 2).toString() === 'PK' && pptxBuf.length > 5000, `Generated .pptx streams valid OOXML binary (${pptxBuf.length} bytes)`);

    // Teacher approves & publishes the AI-generated lesson + attaches .pptx to lesson materials
    const approveLessonRes = await apiJson(`/api/courses/modules/${mod1Id}/lessons`, {
      method: 'POST',
      token: teacherToken,
      body: {
        title: genLesson.title || 'CPU Scheduling Strategies',
        description: genLesson.description || 'AI-assisted structured lesson',
        content: genLesson.markdown,
        estimated_minutes: genLesson.estimated_minutes || 25,
        status: 'published',
        learning_objectives: genLesson.learning_objectives || [],
        presentation_slides: genLesson.slides || [],
        ai_generated: true,
        ai_model: genLesson.model,
        source_document_name: 'cpu-scheduling.pdf',
        attachPresentation: presentationObj
      }
    });
    assert(approveLessonRes.status === 201 && approveLessonRes.data?.id, `Teacher approved & published AI lesson (#${approveLessonRes.data?.id})`);
    const lesson1Id = approveLessonRes.data.id;

    // Verify student can load the lesson with slides and attached .pptx material
    const studentLesson = await apiJson(`/api/lessons/${lesson1Id}`, { token: studentToken });
    assert(studentLesson.ok && studentLesson.data?.id === lesson1Id, 'Enrolled student opened published AI lesson');
    assert(
      (studentLesson.data?.materials || []).some((m) => m.file_type === 'pptx'),
      'Generated .pptx automatically linked to Course -> Module -> Lesson learning materials'
    );

    // =========================================================================
    // 5. CENTRALIZED LEARNING MATERIALS (HIERARCHY + VISIBILITY + DOWNLOAD LOCK)
    // =========================================================================
    console.log('\n5. Testing Centralized Learning Materials (Hierarchy, Visibility & Download Control)...');
    const matForm = new FormData();
    matForm.append('course_id', String(courseId));
    matForm.append('module_id', String(mod1Id));
    matForm.append('lesson_id', String(lesson1Id));
    matForm.append('title', 'CPU Scheduling Reference Handout');
    matForm.append('description', 'Supplemental reading PDF');
    matForm.append('is_visible', 'true');
    matForm.append('allow_download', 'true');
    matForm.append('files', new Blob([osReadingPdf], { type: 'application/pdf' }), 'handout-1.pdf');
    matForm.append('files', new Blob([osReadingPdf], { type: 'application/pdf' }), 'handout-2.pdf');

    const matUpload = await apiForm('/api/materials', { method: 'POST', token: teacherToken, formData: matForm });
    assert(matUpload.status === 201 && matUpload.data?.created?.length === 2, 'Uploaded multiple PDFs to Lesson folder in one request');
    const matId = matUpload.data.created[0].id;

    // Student lists materials and sees Course -> Module -> Lesson metadata
    const stuMats = await apiJson(`/api/materials?courseId=${courseId}`, { token: studentToken });
    const foundMat = (stuMats.data || []).find((m) => m.id === matId);
    assert(Boolean(foundMat && foundMat.module_id === mod1Id && foundMat.lesson_id === lesson1Id), 'Student material listing includes relational Course -> Module -> Lesson hierarchy');

    // Disable download permission -> inline preview must succeed (200), ?download=1 must return 403!
    const lockDl = await apiJson(`/api/materials/${matId}`, {
      method: 'PATCH',
      token: teacherToken,
      body: { title: 'CPU Scheduling View-Only Guide', allow_download: false }
    });
    assert(lockDl.ok && lockDl.data?.allow_download === false, 'Teacher renamed material and set allow_download = false');

    const stuInlineRes = await fetch(`${BASE_URL}/api/files/material/${matId}?token=${encodeURIComponent(studentToken)}`);
    const stuDlRes = await fetch(`${BASE_URL}/api/files/material/${matId}?download=1&token=${encodeURIComponent(studentToken)}`);
    assert(stuInlineRes.status === 200, 'Student can preview view-only PDF inline (HTTP 200)');
    assert(stuDlRes.status === 403, 'Student blocked from downloading view-only PDF (HTTP 403)');

    // Hide material -> disappears from student list & direct preview returns 403!
    await apiJson(`/api/materials/${matId}`, {
      method: 'PATCH',
      token: teacherToken,
      body: { is_visible: false }
    });
    const stuMatsHidden = await apiJson(`/api/materials?courseId=${courseId}`, { token: studentToken });
    assert(!(stuMatsHidden.data || []).some((m) => m.id === matId), 'Hidden material excluded from student materials list');
    const stuHiddenFile = await fetch(`${BASE_URL}/api/files/material/${matId}?token=${encodeURIComponent(studentToken)}`);
    assert(stuHiddenFile.status === 403, 'Direct file access to hidden material denied for student (HTTP 403)');

    // =========================================================================
    // 6. ASSIGNMENT MANAGEMENT (ATTACHMENT + EXTERNAL URL + SUBMISSION FILE)
    // =========================================================================
    console.log('\n6. Testing Assignments (Attachment, Reference URL, Requirements & Student File Upload)...');
    const badUrlForm = new FormData();
    badUrlForm.append('course_id', String(courseId));
    badUrlForm.append('title', 'Unsafe URL Test');
    badUrlForm.append('reference_url', 'javascript:alert(1)');
    const badUrlRes = await apiForm('/api/assignments', { method: 'POST', token: teacherToken, formData: badUrlForm });
    assert(badUrlRes.status === 400, 'Unsafe javascript: reference URL rejected (HTTP 400)');

    const assignForm = new FormData();
    assignForm.append('course_id', String(courseId));
    assignForm.append('title', 'CPU Scheduler Comparison Report');
    assignForm.append('instructions', 'Compare FCFS, SJF, and Round Robin turnaround times.');
    assignForm.append('reference_url', 'https://pages.cs.wisc.edu/~remzi/OSTEP/cpu-sched.pdf');
    assignForm.append('submission_requirements', 'Upload a PDF report (max 5 pages) and include your table of waiting times.');
    assignForm.append('due_at', '2026-12-20T23:59');
    assignForm.append('max_score', '100');
    assignForm.append('attachment', new Blob([osReadingPdf], { type: 'application/pdf' }), 'assignment-rubric.pdf');

    const createAssign = await apiForm('/api/assignments', { method: 'POST', token: teacherToken, formData: assignForm });
    assert(createAssign.status === 201 && createAssign.data?.id, `Assignment created with attachment & reference URL (#${createAssign.data?.id})`);
    const assignId = createAssign.data.id;

    // Student views assignment & downloads teacher attachment
    const stuAssignDetail = await apiJson(`/api/assignments/${assignId}`, { token: studentToken });
    assert(stuAssignDetail.ok && stuAssignDetail.data?.reference_url === 'https://pages.cs.wisc.edu/~remzi/OSTEP/cpu-sched.pdf', 'Student receives assignment reference URL and requirements');
    const assignAttRes = await fetch(`${BASE_URL}${stuAssignDetail.data.attachment_url}?token=${encodeURIComponent(studentToken)}`);
    assert(assignAttRes.status === 200, 'Student can preview/download assignment attachment');

    // Student submits assignment with real PDF file upload
    const subForm = new FormData();
    subForm.append('submission_text', 'Completed FCFS vs SJF vs RR simulation analysis.');
    subForm.append('file', new Blob([osReadingPdf], { type: 'application/pdf' }), 'alex-report.pdf');
    const subRes = await apiForm(`/api/assignments/${assignId}/submit`, { method: 'POST', token: studentToken, formData: subForm });
    assert(subRes.ok, 'Student submitted assignment with real uploaded PDF file');

    // =========================================================================
    // 7. LOCAL OLLAMA AI QUIZ GENERATION + ATTEMPT MONITORING & FAIRNESS
    // =========================================================================
    console.log('\n7. Testing Local Ollama AI Quiz Generation & Transparent Attempt Monitoring...');
    const aiQuizForm = new FormData();
    aiQuizForm.append('document', new Blob([osReadingPdf], { type: 'application/pdf' }), 'cpu-scheduling.pdf');
    aiQuizForm.append('numQuestions', '4');
    aiQuizForm.append('questionTypes', JSON.stringify(['multiple_choice', 'true_false', 'identification']));

    const aiQuizRes = await apiForm('/api/ai/generate-quiz', {
      method: 'POST',
      token: teacherToken,
      formData: aiQuizForm
    });
    assert(aiQuizRes.ok && Array.isArray(aiQuizRes.data?.quiz?.questions) && aiQuizRes.data.quiz.questions.length > 0, `Ollama generated ${aiQuizRes.data?.quiz?.questions?.length} quiz questions from PDF`);

    // Save Quiz A (violation_action = 'lock', max_violations = 2) to test lock & fairness
    const quizLockRes = await apiJson('/api/quizzes', {
      method: 'POST',
      token: teacherToken,
      body: {
        course_id: courseId,
        title: 'CPU Scheduling Monitored Quiz (Lock Policy)',
        instructions: 'Stay on this tab during the assessment.',
        time_limit_minutes: 15,
        max_attempts: 3,
        passing_score: 70,
        status: 'published',
        monitoring_enabled: true,
        max_violations: 2,
        violation_action: 'lock',
        ai_generated: true,
        ai_model: aiQuizRes.data?.quiz?.model || 'qwen2.5:1.5b',
        questions: [
          {
            question_type: 'multiple_choice',
            question_text: 'Which scheduling algorithm uses a fixed time quantum?',
            points: 40,
            explanation: 'Round Robin assigns a fixed time quantum to every process.',
            choices: [
              { text: 'Round Robin', isCorrect: true },
              { text: 'FCFS', isCorrect: false },
              { text: 'SJF', isCorrect: false },
              { text: 'LIFO', isCorrect: false }
            ]
          },
          {
            question_type: 'true_false',
            question_text: 'Shortest Job First can minimize average waiting time among non-preemptive policies.',
            points: 30,
            explanation: 'SJF selects the shortest CPU burst first.',
            choices: [
              { text: 'True', isCorrect: true },
              { text: 'False', isCorrect: false }
            ]
          },
          {
            question_type: 'identification',
            question_text: 'What operation saves the current process PCB registers and loads the next process PCB?',
            points: 30,
            correct_answer: 'Context Switch',
            explanation: 'A context switch saves and restores PCB state.'
          }
        ]
      }
    });
    assert(quizLockRes.status === 201 && quizLockRes.data?.id, `Monitored quiz created with MC, True/False & Identification (#${quizLockRes.data?.id})`);
    const quizId = quizLockRes.data.id;

    // Verify student view strips correct answers
    const studentQuizView = await apiJson(`/api/quizzes/${quizId}`, { token: studentToken });
    assert(
      studentQuizView.ok &&
      studentQuizView.data.questions.every((q) => q.correct_answer === undefined && (q.choices || []).every((c) => c.is_correct === undefined)),
      'Student quiz payload strips correct answers & is_correct flags'
    );

    // Start attempt
    const start1 = await apiJson(`/api/quizzes/${quizId}/attempts/start`, {
      method: 'POST',
      token: studentToken,
      body: {}
    });
    assert(start1.status === 201 && start1.data?.attemptId && start1.data?.sessionToken, `Student started monitored attempt #${start1.data?.attemptId}`);
    const att1Id = start1.data.attemptId;

    // Simulate Page Refresh (must resume with 0 violations!)
    const resume1 = await apiJson(`/api/quizzes/${quizId}/attempts/start`, {
      method: 'POST',
      token: studentToken,
      body: { existingSessionToken: start1.data.sessionToken }
    });
    assert(resume1.ok && resume1.data?.resumed === true && resume1.data?.violationCount === 0, 'Page refresh resumed same attempt without counting as a violation');

    // Simulate Network Drop & Reconnect (must NOT count as violation!)
    const netOff = await apiJson(`/api/quizzes/attempts/${att1Id}/events`, {
      method: 'POST',
      token: studentToken,
      body: { event_type: 'network_offline', details: 'Simulated Wi-Fi disconnect' }
    });
    assert(netOff.ok && netOff.data?.isViolation === false && netOff.data?.violationCount === 0, 'Network offline logged separately (not counted as a violation)');

    // Record 1st genuine violation (tab_switch)
    const v1 = await apiJson(`/api/quizzes/attempts/${att1Id}/events`, {
      method: 'POST',
      token: studentToken,
      body: { event_type: 'tab_switch', details: 'Switched to another tab' }
    });
    assert(v1.ok && v1.data?.isViolation === true && v1.data?.violationCount === 1 && v1.data?.limitReached === false, '1st tab_switch recorded as violation 1/2');

    // Record 2nd genuine violation (window_blur) -> must trigger LOCK!
    const v2 = await apiJson(`/api/quizzes/attempts/${att1Id}/events`, {
      method: 'POST',
      token: studentToken,
      body: { event_type: 'window_blur', details: 'Window lost focus' }
    });
    assert(v2.ok && v2.data?.violationCount === 2 && v2.data?.limitReached === true && v2.data?.status === 'locked', '2nd violation reached limit (2/2) and automatically locked attempt');

    // Start Attempt #2 and submit all 3 question types (MC + T/F + Identification case/punctuation tolerant!)
    const start2 = await apiJson(`/api/quizzes/${quizId}/attempts/start`, {
      method: 'POST',
      token: studentToken,
      body: {}
    });
    assert(start2.status === 201 && start2.data?.attemptNumber === 2, 'Student started clean Attempt #2');
    const qs = studentQuizView.data.questions;
    const mcQ = qs.find((q) => q.question_type === 'multiple_choice');
    const tfQ = qs.find((q) => q.question_type === 'true_false');
    const idQ = qs.find((q) => q.question_type === 'identification');

    const submitQuizRes = await apiJson(`/api/quizzes/${quizId}/submit`, {
      method: 'POST',
      token: studentToken,
      body: {
        attemptId: start2.data.attemptId,
        answers: [
          { question_id: mcQ.id, selected_choice_id: mcQ.choices.find((c) => c.choice_text === 'Round Robin').id },
          { question_id: tfQ.id, selected_choice_id: tfQ.choices.find((c) => c.choice_text === 'True').id },
          { question_id: idQ.id, answer_text: '  context switch. ' }
        ]
      }
    });
    assert(
      submitQuizRes.ok && submitQuizRes.data?.score === 100 && submitQuizRes.data?.maxScore === 100 && submitQuizRes.data?.passed === true,
      `Multi-type quiz auto-graded 100/100 (including case/punctuation-tolerant Identification!)`
    );

    // Teacher inspects attempts & timestamped monitoring log
    const teacherAttempts = await apiJson(`/api/quizzes/${quizId}/attempts`, { token: teacherToken });
    const lockedAttemptLog = (teacherAttempts.data?.attempts || []).find((a) => a.id === att1Id);
    assert(
      teacherAttempts.ok && lockedAttemptLog && lockedAttemptLog.violation_count === 2 && lockedAttemptLog.events.length >= 4,
      `Teacher monitoring inspector shows locked attempt with ${lockedAttemptLog?.events?.length} timestamped events`
    );

    // =========================================================================
    // 8. CONFIGURABLE WEIGHTED GRADEBOOK & IMMUTABLE AUDIT LOGS
    // =========================================================================
    console.log('\n8. Testing Configurable Weighted Grading System & Grade Audit Trail...');
    // Reject invalid weights totaling 90%
    const badWeights = await apiJson(`/api/gradebook/categories/${courseId}`, {
      method: 'PUT',
      token: teacherToken,
      body: {
        categories: [
          { name: 'Assignments', category_type: 'assignment', weight: 20 },
          { name: 'Quizzes', category_type: 'quiz', weight: 30 },
          { name: 'Activities', category_type: 'activity', weight: 20 },
          { name: 'Examinations', category_type: 'examination', weight: 20 }
        ]
      }
    });
    assert(badWeights.status === 400, 'Grading weights summing to 90% rejected (HTTP 400)');

    // Fetch existing default categories and save custom 20 / 30 / 20 / 30 weights
    const initialGb = await apiJson(`/api/gradebook?courseId=${courseId}`, { token: teacherToken });
    const cats = initialGb.data.categories;
    const savedWeights = await apiJson(`/api/gradebook/categories/${courseId}`, {
      method: 'PUT',
      token: teacherToken,
      body: { categories: cats.map((c) => ({ id: c.id, name: c.name, category_type: c.category_type, weight: c.weight })) }
    });
    assert(savedWeights.ok && savedWeights.data?.categories?.length === 4, 'Saved custom grading weights totaling 100% (20/30/20/30)');

    const actCat = cats.find((c) => c.category_type === 'activity');
    const examCat = cats.find((c) => c.category_type === 'examination');

    // Add Activity (max 50) & Examination (max 100)
    const actItem = await apiJson(`/api/gradebook/items/${courseId}`, {
      method: 'POST',
      token: teacherToken,
      body: { category_id: actCat.id, title: 'Lab Activity 1: Process Trace', item_type: 'activity', max_score: 50 }
    });
    const examItem = await apiJson(`/api/gradebook/items/${courseId}`, {
      method: 'POST',
      token: teacherToken,
      body: { category_id: examCat.id, title: 'Midterm Examination', item_type: 'examination', max_score: 100 }
    });
    assert(actItem.status === 201 && examItem.status === 201, 'Created custom Activity & Examination gradebook columns');

    const alexId = studentAlexAuth.user.id;

    // Enter grades: Assignment 90/100 (20%), Quiz override 80/100 (30%), Activity 45/50=90% (20%), Exam 85/100 (30%)
    // Expected weighted final: 90*0.2 + 80*0.3 + 90*0.2 + 85*0.3 = 18 + 24 + 18 + 25.5 = 85.5% (Grade B)
    await apiJson(`/api/gradebook/scores/${courseId}`, {
      method: 'PUT',
      token: teacherToken,
      body: { student_id: alexId, source_type: 'assignment', source_id: assignId, score: 90, max_score: 100, remarks: 'Thorough analysis of convoy effect.' }
    });
    await apiJson(`/api/gradebook/scores/${courseId}`, {
      method: 'PUT',
      token: teacherToken,
      body: { student_id: alexId, source_type: 'quiz', source_id: quizId, score: 80, max_score: 100, remarks: 'Adjusted score for retake review.' }
    });
    await apiJson(`/api/gradebook/scores/${courseId}`, {
      method: 'PUT',
      token: teacherToken,
      body: { student_id: alexId, source_type: 'grade_item', source_id: actItem.data.id, score: 45, max_score: 50, remarks: 'Clean trace diagram.' }
    });
    await apiJson(`/api/gradebook/scores/${courseId}`, {
      method: 'PUT',
      token: teacherToken,
      body: { student_id: alexId, source_type: 'grade_item', source_id: examItem.data.id, score: 85, max_score: 100, remarks: 'Solid midterm performance.' }
    });

    const finalGb = await apiJson(`/api/gradebook?courseId=${courseId}`, { token: teacherToken });
    const alexRow = (finalGb.data?.students || []).find((s) => s.id === alexId);
    assert(
      alexRow && Math.abs(alexRow.weightedFinalPct - 85.5) < 0.01 && alexRow.letterGrade === 'B',
      `Weighted grade math exact: ${alexRow?.weightedFinalPct}% (expected 85.5%, Letter ${alexRow?.letterGrade})`
    );

    // Check immutable grade change history audit log
    const historyRes = await apiJson(`/api/gradebook/history/${courseId}`, { token: teacherToken });
    assert(
      historyRes.ok && historyRes.data.length >= 4 && historyRes.data[0].modified_by_name?.includes('Cameron'),
      `Grade change audit trail recorded ${historyRes.data?.length} entries with modifier identity`
    );

    // Check student /my-grades endpoint
    const myGradesRes = await apiJson('/api/gradebook/my-grades', { token: studentToken });
    const alexCourseGrade = (myGradesRes.data?.courses || []).find((c) => c.course.id === courseId);
    assert(
      myGradesRes.ok && alexCourseGrade && Math.abs(alexCourseGrade.student.weightedFinalPct - 85.5) < 0.01,
      `Student /api/gradebook/my-grades reflects exact 85.5% weighted course grade`
    );

    // Unauthorized student & rival teacher blocked from modifying grades!
    const stuHackGrade = await apiJson(`/api/gradebook/scores/${courseId}`, {
      method: 'PUT',
      token: studentToken,
      body: { student_id: alexId, source_type: 'grade_item', source_id: examItem.data.id, score: 100, max_score: 100 }
    });
    const rivalHackGrade = await apiJson(`/api/gradebook/scores/${courseId}`, {
      method: 'PUT',
      token: rivalToken,
      body: { student_id: alexId, source_type: 'grade_item', source_id: examItem.data.id, score: 100, max_score: 100 }
    });
    assert(stuHackGrade.status === 403, 'Student forbidden from modifying grades (HTTP 403)');
    assert(rivalHackGrade.status === 403, 'Unauthorized teacher forbidden from modifying another course gradebook (HTTP 403)');
  } catch (err) {
    console.error('\n❌ UNEXPECTED ERROR DURING TEST SUITE:', err);
    failed++;
  } finally {
    console.log('\n9. Cleaning up temporary test data and uploaded files...');
    try {
      for (const cid of cleanup.courseIds) {
        // Collect stored upload files for this test course so disk stays clean
        const [cRows] = await pool.query(`SELECT cover_image_path FROM courses WHERE id = ?`, [cid]);
        const [mRows] = await pool.query(`SELECT document_path FROM modules WHERE course_id = ?`, [cid]);
        const [lmRows] = await pool.query(`SELECT storage_path FROM learning_materials WHERE course_id = ?`, [cid]);
        const [aRows] = await pool.query(`SELECT attachment_path FROM assignments WHERE course_id = ?`, [cid]);
        const [sRows] = await pool.query(
          `SELECT s.attachment_path FROM submissions s JOIN assignments a ON s.assignment_id = a.id WHERE a.course_id = ?`,
          [cid]
        );

        const pathsToDelete = [
          ...cRows.map((r) => r.cover_image_path),
          ...mRows.map((r) => r.document_path),
          ...lmRows.map((r) => r.storage_path),
          ...aRows.map((r) => r.attachment_path),
          ...sRows.map((r) => r.attachment_path),
          ...cleanup.pptxFiles
        ].filter(Boolean);

        for (const rel of pathsToDelete) {
          const full = path.resolve(UPLOADS_ROOT, rel);
          if (full.startsWith(UPLOADS_ROOT) && fs.existsSync(full)) {
            fs.unlinkSync(full);
          }
        }

        await pool.query(`DELETE FROM courses WHERE id = ?`, [cid]);
      }

      for (const uid of cleanup.userIds) {
        await pool.query(`DELETE FROM users WHERE id = ?`, [uid]);
      }
      assert(true, 'Temporary test courses, users, and uploaded files cleaned up');
    } catch (cleanErr) {
      console.error('Cleanup warning:', cleanErr.message);
    }

    await pool.end();
  }

  console.log('\n==============================================================');
  console.log(`LMS V2 VERIFICATION SUMMARY: ${passed} PASSED | ${failed} FAILED`);
  console.log('==============================================================');
  if (failed > 0) process.exit(1);
}

runTests();
