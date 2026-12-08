import express from 'express';
import { pool } from '../../db.js';
import { authenticateToken, requireRole } from '../middleware/auth.js';
import {
  optionalAuthenticate,
  verifyTeacherCourseAccess,
  getCourseIdByModule,
  getCourseIdByLesson
} from '../middleware/accessControl.js';
import { evaluateAndAwardAchievements } from '../services/achievementEngine.js';
import {
  createUploader,
  validateUploadedFileSignature,
  toRelativeStoragePath,
  deleteStoredFile
} from '../services/fileStorage.js';
import { createSecureClassCode } from './classCodes.js';

const router = express.Router();
const coverUpload = createUploader({ subdir: 'courses', mode: 'image', maxMb: 5 });
const modulePdfUpload = createUploader({ subdir: 'modules', mode: 'pdf', maxMb: 25 });

function maybeMultipart(uploaderMiddleware) {
  return (req, res, next) => {
    if (req.is('multipart/form-data')) {
      return uploaderMiddleware(req, res, (err) => {
        if (err) return res.status(400).json({ error: err.message });
        next();
      });
    }
    next();
  };
}

function parseJsonField(val, fallback) {
  if (val === null || val === undefined || val === '') return fallback;
  if (typeof val === 'object') return val;
  try {
    return JSON.parse(val);
  } catch {
    return fallback;
  }
}

// Get courses (role-aware while preserving public/catalog compatibility)
router.get('/', optionalAuthenticate, async (req, res) => {
  const user = req.user;
  const enrolledOnly = req.query.enrolledOnly === 'true' || req.query.enrolledOnly === '1';

  try {
    let query = `
      SELECT
        c.*,
        cat.name as category_name,
        CONCAT(u.first_name, ' ', u.last_name) as teacher_name,
        u.avatar_url as teacher_avatar,
        COUNT(DISTINCT e.student_id) as enrolled_count,
        COUNT(DISTINCT m.id) as module_count,
        (SELECT cc.code FROM class_codes cc WHERE cc.course_id = c.id AND cc.is_active = 1 ORDER BY cc.created_at DESC LIMIT 1) as active_class_code
      FROM courses c
      LEFT JOIN course_categories cat ON c.category_id = cat.id
      LEFT JOIN users u ON c.created_by = u.id
      LEFT JOIN course_teachers ct ON c.id = ct.course_id
      LEFT JOIN enrollments e ON c.id = e.course_id AND e.status = 'active'
      LEFT JOIN modules m ON c.id = m.course_id
      WHERE c.status != 'archived'
    `;
    const params = [];

    if (user?.role === 'teacher') {
      query += ` AND (c.created_by = ? OR ct.teacher_id = ?)`;
      params.push(user.id, user.id);
    } else if (user?.role === 'student') {
      query += ` AND c.status = 'published'`;
      if (enrolledOnly) {
        query += ` AND EXISTS (SELECT 1 FROM enrollments se WHERE se.course_id = c.id AND se.student_id = ? AND se.status IN ('active', 'completed'))`;
        params.push(user.id);
      }
    }

    query += ` GROUP BY c.id ORDER BY c.created_at DESC`;
    const [courses] = await pool.query(query, params);

    if (user?.role === 'student') {
      const [myEnrollments] = await pool.query(
        `SELECT e.course_id, e.status, e.enrolled_at, e.section_id, e.joined_via_code, cs.name as enrolled_section_name
         FROM enrollments e
         LEFT JOIN course_sections cs ON e.section_id = cs.id
         WHERE e.student_id = ? AND e.status IN ('active', 'completed')`,
        [user.id]
      );
      const enrollMap = new Map(myEnrollments.map((row) => [row.course_id, row]));

      for (const c of courses) {
        // Hide raw teacher class code from students
        delete c.active_class_code;
        const enr = enrollMap.get(c.id);
        c.is_enrolled = Boolean(enr);
        c.enrollment_status = enr?.status || null;
        c.enrolled_section_name = enr?.enrolled_section_name || c.section_name || 'Section A';

        const [prog] = await pool.query(
          `SELECT
             COUNT(DISTINCT l.id) as total_lessons,
             COUNT(DISTINCT lp.lesson_id) as completed_lessons,
             MIN(l.id) as first_lesson_id
           FROM modules m
           JOIN lessons l ON m.id = l.module_id AND l.status = 'published'
           LEFT JOIN lesson_progress lp ON l.id = lp.lesson_id AND lp.student_id = ? AND lp.status = 'completed'
           WHERE m.course_id = ?`,
          [user.id, c.id]
        );
        const total = prog[0]?.total_lessons || 0;
        const done = prog[0]?.completed_lessons || 0;
        c.total_lessons = total;
        c.completed_lessons = done;
        c.progress_pct = total > 0 ? Math.round((done / total) * 100) : 0;
        c.first_lesson_id = prog[0]?.first_lesson_id || null;
      }
    } else if (!user) {
      courses.forEach((c) => { delete c.active_class_code; });
    }

    res.json(courses);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// Get single course details
router.get('/:id', optionalAuthenticate, async (req, res) => {
  const courseId = Number(req.params.id);
  const user = req.user;

  try {
    const [courses] = await pool.query(`
      SELECT c.*, cat.name as category_name,
             CONCAT(u.first_name, ' ', u.last_name) as teacher_name,
             u.avatar_url as teacher_avatar
      FROM courses c
      LEFT JOIN course_categories cat ON c.category_id = cat.id
      LEFT JOIN users u ON c.created_by = u.id
      WHERE c.id = ?
    `, [courseId]);

    if (courses.length === 0) return res.status(404).json({ error: 'Course not found' });
    const course = courses[0];

    const isStaff = user?.role === 'admin' || (user?.role === 'teacher' && await verifyTeacherCourseAccess(user.id, user.role, courseId));

    // Fetch modules
    const [modules] = await pool.query(
      `SELECT * FROM modules WHERE course_id = ? ORDER BY position ASC, id ASC`,
      [courseId]
    );

    const completedSet = new Set();
    if (user?.role === 'student') {
      const [lpRows] = await pool.query(
        `SELECT lp.lesson_id FROM lesson_progress lp
         JOIN lessons l ON lp.lesson_id = l.id
         JOIN modules m ON l.module_id = m.id
         WHERE m.course_id = ? AND lp.student_id = ? AND lp.status = 'completed'`,
        [courseId, user.id]
      );
      lpRows.forEach((r) => completedSet.add(r.lesson_id));
    }

    for (const mod of modules) {
      mod.document_url = mod.document_path ? `/api/files/module-doc/${mod.id}` : null;
      const lessonStatusClause = isStaff ? '' : `AND status = 'published'`;
      const [lessons] = await pool.query(
        `SELECT id, module_id, title, description, content, estimated_minutes, position, is_required, status,
                learning_objectives, presentation_slides, presentation_material_id, ai_generated, ai_model, source_document_name
         FROM lessons WHERE module_id = ? ${lessonStatusClause} ORDER BY position ASC, id ASC`,
        [mod.id]
      );
      mod.lessons = lessons.map((l) => ({
        ...l,
        learning_objectives: parseJsonField(l.learning_objectives, []),
        presentation_slides: parseJsonField(l.presentation_slides, []),
        isCompleted: completedSet.has(l.id)
      }));
    }

    // Fetch materials (students see only visible materials)
    const matVisClause = isStaff ? '' : 'AND lm.is_visible = 1';
    const [materials] = await pool.query(
      `SELECT lm.*, m.title as module_title, l.title as lesson_title
       FROM learning_materials lm
       LEFT JOIN modules m ON lm.module_id = m.id
       LEFT JOIN lessons l ON lm.lesson_id = l.id
       WHERE lm.course_id = ? ${matVisClause}
       ORDER BY lm.created_at DESC`,
      [courseId]
    );
    const enrichedMaterials = materials.map((m) => ({
      ...m,
      preview_url: m.storage_path ? `/api/files/material/${m.id}` : m.external_url,
      download_url: m.storage_path ? `/api/files/material/${m.id}?download=1` : m.external_url
    }));

    // Fetch assignments
    const [assignments] = await pool.query(
      `SELECT * FROM assignments WHERE course_id = ? ORDER BY due_at ASC`,
      [courseId]
    );

    // Fetch quizzes
    const quizStatusClause = isStaff ? '' : `AND status = 'published'`;
    const [quizzes] = await pool.query(
      `SELECT * FROM quizzes WHERE course_id = ? ${quizStatusClause} ORDER BY created_at DESC`,
      [courseId]
    );

    // Fetch sections
    const [sections] = await pool.query(
      `SELECT * FROM course_sections WHERE course_id = ? ORDER BY created_at ASC`,
      [courseId]
    );

    let students = [];
    let classCodes = [];
    if (isStaff || !user) {
      const [stuRows] = await pool.query(
        `SELECT u.id, CONCAT(u.first_name, ' ', u.last_name) as name, u.email, u.avatar_url,
                e.enrolled_at, e.status, e.joined_via_code, cs.name as section_name
         FROM enrollments e
         JOIN users u ON e.student_id = u.id
         LEFT JOIN course_sections cs ON e.section_id = cs.id
         WHERE e.course_id = ?
         ORDER BY e.enrolled_at DESC`,
        [courseId]
      );
      students = stuRows;
    }

    if (isStaff) {
      const [codeRows] = await pool.query(
        `SELECT cc.*, cs.name as section_name
         FROM class_codes cc
         LEFT JOIN course_sections cs ON cc.section_id = cs.id
         WHERE cc.course_id = ?
         ORDER BY cc.created_at DESC`,
        [courseId]
      );
      classCodes = codeRows;
    }

    res.json({
      ...course,
      sections,
      classCodes,
      modules,
      materials: enrichedMaterials,
      assignments,
      quizzes,
      students
    });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// Enroll in a course (kept for backward compatibility; students primarily join via class codes)
router.post('/:id/enroll', authenticateToken, async (req, res) => {
  const courseId = req.params.id;
  const studentId = req.user.id;

  try {
    await pool.query(`
      INSERT INTO enrollments (course_id, student_id, status)
      VALUES (?, ?, 'active')
      ON DUPLICATE KEY UPDATE status = 'active'
    `, [courseId, studentId]);

    let newlyUnlocked = [];
    if (req.user.role === 'student') {
      try {
        const [cRows] = await pool.query(`SELECT title FROM courses WHERE id = ? LIMIT 1`, [courseId]);
        const evalRes = await evaluateAndAwardAchievements(studentId, {
          courseId: Number(courseId),
          contextLabel: cRows[0]?.title || 'Course Enrollment'
        });
        newlyUnlocked = evalRes?.newlyUnlocked || [];
      } catch (achErr) {
        console.error('Enroll achievement error:', achErr);
      }
    }

    res.json({ success: true, message: 'Enrolled successfully', newlyUnlocked });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// Create new course (Admin / Teacher) — supports multipart cover image upload + subject + section + auto class code & grade categories
router.post('/', authenticateToken, requireRole('admin', 'teacher'), maybeMultipart(coverUpload.single('coverImageFile')), async (req, res) => {
  const { title, course_code, subject, section_name, category_id, short_description, description, cover_image, status } = req.body;
  if (!title || !String(title).trim()) {
    if (req.file) deleteStoredFile(toRelativeStoragePath(req.file.path));
    return res.status(400).json({ error: 'Course title is required.' });
  }

  let uploadedRelPath = null;
  let finalCoverUrl = cover_image || 'https://images.unsplash.com/photo-1516321318423-f06f85e504b3?w=600';

  if (req.file) {
    const sig = validateUploadedFileSignature(req.file.path);
    if (!sig.valid) {
      deleteStoredFile(toRelativeStoragePath(req.file.path));
      return res.status(400).json({ error: sig.error });
    }
    uploadedRelPath = toRelativeStoragePath(req.file.path);
    finalCoverUrl = `/api/files/public/course-cover/${req.file.filename}`;
  }

  const conn = await pool.getConnection();
  try {
    await conn.beginTransaction();

    const code = (course_code && String(course_code).trim()) || `CRS-${Date.now().toString().slice(-4)}`;
    const secName = (section_name && String(section_name).trim()) || 'Section A';
    const subj = (subject && String(subject).trim()) || null;

    const [result] = await conn.query(`
      INSERT INTO courses (title, subject, section_name, course_code, category_id, short_description, description, cover_image, cover_image_path, status, created_by)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `, [
      String(title).trim(),
      subj,
      secName,
      code,
      category_id || 1,
      short_description || '',
      description || '',
      finalCoverUrl,
      uploadedRelPath,
      status || 'published',
      req.user.id
    ]);

    const newCourseId = result.insertId;

    if (req.user.role === 'teacher') {
      await conn.query(`INSERT IGNORE INTO course_teachers (course_id, teacher_id) VALUES (?, ?)`, [newCourseId, req.user.id]);
    }

    // Create default section and unique class code
    const [secRes] = await conn.query(
      `INSERT INTO course_sections (course_id, name, created_by) VALUES (?, ?, ?)`,
      [newCourseId, secName, req.user.id]
    );
    const classCode = createSecureClassCode(code);
    await conn.query(
      `INSERT INTO class_codes (course_id, section_id, teacher_id, code, is_active) VALUES (?, ?, ?, ?, TRUE)`,
      [newCourseId, secRes.insertId, req.user.id, classCode]
    );

    // Seed default configurable grading categories (sum = 100%)
    const defaultCats = [
      ['Assignments', 'assignment', 20.00, 1],
      ['Quizzes', 'quiz', 30.00, 2],
      ['Activities', 'activity', 20.00, 3],
      ['Examinations', 'examination', 30.00, 4]
    ];
    for (const [catName, catType, weight, pos] of defaultCats) {
      await conn.query(
        `INSERT INTO grade_categories (course_id, name, category_type, weight, position, created_by) VALUES (?, ?, ?, ?, ?, ?)`,
        [newCourseId, catName, catType, weight, pos, req.user.id]
      );
    }

    await conn.commit();
    res.status(201).json({
      id: newCourseId,
      course_code: code,
      class_code: classCode,
      cover_image: finalCoverUrl,
      section_id: secRes.insertId,
      message: 'Course created successfully with class code and grading categories!'
    });
  } catch (err) {
    await conn.rollback();
    if (uploadedRelPath) deleteStoredFile(uploadedRelPath);
    if (err.code === 'ER_DUP_ENTRY') {
      return res.status(409).json({ error: 'That course code is already in use. Choose a unique course code.' });
    }
    res.status(500).json({ error: err.message });
  } finally {
    conn.release();
  }
});

// Update course (supports replacing cover image via multipart upload or updating subject/section/details)
router.patch('/:id', authenticateToken, requireRole('admin', 'teacher'), maybeMultipart(coverUpload.single('coverImageFile')), async (req, res) => {
  const courseId = Number(req.params.id);
  const { title, course_code, subject, section_name, category_id, short_description, description, cover_image, status } = req.body;

  try {
    const allowed = await verifyTeacherCourseAccess(req.user.id, req.user.role, courseId);
    if (!allowed) {
      if (req.file) deleteStoredFile(toRelativeStoragePath(req.file.path));
      return res.status(403).json({ error: 'You are not authorized to edit this course.' });
    }

    const [existingRows] = await pool.query(`SELECT cover_image_path FROM courses WHERE id = ? LIMIT 1`, [courseId]);
    if (existingRows.length === 0) {
      if (req.file) deleteStoredFile(toRelativeStoragePath(req.file.path));
      return res.status(404).json({ error: 'Course not found.' });
    }

    let newCoverUrl = cover_image !== undefined ? cover_image : null;
    let newCoverPath = null;
    let replaceCoverPath = false;

    if (req.file) {
      const sig = validateUploadedFileSignature(req.file.path);
      if (!sig.valid) {
        deleteStoredFile(toRelativeStoragePath(req.file.path));
        return res.status(400).json({ error: sig.error });
      }
      newCoverPath = toRelativeStoragePath(req.file.path);
      newCoverUrl = `/api/files/public/course-cover/${req.file.filename}`;
      replaceCoverPath = true;
    }

    await pool.query(`
      UPDATE courses
      SET title = COALESCE(?, title),
          subject = COALESCE(?, subject),
          section_name = COALESCE(?, section_name),
          course_code = COALESCE(?, course_code),
          category_id = COALESCE(?, category_id),
          short_description = COALESCE(?, short_description),
          description = COALESCE(?, description),
          cover_image = COALESCE(?, cover_image),
          cover_image_path = ${replaceCoverPath ? '?' : 'cover_image_path'},
          status = COALESCE(?, status)
      WHERE id = ?
    `, replaceCoverPath
      ? [title ?? null, subject ?? null, section_name ?? null, course_code ?? null, category_id ?? null, short_description ?? null, description ?? null, newCoverUrl, newCoverPath, status ?? null, courseId]
      : [title ?? null, subject ?? null, section_name ?? null, course_code ?? null, category_id ?? null, short_description ?? null, description ?? null, newCoverUrl, status ?? null, courseId]
    );

    if (replaceCoverPath && existingRows[0].cover_image_path) {
      deleteStoredFile(existingRows[0].cover_image_path);
    }

    res.json({
      success: true,
      cover_image: newCoverUrl || undefined,
      message: 'Course updated successfully'
    });
  } catch (err) {
    if (req.file) deleteStoredFile(toRelativeStoragePath(req.file.path));
    res.status(500).json({ error: err.message });
  }
});

// Delete or archive course
router.delete('/:id', authenticateToken, requireRole('admin', 'teacher'), async (req, res) => {
  const courseId = Number(req.params.id);
  try {
    const allowed = await verifyTeacherCourseAccess(req.user.id, req.user.role, courseId);
    if (!allowed) {
      return res.status(403).json({ error: 'You are not authorized to archive this course.' });
    }
    await pool.query(`UPDATE courses SET status = 'archived' WHERE id = ?`, [courseId]);
    res.json({ success: true, message: 'Course archived successfully' });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// Assign teacher to course (Admin)
router.post('/:id/teachers', authenticateToken, requireRole('admin'), async (req, res) => {
  const { teacher_id } = req.body;
  try {
    await pool.query(`
      INSERT INTO course_teachers (course_id, teacher_id)
      VALUES (?, ?)
      ON DUPLICATE KEY UPDATE assigned_at = NOW()
    `, [req.params.id, teacher_id]);

    res.json({ success: true, message: 'Teacher assigned to course' });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// Create module (supports optional PDF document upload!)
router.post('/:id/modules', authenticateToken, requireRole('admin', 'teacher'), maybeMultipart(modulePdfUpload.single('document')), async (req, res) => {
  const courseId = Number(req.params.id);
  const { title, description, status, document_title } = req.body;
  if (!title || !String(title).trim()) {
    if (req.file) deleteStoredFile(toRelativeStoragePath(req.file.path));
    return res.status(400).json({ error: 'Module title is required' });
  }

  try {
    const allowed = await verifyTeacherCourseAccess(req.user.id, req.user.role, courseId);
    if (!allowed) {
      if (req.file) deleteStoredFile(toRelativeStoragePath(req.file.path));
      return res.status(403).json({ error: 'You are not authorized to add modules to this course.' });
    }

    let docPath = null;
    let docOriginal = null;
    let docSize = null;
    if (req.file) {
      const sig = validateUploadedFileSignature(req.file.path, '.pdf');
      if (!sig.valid) {
        deleteStoredFile(toRelativeStoragePath(req.file.path));
        return res.status(400).json({ error: sig.error });
      }
      docPath = toRelativeStoragePath(req.file.path);
      docOriginal = req.file.originalname;
      docSize = Math.max(1, Math.round(req.file.size / 1024));
    }

    const [count] = await pool.query(`SELECT COALESCE(MAX(position), 0) as maxPos FROM modules WHERE course_id = ?`, [courseId]);
    const position = (count[0]?.maxPos || 0) + 1;

    const [result] = await pool.query(`
      INSERT INTO modules (course_id, title, description, position, status, document_title, document_path, document_original_name, document_size)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
    `, [
      courseId,
      String(title).trim(),
      description || '',
      position,
      status === 'draft' ? 'draft' : 'published',
      document_title || (docOriginal ? docOriginal.replace(/\.pdf$/i, '') : null),
      docPath,
      docOriginal,
      docSize
    ]);

    res.status(201).json({
      id: result.insertId,
      document_url: docPath ? `/api/files/module-doc/${result.insertId}` : null,
      message: 'Module created successfully'
    });
  } catch (err) {
    if (req.file) deleteStoredFile(toRelativeStoragePath(req.file.path));
    res.status(500).json({ error: err.message });
  }
});

// Update module (title, description, status, position, replace or remove PDF document)
router.patch('/modules/:id', authenticateToken, requireRole('admin', 'teacher'), maybeMultipart(modulePdfUpload.single('document')), async (req, res) => {
  const moduleId = Number(req.params.id);
  const { title, description, status, position, document_title, removeDocument } = req.body;

  try {
    const courseId = await getCourseIdByModule(moduleId);
    if (!courseId) {
      if (req.file) deleteStoredFile(toRelativeStoragePath(req.file.path));
      return res.status(404).json({ error: 'Module not found.' });
    }
    const allowed = await verifyTeacherCourseAccess(req.user.id, req.user.role, courseId);
    if (!allowed) {
      if (req.file) deleteStoredFile(toRelativeStoragePath(req.file.path));
      return res.status(403).json({ error: 'You are not authorized to edit this module.' });
    }

    const [existingRows] = await pool.query(`SELECT * FROM modules WHERE id = ? LIMIT 1`, [moduleId]);
    const existing = existingRows[0];

    let docPath = existing.document_path;
    let docOriginal = existing.document_original_name;
    let docSize = existing.document_size;
    let docTitle = document_title !== undefined ? document_title : existing.document_title;

    if (removeDocument === 'true' || removeDocument === true) {
      if (existing.document_path) deleteStoredFile(existing.document_path);
      docPath = null;
      docOriginal = null;
      docSize = null;
      docTitle = null;
    }

    if (req.file) {
      const sig = validateUploadedFileSignature(req.file.path, '.pdf');
      if (!sig.valid) {
        deleteStoredFile(toRelativeStoragePath(req.file.path));
        return res.status(400).json({ error: sig.error });
      }
      if (existing.document_path) deleteStoredFile(existing.document_path);
      docPath = toRelativeStoragePath(req.file.path);
      docOriginal = req.file.originalname;
      docSize = Math.max(1, Math.round(req.file.size / 1024));
      docTitle = document_title || req.file.originalname.replace(/\.pdf$/i, '');
    }

    await pool.query(
      `UPDATE modules
       SET title = COALESCE(?, title),
           description = COALESCE(?, description),
           status = COALESCE(?, status),
           position = COALESCE(?, position),
           document_title = ?,
           document_path = ?,
           document_original_name = ?,
           document_size = ?
       WHERE id = ?`,
      [title ?? null, description ?? null, status ?? null, position ?? null, docTitle, docPath, docOriginal, docSize, moduleId]
    );

    res.json({
      success: true,
      document_url: docPath ? `/api/files/module-doc/${moduleId}` : null,
      message: 'Module updated successfully.'
    });
  } catch (err) {
    if (req.file) deleteStoredFile(toRelativeStoragePath(req.file.path));
    res.status(500).json({ error: err.message });
  }
});

// Reorder modules inside a course
router.put('/:id/modules/reorder', authenticateToken, requireRole('admin', 'teacher'), async (req, res) => {
  const courseId = Number(req.params.id);
  const { moduleIds } = req.body;
  if (!Array.isArray(moduleIds) || moduleIds.length === 0) {
    return res.status(400).json({ error: 'moduleIds array is required.' });
  }

  const conn = await pool.getConnection();
  try {
    const allowed = await verifyTeacherCourseAccess(req.user.id, req.user.role, courseId);
    if (!allowed) {
      return res.status(403).json({ error: 'You are not authorized to organize modules in this course.' });
    }

    await conn.beginTransaction();
    for (let idx = 0; idx < moduleIds.length; idx++) {
      await conn.query(
        `UPDATE modules SET position = ? WHERE id = ? AND course_id = ?`,
        [idx + 1, Number(moduleIds[idx]), courseId]
      );
    }
    await conn.commit();
    res.json({ success: true, message: 'Module order saved.' });
  } catch (err) {
    await conn.rollback();
    res.status(500).json({ error: err.message });
  } finally {
    conn.release();
  }
});

// Create lesson within a module (supports draft/published, learning objectives, AI slides, and auto-attaching PPTX material!)
router.post('/modules/:moduleId/lessons', authenticateToken, requireRole('admin', 'teacher'), async (req, res) => {
  const moduleId = Number(req.params.moduleId);
  const {
    title,
    description,
    content,
    estimated_minutes,
    status,
    learning_objectives,
    presentation_slides,
    ai_generated,
    ai_model,
    source_document_name,
    attachPresentation
  } = req.body;

  if (!title || !String(title).trim()) {
    return res.status(400).json({ error: 'Lesson title is required' });
  }

  const conn = await pool.getConnection();
  try {
    const courseId = await getCourseIdByModule(moduleId);
    if (!courseId) return res.status(404).json({ error: 'Target module not found.' });

    const allowed = await verifyTeacherCourseAccess(req.user.id, req.user.role, courseId);
    if (!allowed) {
      return res.status(403).json({ error: 'You are not authorized to add lessons to this course.' });
    }

    await conn.beginTransaction();

    const [count] = await conn.query(`SELECT COALESCE(MAX(position), 0) as maxPos FROM lessons WHERE module_id = ?`, [moduleId]);
    const position = (count[0]?.maxPos || 0) + 1;

    const lessonStatus = status === 'draft' ? 'draft' : 'published';
    const objJson = Array.isArray(learning_objectives) ? JSON.stringify(learning_objectives) : null;
    const slidesJson = Array.isArray(presentation_slides) ? JSON.stringify(presentation_slides) : null;

    const [result] = await conn.query(`
      INSERT INTO lessons (
        module_id, title, description, content, estimated_minutes, position, status, is_required,
        learning_objectives, presentation_slides, ai_generated, ai_model, source_document_name
      )
      VALUES (?, ?, ?, ?, ?, ?, ?, TRUE, ?, ?, ?, ?, ?)
    `, [
      moduleId,
      String(title).trim(),
      description || '',
      content || '',
      parseInt(estimated_minutes, 10) || 30,
      position,
      lessonStatus,
      objJson,
      slidesJson,
      Boolean(ai_generated),
      ai_model || null,
      source_document_name || null
    ]);

    const lessonId = result.insertId;
    let presentationMaterialId = null;

    // Attach generated .pptx presentation as a centralized learning material for this lesson
    if (attachPresentation?.storagePath) {
      const [matRes] = await conn.query(
        `INSERT INTO learning_materials (
          course_id, module_id, lesson_id, title, description, storage_path, original_filename,
          file_type, mime_type, file_size, is_visible, allow_download, uploaded_by
        ) VALUES (?, ?, ?, ?, ?, ?, ?, 'pptx', 'application/vnd.openxmlformats-officedocument.presentationml.presentation', ?, ?, TRUE, ?)`,
        [
          courseId,
          moduleId,
          lessonId,
          `${String(title).trim()} — Presentation Slides`,
          'PowerPoint slide deck generated from uploaded lesson material.',
          attachPresentation.storagePath,
          attachPresentation.originalFilename || 'presentation.pptx',
          attachPresentation.fileSizeKb || 120,
          lessonStatus === 'published',
          req.user.id
        ]
      );
      presentationMaterialId = matRes.insertId;
      await conn.query(`UPDATE lessons SET presentation_material_id = ? WHERE id = ?`, [presentationMaterialId, lessonId]);
    }

    await conn.commit();
    res.status(201).json({
      id: lessonId,
      status: lessonStatus,
      presentation_material_id: presentationMaterialId,
      message: lessonStatus === 'draft' ? 'Lesson saved as draft.' : 'Lesson created and published successfully.'
    });
  } catch (err) {
    await conn.rollback();
    res.status(500).json({ error: err.message });
  } finally {
    conn.release();
  }
});

// Update existing lesson (edit content, objectives, slides, or publish a draft)
router.patch('/lessons/:id', authenticateToken, requireRole('admin', 'teacher'), async (req, res) => {
  const lessonId = Number(req.params.id);
  const {
    title,
    description,
    content,
    estimated_minutes,
    status,
    learning_objectives,
    presentation_slides
  } = req.body;

  try {
    const courseId = await getCourseIdByLesson(lessonId);
    if (!courseId) return res.status(404).json({ error: 'Lesson not found.' });

    const allowed = await verifyTeacherCourseAccess(req.user.id, req.user.role, courseId);
    if (!allowed) {
      return res.status(403).json({ error: 'You are not authorized to edit this lesson.' });
    }

    await pool.query(
      `UPDATE lessons
       SET title = COALESCE(?, title),
           description = COALESCE(?, description),
           content = COALESCE(?, content),
           estimated_minutes = COALESCE(?, estimated_minutes),
           status = COALESCE(?, status),
           learning_objectives = COALESCE(?, learning_objectives),
           presentation_slides = COALESCE(?, presentation_slides)
       WHERE id = ?`,
      [
        title ?? null,
        description ?? null,
        content ?? null,
        estimated_minutes ? parseInt(estimated_minutes, 10) : null,
        status ?? null,
        Array.isArray(learning_objectives) ? JSON.stringify(learning_objectives) : null,
        Array.isArray(presentation_slides) ? JSON.stringify(presentation_slides) : null,
        lessonId
      ]
    );

    res.json({ success: true, message: 'Lesson updated successfully.' });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// Delete module
router.delete('/modules/:id', authenticateToken, requireRole('admin', 'teacher'), async (req, res) => {
  const moduleId = Number(req.params.id);
  try {
    const courseId = await getCourseIdByModule(moduleId);
    if (!courseId) return res.status(404).json({ error: 'Module not found.' });

    const allowed = await verifyTeacherCourseAccess(req.user.id, req.user.role, courseId);
    if (!allowed) {
      return res.status(403).json({ error: 'You are not authorized to delete this module.' });
    }

    const [rows] = await pool.query(`SELECT document_path FROM modules WHERE id = ? LIMIT 1`, [moduleId]);
    await pool.query(`DELETE FROM modules WHERE id = ?`, [moduleId]);
    if (rows[0]?.document_path) deleteStoredFile(rows[0].document_path);

    res.json({ success: true, message: 'Module deleted' });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// Delete lesson
router.delete('/lessons/:id', authenticateToken, requireRole('admin', 'teacher'), async (req, res) => {
  const lessonId = Number(req.params.id);
  try {
    const courseId = await getCourseIdByLesson(lessonId);
    if (!courseId) return res.status(404).json({ error: 'Lesson not found.' });

    const allowed = await verifyTeacherCourseAccess(req.user.id, req.user.role, courseId);
    if (!allowed) {
      return res.status(403).json({ error: 'You are not authorized to delete this lesson.' });
    }

    await pool.query(`DELETE FROM lessons WHERE id = ?`, [lessonId]);
    res.json({ success: true, message: 'Lesson deleted' });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

export default router;
