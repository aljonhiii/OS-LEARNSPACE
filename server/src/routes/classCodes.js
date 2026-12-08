import crypto from 'crypto';
import express from 'express';
import { pool } from '../../db.js';
import { authenticateToken, requireRole } from '../middleware/auth.js';
import { verifyTeacherCourseAccess } from '../middleware/accessControl.js';
import { evaluateAndAwardAchievements } from '../services/achievementEngine.js';

const router = express.Router();

export function createSecureClassCode(prefix = '') {
  const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  const bytes = crypto.randomBytes(8);
  let randomPart = '';
  for (let i = 0; i < 6; i++) {
    randomPart += alphabet[bytes[i] % alphabet.length];
  }
  const cleanPrefix = String(prefix || '')
    .replace(/[^A-Z0-9]/gi, '')
    .toUpperCase()
    .slice(0, 3);
  return cleanPrefix ? `${cleanPrefix}-${randomPart.slice(0, 5)}` : randomPart;
}

async function generateUniqueClassCode(conn, prefix = '') {
  for (let attempt = 0; attempt < 15; attempt++) {
    const candidate = createSecureClassCode(prefix);
    const [existing] = await conn.query(`SELECT id FROM class_codes WHERE code = ? LIMIT 1`, [candidate]);
    if (existing.length === 0) return candidate;
  }
  return createSecureClassCode('') + crypto.randomBytes(2).toString('hex').toUpperCase();
}

// List sections, class codes, and enrolled students for a course (Teacher / Admin)
router.get('/course/:courseId', authenticateToken, requireRole('admin', 'teacher'), async (req, res) => {
  const courseId = Number(req.params.courseId);
  try {
    const allowed = await verifyTeacherCourseAccess(req.user.id, req.user.role, courseId);
    if (!allowed) {
      return res.status(403).json({ error: 'You are not assigned to manage this course.' });
    }

    const [courses] = await pool.query(`SELECT id, title, course_code, subject, section_name FROM courses WHERE id = ?`, [courseId]);
    if (courses.length === 0) return res.status(404).json({ error: 'Course not found.' });

    const [sections] = await pool.query(
      `SELECT s.*,
              COUNT(DISTINCT e.student_id) as enrolled_count
       FROM course_sections s
       LEFT JOIN enrollments e ON e.section_id = s.id AND e.status = 'active'
       WHERE s.course_id = ?
       GROUP BY s.id
       ORDER BY s.created_at ASC`,
      [courseId]
    );

    const [codes] = await pool.query(
      `SELECT cc.*, cs.name as section_name, CONCAT(u.first_name, ' ', u.last_name) as teacher_name
       FROM class_codes cc
       LEFT JOIN course_sections cs ON cc.section_id = cs.id
       LEFT JOIN users u ON cc.teacher_id = u.id
       WHERE cc.course_id = ?
       ORDER BY cc.created_at DESC`,
      [courseId]
    );

    const [students] = await pool.query(
      `SELECT e.id as enrollment_id, u.id as student_id,
              CONCAT(u.first_name, ' ', u.last_name) as name,
              u.email, u.avatar_url, e.status, e.enrolled_at, e.joined_via_code,
              cs.id as section_id, cs.name as section_name
       FROM enrollments e
       JOIN users u ON e.student_id = u.id
       LEFT JOIN course_sections cs ON e.section_id = cs.id
       WHERE e.course_id = ?
       ORDER BY e.enrolled_at DESC`,
      [courseId]
    );

    res.json({
      course: courses[0],
      sections,
      codes,
      students
    });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// Create a new course section + automatically generate a unique class code for it
router.post('/course/:courseId/sections', authenticateToken, requireRole('admin', 'teacher'), async (req, res) => {
  const courseId = Number(req.params.courseId);
  const { name, schedule, room } = req.body;
  if (!name || !String(name).trim()) {
    return res.status(400).json({ error: 'Section name is required.' });
  }

  const conn = await pool.getConnection();
  try {
    const allowed = await verifyTeacherCourseAccess(req.user.id, req.user.role, courseId);
    if (!allowed) {
      return res.status(403).json({ error: 'You are not assigned to manage this course.' });
    }

    const [courseRows] = await conn.query(`SELECT id, course_code FROM courses WHERE id = ?`, [courseId]);
    if (courseRows.length === 0) return res.status(404).json({ error: 'Course not found.' });

    await conn.beginTransaction();

    const [secRes] = await conn.query(
      `INSERT INTO course_sections (course_id, name, schedule, room, created_by) VALUES (?, ?, ?, ?, ?)`,
      [courseId, String(name).trim(), schedule || null, room || null, req.user.id]
    );
    const sectionId = secRes.insertId;
    const code = await generateUniqueClassCode(conn, courseRows[0].course_code);

    const [codeRes] = await conn.query(
      `INSERT INTO class_codes (course_id, section_id, teacher_id, code, is_active) VALUES (?, ?, ?, ?, TRUE)`,
      [courseId, sectionId, req.user.id, code]
    );

    await conn.commit();
    res.status(201).json({
      success: true,
      section: { id: sectionId, course_id: courseId, name: String(name).trim(), schedule: schedule || null, room: room || null },
      classCode: { id: codeRes.insertId, code, is_active: true, section_id: sectionId }
    });
  } catch (err) {
    await conn.rollback();
    if (err.code === 'ER_DUP_ENTRY') {
      return res.status(409).json({ error: 'A section with that name already exists in this course.' });
    }
    res.status(500).json({ error: err.message });
  } finally {
    conn.release();
  }
});

// Generate a new class code for a course/section
router.post('/course/:courseId/generate', authenticateToken, requireRole('admin', 'teacher'), async (req, res) => {
  const courseId = Number(req.params.courseId);
  const { section_id, expires_at } = req.body || {};

  const conn = await pool.getConnection();
  try {
    const allowed = await verifyTeacherCourseAccess(req.user.id, req.user.role, courseId);
    if (!allowed) {
      return res.status(403).json({ error: 'You are not assigned to manage this course.' });
    }

    const [courseRows] = await conn.query(`SELECT id, course_code FROM courses WHERE id = ?`, [courseId]);
    if (courseRows.length === 0) return res.status(404).json({ error: 'Course not found.' });

    const code = await generateUniqueClassCode(conn, courseRows[0].course_code);
    const [result] = await conn.query(
      `INSERT INTO class_codes (course_id, section_id, teacher_id, code, is_active, expires_at)
       VALUES (?, ?, ?, ?, TRUE, ?)`,
      [courseId, section_id || null, req.user.id, code, expires_at || null]
    );

    res.status(201).json({
      success: true,
      id: result.insertId,
      code,
      is_active: true,
      course_id: courseId,
      section_id: section_id || null
    });
  } catch (err) {
    res.status(500).json({ error: err.message });
  } finally {
    conn.release();
  }
});

// Regenerate an existing class code
router.post('/:id/regenerate', authenticateToken, requireRole('admin', 'teacher'), async (req, res) => {
  const conn = await pool.getConnection();
  try {
    const [rows] = await conn.query(
      `SELECT cc.*, c.course_code FROM class_codes cc JOIN courses c ON cc.course_id = c.id WHERE cc.id = ? LIMIT 1`,
      [req.params.id]
    );
    if (rows.length === 0) return res.status(404).json({ error: 'Class code not found.' });

    const allowed = await verifyTeacherCourseAccess(req.user.id, req.user.role, rows[0].course_id);
    if (!allowed) {
      return res.status(403).json({ error: 'You are not assigned to manage this course.' });
    }

    const newCode = await generateUniqueClassCode(conn, rows[0].course_code);
    await conn.query(
      `UPDATE class_codes SET code = ?, is_active = TRUE, updated_at = NOW() WHERE id = ?`,
      [newCode, req.params.id]
    );

    await conn.query(
      `INSERT INTO audit_logs (actor_user_id, action, entity_type, entity_id, summary)
       VALUES (?, 'REGENERATE_CLASS_CODE', 'class_codes', ?, ?)`,
      [req.user.id, req.params.id, `Regenerated class code for course #${rows[0].course_id} to ${newCode}`]
    );

    res.json({ success: true, id: Number(req.params.id), code: newCode, is_active: true });
  } catch (err) {
    res.status(500).json({ error: err.message });
  } finally {
    conn.release();
  }
});

// Enable or disable a class code
router.patch('/:id/toggle', authenticateToken, requireRole('admin', 'teacher'), async (req, res) => {
  try {
    const [rows] = await pool.query(`SELECT * FROM class_codes WHERE id = ? LIMIT 1`, [req.params.id]);
    if (rows.length === 0) return res.status(404).json({ error: 'Class code not found.' });

    const allowed = await verifyTeacherCourseAccess(req.user.id, req.user.role, rows[0].course_id);
    if (!allowed) {
      return res.status(403).json({ error: 'You are not assigned to manage this course.' });
    }

    const nextActive = typeof req.body?.is_active === 'boolean' ? req.body.is_active : !rows[0].is_active;
    await pool.query(`UPDATE class_codes SET is_active = ? WHERE id = ?`, [nextActive, req.params.id]);

    res.json({
      success: true,
      id: Number(req.params.id),
      is_active: nextActive,
      message: nextActive ? 'Class code enabled.' : 'Class code disabled.'
    });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// Student joins a course/section via class code (Google Classroom style!)
router.post('/join', authenticateToken, requireRole('student'), async (req, res) => {
  const rawCode = String(req.body?.code || '').trim().toUpperCase();
  if (!rawCode) {
    return res.status(400).json({ error: 'Please enter a valid class code.' });
  }

  const conn = await pool.getConnection();
  try {
    await conn.beginTransaction();

    const [codeRows] = await conn.query(
      `SELECT cc.*, c.title as course_title, c.course_code, c.subject, c.section_name as course_section_name,
              c.status as course_status, cs.name as section_name,
              CONCAT(t.first_name, ' ', t.last_name) as teacher_name
       FROM class_codes cc
       JOIN courses c ON cc.course_id = c.id
       LEFT JOIN course_sections cs ON cc.section_id = cs.id
       LEFT JOIN users t ON cc.teacher_id = t.id
       WHERE UPPER(cc.code) = ?
       LIMIT 1`,
      [rawCode]
    );

    if (codeRows.length === 0) {
      await conn.rollback();
      return res.status(404).json({ error: `Class code "${rawCode}" was not found. Double-check the code with your instructor.` });
    }

    const cc = codeRows[0];

    if (!cc.is_active) {
      await conn.rollback();
      return res.status(403).json({ error: 'This class code has been disabled by the instructor.' });
    }

    if (cc.expires_at && new Date(cc.expires_at) < new Date()) {
      await conn.rollback();
      return res.status(403).json({ error: 'This class code has expired. Request an updated code from your instructor.' });
    }

    if (cc.course_status !== 'published') {
      await conn.rollback();
      return res.status(403).json({ error: 'This course is not currently open for enrollment.' });
    }

    // Prevent duplicate enrollment in the same course
    const [existing] = await conn.query(
      `SELECT id, status, section_id FROM enrollments WHERE course_id = ? AND student_id = ? LIMIT 1`,
      [cc.course_id, req.user.id]
    );

    if (existing.length > 0 && existing[0].status === 'active') {
      await conn.rollback();
      return res.status(409).json({
        error: `You are already enrolled in "${cc.course_title}" (${cc.section_name || cc.course_section_name || 'Default Section'}).`,
        alreadyEnrolled: true,
        courseId: cc.course_id,
        courseTitle: cc.course_title
      });
    }

    if (existing.length > 0) {
      await conn.query(
        `UPDATE enrollments SET status = 'active', section_id = ?, joined_via_code = ?, enrolled_at = NOW() WHERE id = ?`,
        [cc.section_id || null, rawCode, existing[0].id]
      );
    } else {
      await conn.query(
        `INSERT INTO enrollments (course_id, student_id, section_id, joined_via_code, status, enrolled_at)
         VALUES (?, ?, ?, ?, 'active', NOW())`,
        [cc.course_id, req.user.id, cc.section_id || null, rawCode]
      );
    }

    await conn.query(`UPDATE class_codes SET usage_count = usage_count + 1 WHERE id = ?`, [cc.id]);

    // Find first published lesson so client can optionally jump in
    const [firstLesson] = await conn.query(
      `SELECT l.id FROM lessons l
       JOIN modules m ON l.module_id = m.id
       WHERE m.course_id = ? AND l.status = 'published'
       ORDER BY m.position ASC, l.position ASC
       LIMIT 1`,
      [cc.course_id]
    );

    // Notify student & log enrollment
    await conn.query(
      `INSERT INTO notifications (user_id, type, title, message, related_id)
       VALUES (?, 'enrollment', 'Joined Classroom', ?, ?)`,
      [req.user.id, `You joined ${cc.course_title} (${cc.section_name || cc.course_section_name || 'Section A'}) using code ${rawCode}.`, cc.course_id]
    );

    await conn.query(
      `INSERT INTO audit_logs (actor_user_id, action, entity_type, entity_id, summary)
       VALUES (?, 'CLASS_CODE_JOIN', 'enrollments', ?, ?)`,
      [req.user.id, cc.course_id, `Student #${req.user.id} joined course #${cc.course_id} via class code ${rawCode}`]
    );

    await conn.commit();

    let newlyUnlocked = [];
    try {
      const evalRes = await evaluateAndAwardAchievements(req.user.id, {
        courseId: cc.course_id,
        contextLabel: cc.course_title
      });
      newlyUnlocked = evalRes?.newlyUnlocked || [];
    } catch (achErr) {
      console.error('Class code achievement evaluation error:', achErr);
    }

    res.status(201).json({
      success: true,
      message: `Successfully joined ${cc.course_title}${cc.section_name ? ` — ${cc.section_name}` : ''}!`,
      newlyUnlocked,
      course: {
        id: cc.course_id,
        title: cc.course_title,
        course_code: cc.course_code,
        subject: cc.subject,
        section_id: cc.section_id,
        section_name: cc.section_name || cc.course_section_name || 'Section A',
        teacher_name: cc.teacher_name,
        first_lesson_id: firstLesson[0]?.id || null
      }
    });
  } catch (err) {
    await conn.rollback();
    res.status(500).json({ error: err.message });
  } finally {
    conn.release();
  }
});

export default router;
