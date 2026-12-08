import fs from 'fs';
import path from 'path';
import http from 'http';
import { pool } from '../db.js';
import { deleteStoredFile } from '../src/services/fileStorage.js';

const BASE = 'http://127.0.0.1:5000';
let passed = 0;
let failed = 0;

function assert(condition, label, detail = '') {
  if (condition) {
    passed++;
    console.log(`  ✅ ${label}`);
  } else {
    failed++;
    console.error(`  ❌ ${label}${detail ? ` — ${detail}` : ''}`);
  }
}

async function login(email, password = 'password123') {
  const res = await fetch(`${BASE}/api/auth/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email, password })
  });
  const data = await res.json();
  if (!res.ok || !data.token) {
    throw new Error(`Login failed for ${email}: ${JSON.stringify(data)}`);
  }
  return data;
}

function openSseListener(token) {
  return new Promise((resolve, reject) => {
    const events = [];
    let buffer = '';
    const req = http.get(
      `${BASE}/api/messages/stream?token=${encodeURIComponent(token)}`,
      (res) => {
        if (res.statusCode !== 200) {
          reject(new Error(`SSE failed with HTTP ${res.statusCode}`));
          return;
        }
        res.setEncoding('utf8');
        res.on('data', (chunk) => {
          buffer += chunk;
          const parts = buffer.split('\n\n');
          buffer = parts.pop() || '';
          for (const frame of parts) {
            if (!frame.trim() || frame.startsWith(':')) continue;
            let eventName = 'message';
            let id = null;
            const dataLines = [];
            for (const line of frame.split('\n')) {
              if (line.startsWith('event:')) eventName = line.slice(6).trim();
              else if (line.startsWith('id:')) id = line.slice(3).trim();
              else if (line.startsWith('data:')) dataLines.push(line.slice(5).trim());
            }
            let parsed = dataLines.join('\n');
            try {
              parsed = JSON.parse(parsed);
            } catch {
              // keep raw string
            }
            events.push({ id, event: eventName, data: parsed });
          }
        });
        // Wait briefly for initial `connected` event
        setTimeout(() => {
          resolve({
            events,
            close: () => {
              try {
                req.destroy();
              } catch {
                // ignore
              }
            }
          });
        }, 250);
      }
    );
    req.on('error', (err) => {
      if (err.code !== 'ECONNRESET') reject(err);
    });
  });
}

async function waitForEvent(events, eventName, predicate = () => true, timeoutMs = 4000) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    const match = events.find((e) => e.event === eventName && predicate(e.data));
    if (match) return match;
    await new Promise((r) => setTimeout(r, 80));
  }
  return null;
}

async function run() {
  console.log('\n🚀 LearnSpace LMS v3 End-to-End Verification Suite\n');

  const teacher = await login('cameron@learnspace.edu');
  const student1 = await login('jane.cooper@learnspace.edu');
  const student2 = await login('floyd.miles@learnspace.edu');

  const cleanupPptxFiles = [];
  const cleanupMessageIds = [];

  try {
    // =========================================================================
    // 1. INLINE POWERPOINT (.pptx) SLIDE DECK PARSER
    // =========================================================================
    console.log('1. Verifying Inline PowerPoint (.pptx) Slide Parser...');
    const buildRes = await fetch(`${BASE}/api/ai/generate-pptx`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${teacher.token}`
      },
      body: JSON.stringify({
        title: 'LMS v3 Slide Preview Verification',
        subtitle: 'Automated OOXML Test Deck',
        slides: [
          {
            title: 'Architecture Overview',
            bullets: ['React 19 frontend with Vite', 'Express API with MariaDB 11.8', 'Local Ollama 1.5B inference'],
            key_takeaway: 'Zero external paid APIs required.',
            speaker_notes: 'Highlight offline privacy and speed.'
          },
          {
            title: 'Real-Time Messaging',
            bullets: ['Native Server-Sent Events push', 'Live typing & Seen receipts', 'File and image attachments'],
            key_takeaway: 'Works directly over HTTP with auto-reconnect.',
            speaker_notes: 'Demo Messenger interface.'
          },
          {
            title: 'Verified Achievements',
            bullets: ['Automatic progress milestones', 'Unique LS-CERT verification codes', 'PNG export & social sharing'],
            key_takeaway: 'Encourages steady student completion.',
            speaker_notes: 'Show Facebook, LinkedIn, X, and Instagram share buttons.'
          }
        ]
      })
    });
    const buildData = await buildRes.json();
    assert(buildRes.ok && buildData.presentation?.filename, 'Built real .pptx deck via PptxGenJS');

    if (buildData.presentation?.filename) {
      cleanupPptxFiles.push(`presentations/${buildData.presentation.filename}`);

      const parseRes = await fetch(
        `${BASE}/api/files/pptx-slides/presentation/${encodeURIComponent(buildData.presentation.filename)}`,
        { headers: { Authorization: `Bearer ${teacher.token}` } }
      );
      const parsed = await parseRes.json();
      assert(parseRes.ok, 'GET /api/files/pptx-slides/presentation/:filename returns 200');
      assert(parsed.slideCount === 5, `Parsed all 5 generated slides (title + 3 content + summary), got ${parsed.slideCount}`);
      assert(
        parsed.slides?.[1]?.title?.includes('Architecture Overview'),
        `Slide 2 title extracted accurately ("${parsed.slides?.[1]?.title}")`
      );
      assert(
        parsed.slides?.[1]?.bullets?.some((b) => b.text.includes('MariaDB')),
        'Slide bullets parsed cleanly from OOXML'
      );
      assert(
        parsed.slides?.[1]?.notes?.includes('Highlight offline privacy'),
        'Speaker notes extracted cleanly from notesSlide XML'
      );
    }

    // =========================================================================
    // 2. ACHIEVEMENTS ENGINE, UNIQUE CERTIFICATE CODES & PUBLIC VERIFICATION
    // =========================================================================
    console.log('\n2. Verifying Real Achievements Engine & Certificates...');
    const achRes = await fetch(`${BASE}/api/achievements/my`, {
      headers: { Authorization: `Bearer ${student1.token}` }
    });
    const achData = await achRes.json();
    assert(achRes.ok, 'GET /api/achievements/my returns 200');
    assert(Array.isArray(achData.achievements) && achData.achievements.length >= 8, `Loaded ${achData.achievements?.length} DB-backed achievements`);
    assert(achData.metrics && typeof achData.metrics.courses_enrolled === 'number', 'Returned live DB progress metrics');
    assert(achData.rank && typeof achData.totalPoints === 'number', `Computed scholar rank (${achData.rank?.title}, ${achData.totalPoints} pts)`);

    const unlockedOne = achData.achievements.find((a) => a.unlocked && a.certificate_code);
    assert(Boolean(unlockedOne), `Student has unlocked achievement with certificate_code (${unlockedOne?.certificate_code})`);

    if (unlockedOne?.certificate_code) {
      const verRes = await fetch(`${BASE}/api/achievements/verify/${encodeURIComponent(unlockedOne.certificate_code)}`);
      const verData = await verRes.json();
      assert(verRes.ok && verData.valid === true, `Public certificate verification passed for ${unlockedOne.certificate_code}`);

      const ackRes = await fetch(`${BASE}/api/achievements/${unlockedOne.id}/ack`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${student1.token}` }
      });
      assert(ackRes.ok, 'POST /api/achievements/:id/ack succeeded');
    }

    // =========================================================================
    // 3. REAL-TIME FACEBOOK MESSENGER CHAT + LIVE SSE PUSH + RBAC
    // =========================================================================
    console.log('\n3. Verifying Real-Time Messenger SSE, Typing, Read Receipts & Attachments...');
    const teacherSse = await openSseListener(teacher.token);
    const studentSse = await openSseListener(student1.token);

    try {
      const teacherConnected = await waitForEvent(teacherSse.events, 'connected');
      const studentConnected = await waitForEvent(studentSse.events, 'connected');
      assert(Boolean(teacherConnected && studentConnected), 'Both Teacher & Student connected to live SSE stream');

      const contactsRes = await fetch(`${BASE}/api/messages/contacts`, {
        headers: { Authorization: `Bearer ${student1.token}` }
      });
      const contacts = await contactsRes.json();
      const teacherContact = contacts.find((c) => Number(c.id) === Number(teacher.user.id));
      assert(Boolean(teacherContact), 'Student contacts directory includes course instructor');
      assert(teacherContact?.online === true, 'Live online presence reports instructor as Active now');

      // Find or create 1:1 conversation
      const convRes = await fetch(`${BASE}/api/messages/conversations`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${student1.token}`
        },
        body: JSON.stringify({ peerId: teacher.user.id })
      });
      const conv = await convRes.json();
      assert(convRes.ok && conv.id, `Opened 1:1 conversation #${conv.id}`);

      // Test live typing indicator push
      const typingRes = await fetch(`${BASE}/api/messages/conversations/${conv.id}/typing`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${student1.token}`
        },
        body: JSON.stringify({ isTyping: true })
      });
      assert(typingRes.ok, 'POST /typing returned 200');
      const typingEvt = await waitForEvent(
        teacherSse.events,
        'typing',
        (d) => Number(d.conversationId) === Number(conv.id) && d.isTyping === true
      );
      assert(Boolean(typingEvt), 'Instructor received real-time typing indicator over SSE');

      // Send live text message from student -> instructor
      const testBody = `Verify live Messenger delivery ${Date.now()}`;
      const sendRes = await fetch(`${BASE}/api/messages/conversations/${conv.id}`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${student1.token}`
        },
        body: JSON.stringify({ body: testBody })
      });
      const sentMsg = await sendRes.json();
      assert(sendRes.ok && sentMsg.id, `Student sent message #${sentMsg.id}`);
      if (sentMsg.id) cleanupMessageIds.push(sentMsg.id);

      const liveMsgEvt = await waitForEvent(
        teacherSse.events,
        'message:new',
        (d) => Number(d.id) === Number(sentMsg.id) && d.body === testBody
      );
      assert(Boolean(liveMsgEvt), 'Instructor received live message:new event instantly via SSE');

      // Teacher opens conversation / marks read -> Student receives real-time "Seen" event
      const readRes = await fetch(`${BASE}/api/messages/conversations/${conv.id}/read`, {
        method: 'PATCH',
        headers: { Authorization: `Bearer ${teacher.token}` }
      });
      assert(readRes.ok, 'Instructor marked conversation read');

      const seenEvt = await waitForEvent(
        studentSse.events,
        'message:read',
        (d) => Number(d.conversationId) === Number(conv.id)
      );
      assert(Boolean(seenEvt), 'Student received real-time Seen (message:read) receipt via SSE');

      // Test RBAC isolation: unrelated student2 MUST NOT read this private conversation
      const snoopRes = await fetch(`${BASE}/api/messages/conversations/${conv.id}`, {
        headers: { Authorization: `Bearer ${student2.token}` }
      });
      assert(snoopRes.status === 403, `Unrelated student blocked with HTTP ${snoopRes.status} from private chat`);

      // Test attachment upload & participant-only access
      const fd = new FormData();
      fd.append('body', 'Attached study note');
      fd.append('attachment', new Blob(['LearnSpace test study note'], { type: 'text/plain' }), 'study-note.txt');
      const attSendRes = await fetch(`${BASE}/api/messages/conversations/${conv.id}`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${student1.token}` },
        body: fd
      });
      const attMsg = await attSendRes.json();
      assert(attSendRes.ok && attMsg.attachment_url, 'Uploaded message attachment successfully');
      if (attMsg.id) cleanupMessageIds.push(attMsg.id);

      if (attMsg.attachment_url) {
        const allowFile = await fetch(`${BASE}${attMsg.attachment_url}`, {
          headers: { Authorization: `Bearer ${teacher.token}` }
        });
        assert(allowFile.ok, 'Instructor can download participant message attachment');

        const denyFile = await fetch(`${BASE}${attMsg.attachment_url}`, {
          headers: { Authorization: `Bearer ${student2.token}` }
        });
        assert(denyFile.status === 403, `Non-participant blocked (HTTP ${denyFile.status}) from message attachment`);
      }
    } finally {
      teacherSse.close();
      studentSse.close();
    }

    // =========================================================================
    // 4. REAL PROFILE UPDATE & NOTIFICATIONS READ-ALL
    // =========================================================================
    console.log('\n4. Verifying Real Profile Persistence & Notifications Read-All...');
    const meBefore = await (
      await fetch(`${BASE}/api/auth/me`, { headers: { Authorization: `Bearer ${student1.token}` } })
    ).json();

    const updatedHeadline = `Verified Scholar ${Date.now()}`;
    const profRes = await fetch(`${BASE}/api/auth/profile`, {
      method: 'PATCH',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${student1.token}`
      },
      body: JSON.stringify({
        first_name: meBefore.first_name,
        last_name: meBefore.last_name,
        headline: updatedHeadline,
        location: 'Manila, Philippines (PHT)'
      })
    });
    const profData = await profRes.json();
    assert(profRes.ok && profData.user?.headline === updatedHeadline, 'PATCH /api/auth/profile persisted headline to MariaDB');

    // Restore original profile fields cleanly
    await fetch(`${BASE}/api/auth/profile`, {
      method: 'PATCH',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${student1.token}`
      },
      body: JSON.stringify({
        first_name: meBefore.first_name,
        last_name: meBefore.last_name,
        headline: meBefore.headline || '',
        location: meBefore.location || ''
      })
    });

    const readAllRes = await fetch(`${BASE}/api/notifications/read-all`, {
      method: 'PATCH',
      headers: { Authorization: `Bearer ${student1.token}` }
    });
    assert(readAllRes.ok, 'PATCH /api/notifications/read-all succeeded');

    // =========================================================================
    // 5. LOCAL OLLAMA 1.5B QUIZ ITEM-COUNT FIX (REQUESTING 10 ITEMS ON A SHORT SOURCE!)
    // =========================================================================
    console.log('\n5. Verifying Local Ollama Quiz Generator Produces 10 Requested Items (No 6-Item Cap)...');
    const shortModuleText = [
      'Module 1: Relational Database Normalization and Indexing.',
      'First Normal Form (1NF) requires every table cell to hold atomic values with no repeating groups.',
      'Second Normal Form (2NF) removes partial dependencies so every non-key attribute depends on the whole primary key.',
      'Third Normal Form (3NF) eliminates transitive dependencies between non-key columns.',
      'Boyce-Codd Normal Form (BCNF) requires every determinant in a relation to be a candidate key.',
      'A Primary Key uniquely identifies each record and cannot contain NULL values.',
      'A Foreign Key enforces referential integrity by referencing a primary key in another table.',
      'B-Tree indexes speed up equality and range queries such as BETWEEN and ORDER BY clauses.',
      'Composite indexes index multiple columns together and follow the leftmost prefix rule.',
      'Denormalization intentionally introduces controlled redundancy to accelerate read-heavy reporting queries.',
      'ACID transactions guarantee Atomicity, Consistency, Isolation, and Durability in MariaDB InnoDB.',
      'Write-Ahead Logging (WAL) and InnoDB redo logs protect committed data against unexpected crashes.'
    ].join('\n\n');

    const t0 = Date.now();
    const quizGenRes = await fetch(`${BASE}/api/ai/generate-quiz`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${teacher.token}`
      },
      body: JSON.stringify({
        sourceMode: 'upload',
        rawText: shortModuleText,
        numQuestions: 10,
        questionTypes: ['multiple_choice', 'true_false', 'identification'],
        difficulty: 'intermediate'
      })
    });
    const quizGen = await quizGenRes.json();
    const elapsedSec = ((Date.now() - t0) / 1000).toFixed(1);
    const qList = quizGen.quiz?.questions || [];
    assert(quizGenRes.ok, `POST /api/ai/generate-quiz returned 200 in ${elapsedSec}s`);
    assert(
      qList.length === 10,
      `Generated exact 10 requested quiz items on short single-module source (got ${qList.length}/10 — 6-item ceiling fixed!)`,
      `Got ${qList.length}`
    );
    assert(
      qList.every((q) => q.question_text && q.correct_answer && q.source_page >= 1),
      'Every generated question has valid text, correct_answer, and source_page'
    );
  } finally {
    // Cleanup temporary test artifacts & DB messages
    for (const rel of cleanupPptxFiles) {
      deleteStoredFile(rel);
    }
    if (cleanupMessageIds.length > 0) {
      const [msgRows] = await pool.query(
        `SELECT attachment_path FROM direct_messages WHERE id IN (?) AND attachment_path IS NOT NULL`,
        [cleanupMessageIds]
      );
      for (const r of msgRows) deleteStoredFile(r.attachment_path);
      await pool.query(`DELETE FROM direct_messages WHERE id IN (?)`, [cleanupMessageIds]);
    }
    await pool.end();
  }

  console.log(`\n========================================`);
  console.log(`LMS v3 Verification Results: ${passed} passed, ${failed} failed`);
  console.log(`========================================\n`);
  process.exit(failed > 0 ? 1 : 0);
}

run().catch((err) => {
  console.error('❌ Verification crashed:', err);
  process.exit(1);
});
