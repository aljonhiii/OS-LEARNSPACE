import express from 'express';
import { pool } from '../../db.js';
import { authenticateToken, requireRole } from '../middleware/auth.js';
import { verifyTeacherCourseAccess, verifyStudentEnrollment } from '../middleware/accessControl.js';
import { evaluateAndAwardAchievements } from '../services/achievementEngine.js';
import {
  createUploader,
  validateUploadedFileSignature,
  toRelativeStoragePath,
  deleteStoredFile
} from '../services/fileStorage.js';

const router = express.Router();
const assignmentAttachmentUpload = createUploader({ subdir: 'assignments', mode: 'document', maxMb: 25 });
const submissionAttachmentUpload = createUploader({ subdir: 'submissions', mode: 'document', maxMb: 25 });

function maybeSingleFile(uploader, fieldName) {
  return (req, res, next) => {
    if (!req.is('multipart/form-data')) return next();
    uploader.single(fieldName)(req, res, (err) => {
      if (err) return res.status(400).json({ error: err.message });
      next();
    });
  };
}

function validateSafeUrl(raw) {
  if (!raw || !String(raw).trim()) return null;
  const trimmed = String(raw).trim();
  try {
    const parsed = new URL(trimmed);
    if (!['http:', 'https:'].includes(parsed.protocol)) {
      throw new Error('Reference URL must start with http:// or https://');
    }
    return parsed.toString();
  } catch {
    throw new Error('Please enter a valid reference URL starting with http:// or https://');
  }
}

function normalizeDateTime(val) {
  if (!val || !String(val).trim()) return null;
  const str = String(val).trim().replace('T', ' ');
  return str.length === 16 ? `${str}:00` : str;
}

// List assignments (role-filtered: students see enrolled courses; teachers see their assigned courses)
router.get('/', authenticateToken, async (req, res) => {
  const { courseId } = req.query;
  const user = req.user;

  try {
    let query = `
      SELECT a.*, c.title as course_title, c.course_code,
             gc.name as category_name,
             COUNT(DISTINCT s.id) as total_submissions,
             COUNT(DISTINCT CASE WHEN s.status = 'graded' THEN s.id END) as graded_count
      FROM assignments a
      JOIN courses c ON a.course_id = c.id
      LEFT JOIN grade_categories gc ON a.grade_category_id = gc.id
      LEFT JOIN submissions s ON a.id = s.assignment_id
      WHERE 1=1
    `;
    const params = [];

    if (user.role === 'student') {
      query += ` AND EXISTS (
        SELECT 1 FROM enrollments e
        WHERE e.course_id = a.course_id AND e.student_id = ? AND e.status IN ('active', 'completed')
      )`;
      params.push(user.id);
    } else if (user.role === 'teacher') {
      query += ` AND (c.created_by = ? OR EXISTS (
        SELECT 1 FROM course_teachers ct WHERE ct.course_id = c.id AND ct.teacher_id = ?
      ))`;
      params.push(user.id, user.id);
    }

    if (courseId) {
      query += ` AND a.course_id = ?`;
      params.push(courseId);
    }

    query += ` GROUP BY a.id ORDER BY a.due_at ASC, a.created_at DESC`;
    const [assignments] = await pool.query(query, params);

    for (const a of assignments) {
      a.attachment_url = a.attachment_path ? `/api/files/assignment/${a.id}` : null;
      if (user.role === 'student') {
        const [mySub] = await pool.query(`
          SELECT s.*, g.score, g.max_score, g.student_feedback
          FROM submissions s
          LEFT JOIN assignment_grades g ON s.id = g.submission_id
          WHERE s.assignment_id = ? AND s.student_id = ?
        `, [a.id, user.id]);
        a.mySubmission = mySub[0]
          ? { ...mySub[0], attachment_url: mySub[0].attachment_path ? `/api/files/submission/${mySub[0].id}` : null }
          : null;
      }
    }

    res.json(assignments);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// Create assignment (Teacher / Admin) with optional attachment upload, external URL, due date/time, submission requirements
router.post('/', authenticateToken, requireRole('admin', 'teacher'), maybeSingleFile(assignmentAttachmentUpload, 'attachment'), async (req, res) => {
  const {
    course_id,
    title,
    instructions,
    max_score,
    due_at,
    allow_late,
    reference_url,
    submission_requirements,
    grade_category_id
  } = req.body;

  const cleanup = () => {
    if (req.file) deleteStoredFile(toRelativeStoragePath(req.file.path));
  };

  if (!course_id || !title || !String(title).trim()) {
    cleanup();
    return res.status(400).json({ error: 'Course ID and assignment title are required.' });
  }

  try {
    const allowed = await verifyTeacherCourseAccess(req.user.id, req.user.role, Number(course_id));
    if (!allowed) {
      cleanup();
      return res.status(403).json({ error: 'You are not authorized to create assignments for this course.' });
    }

    const validatedUrl = validateSafeUrl(reference_url);

    let attPath = null;
    let attName = null;
    let attMime = null;
    if (req.file) {
      const sig = validateUploadedFileSignature(req.file.path);
      if (!sig.valid) {
        cleanup();
        return res.status(400).json({ error: sig.error });
      }
      attPath = toRelativeStoragePath(req.file.path);
      attName = req.file.originalname;
      attMime = req.file.mimetype;
    }

    // Default to course's assignment grade category if not explicitly provided
    let resolvedCatId = grade_category_id ? Number(grade_category_id) : null;
    if (!resolvedCatId) {
      const [catRows] = await pool.query(
        `SELECT id FROM grade_categories WHERE course_id = ? AND category_type = 'assignment' LIMIT 1`,
        [course_id]
      );
      resolvedCatId = catRows[0]?.id || null;
    }

    const allowLateFlag = allow_late === 'false' || allow_late === false ? false : true;

    const [result] = await pool.query(`
      INSERT INTO assignments (
        course_id, title, instructions, max_score, available_at, due_at, allow_late_submission,
        status, created_by, reference_url, attachment_path, attachment_name, attachment_mime,
        submission_requirements, grade_category_id
      )
      VALUES (?, ?, ?, ?, NOW(), ?, ?, 'open', ?, ?, ?, ?, ?, ?, ?)
    `, [
      Number(course_id),
      String(title).trim(),
      instructions || '',
      parseInt(max_score, 10) || 100,
      normalizeDateTime(due_at),
      allowLateFlag,
      req.user.id,
      validatedUrl,
      attPath,
      attName,
      attMime,
      submission_requirements || null,
      resolvedCatId
    ]);

    res.status(201).json({
      id: result.insertId,
      attachment_url: attPath ? `/api/files/assignment/${result.insertId}` : null,
      message: 'Assignment created successfully'
    });
  } catch (err) {
    cleanup();
    res.status(err.message.includes('valid reference URL') || err.message.includes('http://') ? 400 : 500).json({ error: err.message });
  }
});

// Update assignment (edit fields, URL, requirements, due date/time, replace or remove attachment)
router.patch('/:id', authenticateToken, requireRole('admin', 'teacher'), maybeSingleFile(assignmentAttachmentUpload, 'attachment'), async (req, res) => {
  const assignmentId = Number(req.params.id);
  const cleanup = () => {
    if (req.file) deleteStoredFile(toRelativeStoragePath(req.file.path));
  };

  try {
    const [rows] = await pool.query(`SELECT * FROM assignments WHERE id = ? LIMIT 1`, [assignmentId]);
    if (rows.length === 0) {
      cleanup();
      return res.status(404).json({ error: 'Assignment not found.' });
    }
    const existing = rows[0];
    const allowed = await verifyTeacherCourseAccess(req.user.id, req.user.role, existing.course_id);
    if (!allowed) {
      cleanup();
      return res.status(403).json({ error: 'You are not authorized to edit this assignment.' });
    }

    const {
      title,
      instructions,
      max_score,
      due_at,
      allow_late,
      reference_url,
      submission_requirements,
      grade_category_id,
      status,
      removeAttachment
    } = req.body;

    const validatedUrl = reference_url !== undefined ? validateSafeUrl(reference_url) : existing.reference_url;

    let attPath = existing.attachment_path;
    let attName = existing.attachment_name;
    let attMime = existing.attachment_mime;

    if (removeAttachment === 'true' || removeAttachment === true) {
      if (existing.attachment_path) deleteStoredFile(existing.attachment_path);
      attPath = null;
      attName = null;
      attMime = null;
    }

    if (req.file) {
      const sig = validateUploadedFileSignature(req.file.path);
      if (!sig.valid) {
        cleanup();
        return res.status(400).json({ error: sig.error });
      }
      if (existing.attachment_path) deleteStoredFile(existing.attachment_path);
      attPath = toRelativeStoragePath(req.file.path);
      attName = req.file.originalname;
      attMime = req.file.mimetype;
    }

    const nextAllowLate = allow_late !== undefined
      ? !(allow_late === 'false' || allow_late === false)
      : Boolean(existing.allow_late_submission);

    await pool.query(
      `UPDATE assignments
       SET title = ?,
           instructions = ?,
           max_score = ?,
           due_at = ?,
           allow_late_submission = ?,
           status = ?,
           reference_url = ?,
           attachment_path = ?,
           attachment_name = ?,
           attachment_mime = ?,
           submission_requirements = ?,
           grade_category_id = ?
       WHERE id = ?`,
      [
        title !== undefined ? String(title).trim() : existing.title,
        instructions !== undefined ? instructions : existing.instructions,
        max_score !== undefined ? parseInt(max_score, 10) || existing.max_score : existing.max_score,
        due_at !== undefined ? normalizeDateTime(due_at) : existing.due_at,
        nextAllowLate,
        status || existing.status,
        validatedUrl,
        attPath,
        attName,
        attMime,
        submission_requirements !== undefined ? submission_requirements : existing.submission_requirements,
        grade_category_id !== undefined ? (grade_category_id ? Number(grade_category_id) : null) : existing.grade_category_id,
        assignmentId
      ]
    );

    res.json({
      success: true,
      attachment_url: attPath ? `/api/files/assignment/${assignmentId}` : null,
      message: 'Assignment updated successfully.'
    });
  } catch (err) {
    cleanup();
    res.status(err.message.includes('valid reference URL') || err.message.includes('http://') ? 400 : 500).json({ error: err.message });
  }
});

// Get assignment details
router.get('/:id', authenticateToken, async (req, res) => {
  const assignmentId = req.params.id;
  const userId = req.user.id;
  const userRole = req.user.role;

  try {
    const [assignments] = await pool.query(`
      SELECT a.*, c.title as course_title, c.course_code
      FROM assignments a
      JOIN courses c ON a.course_id = c.id
      WHERE a.id = ?
    `, [assignmentId]);

    if (assignments.length === 0) return res.status(404).json({ error: 'Assignment not found' });
    const assignment = {
      ...assignments[0],
      attachment_url: assignments[0].attachment_path ? `/api/files/assignment/${assignments[0].id}` : null
    };

    if (userRole === 'teacher' || userRole === 'admin') {
      const allowed = await verifyTeacherCourseAccess(userId, userRole, assignment.course_id);
      if (!allowed) return res.status(403).json({ error: 'Access denied to this course assignment.' });

      const [submissions] = await pool.query(`
        SELECT s.*, CONCAT(u.first_name, ' ', u.last_name) as student_name, u.avatar_url,
               g.score, g.max_score, g.student_feedback, g.graded_at
        FROM submissions s
        JOIN users u ON s.student_id = u.id
        LEFT JOIN assignment_grades g ON s.id = g.submission_id
        WHERE s.assignment_id = ?
        ORDER BY s.submitted_at DESC
      `, [assignmentId]);

      return res.json({
        ...assignment,
        submissions: submissions.map((s) => ({
          ...s,
          attachment_url: s.attachment_path ? `/api/files/submission/${s.id}` : null
        }))
      });
    }

    const enrolled = await verifyStudentEnrollment(userId, assignment.course_id);
    if (!enrolled) return res.status(403).json({ error: 'You must be enrolled in this course to view this assignment.' });

    const [mySubmissions] = await pool.query(`
      SELECT s.*, g.score, g.max_score, g.student_feedback, g.graded_at
      FROM submissions s
      LEFT JOIN assignment_grades g ON s.id = g.submission_id
      WHERE s.assignment_id = ? AND s.student_id = ?
    `, [assignmentId, userId]);

    res.json({
      ...assignment,
      mySubmission: mySubmissions[0]
        ? { ...mySubmissions[0], attachment_url: mySubmissions[0].attachment_path ? `/api/files/submission/${mySubmissions[0].id}` : null }
        : null
    });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// Student submits assignment (supports real file upload AND text/URL submission)
router.post('/:id/submit', authenticateToken, maybeSingleFile(submissionAttachmentUpload, 'file'), async (req, res) => {
  const assignmentId = Number(req.params.id);
  const studentId = req.user.id;
  const { submission_text, file_name } = req.body;

  const cleanup = () => {
    if (req.file) deleteStoredFile(toRelativeStoragePath(req.file.path));
  };

  try {
    const [aRows] = await pool.query(`SELECT id, course_id, due_at, allow_late_submission FROM assignments WHERE id = ? LIMIT 1`, [assignmentId]);
    if (aRows.length === 0) {
      cleanup();
      return res.status(404).json({ error: 'Assignment not found.' });
    }
    const assignment = aRows[0];

    if (req.user.role === 'student') {
      const enrolled = await verifyStudentEnrollment(studentId, assignment.course_id);
      if (!enrolled) {
        cleanup();
        return res.status(403).json({ error: 'You must be enrolled in this course to submit work.' });
      }
    }

    const isPastDue = assignment.due_at && new Date(assignment.due_at) < new Date();
    if (isPastDue && !assignment.allow_late_submission) {
      cleanup();
      return res.status(403).json({ error: 'The deadline for this assignment has passed and late submissions are disabled.' });
    }

    let attPath = null;
    let attMime = null;
    let finalFileName = file_name || 'submission-file.pdf';

    if (req.file) {
      const sig = validateUploadedFileSignature(req.file.path);
      if (!sig.valid) {
        cleanup();
        return res.status(400).json({ error: sig.error });
      }
      attPath = toRelativeStoragePath(req.file.path);
      attMime = req.file.mimetype;
      finalFileName = req.file.originalname;
    }

    const subStatus = isPastDue ? 'late' : 'submitted';

    await pool.query(`
      INSERT INTO submissions (assignment_id, student_id, submission_text, file_name, attachment_path, attachment_mime, status, is_late, submitted_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, NOW())
      ON DUPLICATE KEY UPDATE
        submission_text = VALUES(submission_text),
        file_name = VALUES(file_name),
        attachment_path = COALESCE(VALUES(attachment_path), attachment_path),
        attachment_mime = COALESCE(VALUES(attachment_mime), attachment_mime),
        status = VALUES(status),
        is_late = VALUES(is_late),
        submitted_at = NOW()
    `, [assignmentId, studentId, submission_text || '', finalFileName, attPath, attMime, subStatus, Boolean(isPastDue)]);

    let newlyUnlocked = [];
    if (req.user.role === 'student') {
      try {
        const evalRes = await evaluateAndAwardAchievements(studentId, {
          courseId: assignment.course_id,
          contextLabel: 'Assignment Submission'
        });
        newlyUnlocked = evalRes?.newlyUnlocked || [];
      } catch (achErr) {
        console.error('Assignment submission achievement error:', achErr);
      }
    }

    res.json({ success: true, status: subStatus, message: 'Assignment submitted successfully!', newlyUnlocked });
  } catch (err) {
    cleanup();
    res.status(500).json({ error: err.message });
  }
});

// Teacher grades a submission (enforces course ownership + logs immutable grade_change_logs)
router.post('/submissions/:id/grade', authenticateToken, requireRole('admin', 'teacher'), async (req, res) => {
  const submissionId = Number(req.params.id);
  const teacherId = req.user.id;
  const { score, max_score, feedback } = req.body;

  const conn = await pool.getConnection();
  try {
    const [subRows] = await conn.query(
      `SELECT s.id, s.student_id, s.assignment_id, a.course_id, a.title as assignment_title, a.max_score as assignment_max,
              g.score as previous_score, g.student_feedback as previous_feedback
       FROM submissions s
       JOIN assignments a ON s.assignment_id = a.id
       LEFT JOIN assignment_grades g ON s.id = g.submission_id
       WHERE s.id = ? LIMIT 1`,
      [submissionId]
    );
    if (subRows.length === 0) return res.status(404).json({ error: 'Submission not found.' });
    const sub = subRows[0];

    const allowed = await verifyTeacherCourseAccess(teacherId, req.user.role, sub.course_id);
    if (!allowed) return res.status(403).json({ error: 'You are not authorized to grade submissions for this course.' });

    const effectiveMax = parseFloat(max_score) || parseFloat(sub.assignment_max) || 100;
    const numericScore = parseFloat(score);
    if (Number.isNaN(numericScore) || numericScore < 0 || numericScore > effectiveMax) {
      return res.status(400).json({ error: `Score must be between 0 and ${effectiveMax}.` });
    }

    await conn.beginTransaction();

    await conn.query(`
      INSERT INTO assignment_grades (submission_id, graded_by, score, max_score, student_feedback, graded_at)
      VALUES (?, ?, ?, ?, ?, NOW())
      ON DUPLICATE KEY UPDATE score = VALUES(score), max_score = VALUES(max_score), student_feedback = VALUES(student_feedback), graded_by = VALUES(graded_by), graded_at = NOW()
    `, [submissionId, teacherId, numericScore, effectiveMax, feedback || null]);

    await conn.query(`UPDATE submissions SET status = 'graded' WHERE id = ?`, [submissionId]);

    // Keep unified student_grades & grade_change_logs in sync
    await conn.query(`
      INSERT INTO student_grades (course_id, student_id, source_type, source_id, score, max_score, remarks, updated_by)
      VALUES (?, ?, 'assignment', ?, ?, ?, ?, ?)
      ON DUPLICATE KEY UPDATE score = VALUES(score), max_score = VALUES(max_score), remarks = VALUES(remarks), updated_by = VALUES(updated_by)
    `, [sub.course_id, sub.student_id, sub.assignment_id, numericScore, effectiveMax, feedback || null, teacherId]);

    await conn.query(`
      INSERT INTO grade_change_logs (course_id, student_id, source_type, source_id, item_title, previous_score, new_score, max_score, previous_remarks, new_remarks, modified_by)
      VALUES (?, ?, 'assignment', ?, ?, ?, ?, ?, ?, ?, ?)
    `, [
      sub.course_id,
      sub.student_id,
      sub.assignment_id,
      sub.assignment_title,
      sub.previous_score,
      numericScore,
      effectiveMax,
      sub.previous_feedback,
      feedback || null,
      teacherId
    ]);

    await conn.commit();
    try {
      await evaluateAndAwardAchievements(sub.student_id, {
        courseId: sub.course_id,
        contextLabel: `${sub.assignment_title} (${numericScore}/${effectiveMax})`
      });
    } catch (achErr) {
      console.error('Graded achievement evaluation error:', achErr);
    }
    res.json({ success: true, message: 'Grade and feedback recorded successfully!' });
  } catch (err) {
    await conn.rollback();
    res.status(500).json({ error: err.message });
  } finally {
    conn.release();
  }
});

// Delete assignment
router.delete('/:id', authenticateToken, requireRole('admin', 'teacher'), async (req, res) => {
  try {
    const [rows] = await pool.query(`SELECT id, course_id, attachment_path FROM assignments WHERE id = ? LIMIT 1`, [req.params.id]);
    if (rows.length === 0) return res.status(404).json({ error: 'Assignment not found.' });

    const allowed = await verifyTeacherCourseAccess(req.user.id, req.user.role, rows[0].course_id);
    if (!allowed) return res.status(403).json({ error: 'You are not authorized to delete this assignment.' });

    await pool.query(`DELETE FROM assignments WHERE id = ?`, [req.params.id]);
    if (rows[0].attachment_path) deleteStoredFile(rows[0].attachment_path);

    res.json({ success: true, message: 'Assignment deleted' });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

export default router;
