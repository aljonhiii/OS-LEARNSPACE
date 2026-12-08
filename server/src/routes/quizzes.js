import crypto from 'crypto';
import express from 'express';
import { pool } from '../../db.js';
import { authenticateToken, requireRole } from '../middleware/auth.js';
import { verifyTeacherCourseAccess, verifyStudentEnrollment } from '../middleware/accessControl.js';
import { evaluateAndAwardAchievements } from '../services/achievementEngine.js';

const router = express.Router();

function normalizeAnswerText(val) {
  return String(val || '')
    .trim()
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .replace(/[.,!?;:]+$/g, '');
}

// List quizzes (role-filtered: students see published quizzes in enrolled courses; teachers see their courses)
router.get('/', authenticateToken, async (req, res) => {
  const { courseId } = req.query;
  const user = req.user;

  try {
    let query = `
      SELECT q.*, c.title as course_title, c.course_code,
             COUNT(DISTINCT quest.id) as question_count,
             COUNT(DISTINCT qa.id) as attempt_count,
             COALESCE(SUM(CASE WHEN qa.violation_count > 0 THEN 1 ELSE 0 END), 0) as flagged_attempts
      FROM quizzes q
      JOIN courses c ON q.course_id = c.id
      LEFT JOIN questions quest ON q.id = quest.quiz_id
      LEFT JOIN quiz_attempts qa ON q.id = qa.quiz_id AND qa.status != 'in_progress'
      WHERE 1=1
    `;
    const params = [];

    if (user.role === 'student') {
      query += ` AND q.status = 'published' AND EXISTS (
        SELECT 1 FROM enrollments e
        WHERE e.course_id = q.course_id AND e.student_id = ? AND e.status IN ('active', 'completed')
      )`;
      params.push(user.id);
    } else if (user.role === 'teacher') {
      query += ` AND (c.created_by = ? OR EXISTS (
        SELECT 1 FROM course_teachers ct WHERE ct.course_id = c.id AND ct.teacher_id = ?
      ))`;
      params.push(user.id, user.id);
    }

    if (courseId) {
      query += ` AND q.course_id = ?`;
      params.push(courseId);
    }

    query += ` GROUP BY q.id ORDER BY q.created_at DESC`;
    const [quizzes] = await pool.query(query, params);

    if (user.role === 'student') {
      for (const q of quizzes) {
        const [myAttempts] = await pool.query(
          `SELECT * FROM quiz_attempts WHERE quiz_id = ? AND student_id = ? ORDER BY attempt_number DESC`,
          [q.id, user.id]
        );
        q.myAttempts = myAttempts;
        q.completedAttemptsCount = myAttempts.filter((a) => a.status !== 'in_progress').length;
        q.inProgressAttempt = myAttempts.find((a) => a.status === 'in_progress') || null;
        q.hasPassed = myAttempts.some((a) => a.status !== 'in_progress' && a.max_score > 0 && (a.score / a.max_score) * 100 >= q.passing_score);
      }
    }

    res.json(quizzes);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// Create quiz (Teacher / Admin) — supports monitoring rules, draft/published status, and optional batch questions[]
router.post('/', authenticateToken, requireRole('admin', 'teacher'), async (req, res) => {
  const {
    course_id,
    title,
    instructions,
    time_limit_minutes,
    max_attempts,
    passing_score,
    status,
    monitoring_enabled,
    max_violations,
    violation_action,
    grade_category_id,
    ai_generated,
    ai_model,
    questions
  } = req.body;

  if (!course_id || !title || !String(title).trim()) {
    return res.status(400).json({ error: 'Course and quiz title are required.' });
  }

  const conn = await pool.getConnection();
  try {
    const allowed = await verifyTeacherCourseAccess(req.user.id, req.user.role, Number(course_id));
    if (!allowed) {
      return res.status(403).json({ error: 'You are not authorized to create quizzes for this course.' });
    }

    await conn.beginTransaction();

    let resolvedCatId = grade_category_id ? Number(grade_category_id) : null;
    if (!resolvedCatId) {
      const [catRows] = await conn.query(
        `SELECT id FROM grade_categories WHERE course_id = ? AND category_type = 'quiz' LIMIT 1`,
        [course_id]
      );
      resolvedCatId = catRows[0]?.id || null;
    }

    const validAction = ['warn', 'auto_submit', 'lock'].includes(violation_action) ? violation_action : 'auto_submit';
    const validStatus = ['draft', 'published', 'closed'].includes(status) ? status : 'published';

    const [result] = await conn.query(`
      INSERT INTO quizzes (
        course_id, title, instructions, time_limit_minutes, max_attempts, passing_score, status, created_by,
        monitoring_enabled, max_violations, violation_action, grade_category_id, ai_generated, ai_model
      )
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `, [
      Number(course_id),
      String(title).trim(),
      instructions || '',
      parseInt(time_limit_minutes, 10) || 15,
      parseInt(max_attempts, 10) || 3,
      parseFloat(passing_score) || 70.00,
      validStatus,
      req.user.id,
      monitoring_enabled !== false,
      Math.min(20, Math.max(1, parseInt(max_violations, 10) || 3)),
      validAction,
      resolvedCatId,
      Boolean(ai_generated),
      ai_model || null
    ]);

    const quizId = result.insertId;

    if (Array.isArray(questions) && questions.length > 0) {
      for (let idx = 0; idx < questions.length; idx++) {
        const q = questions[idx];
        if (!q?.question_text || !String(q.question_text).trim()) continue;
        const qType = ['multiple_choice', 'true_false', 'identification', 'short_answer'].includes(q.question_type)
          ? q.question_type
          : 'multiple_choice';

        const [qRes] = await conn.query(
          `INSERT INTO questions (quiz_id, question_type, question_text, points, position, explanation, correct_answer)
           VALUES (?, ?, ?, ?, ?, ?, ?)`,
          [
            quizId,
            qType,
            String(q.question_text).trim(),
            parseFloat(q.points) || 10,
            idx + 1,
            q.explanation || '',
            q.correct_answer || null
          ]
        );
        const questionId = qRes.insertId;

        if ((qType === 'multiple_choice' || qType === 'true_false') && Array.isArray(q.choices)) {
          for (let cIdx = 0; cIdx < q.choices.length; cIdx++) {
            const c = q.choices[cIdx];
            await conn.query(
              `INSERT INTO question_choices (question_id, choice_text, is_correct, position)
               VALUES (?, ?, ?, ?)`,
              [questionId, String(c.text || c.choice_text || '').trim(), Boolean(c.isCorrect || c.is_correct), cIdx + 1]
            );
          }
        }
      }
    }

    await conn.commit();
    res.status(201).json({
      id: quizId,
      status: validStatus,
      message: validStatus === 'draft' ? 'Quiz saved as draft.' : 'Quiz created and published successfully.'
    });
  } catch (err) {
    await conn.rollback();
    res.status(500).json({ error: err.message });
  } finally {
    conn.release();
  }
});

// Update quiz settings (duration, passing score, status, monitoring rules)
router.patch('/:id', authenticateToken, requireRole('admin', 'teacher'), async (req, res) => {
  const quizId = Number(req.params.id);
  try {
    const [rows] = await pool.query(`SELECT * FROM quizzes WHERE id = ? LIMIT 1`, [quizId]);
    if (rows.length === 0) return res.status(404).json({ error: 'Quiz not found.' });
    const existing = rows[0];

    const allowed = await verifyTeacherCourseAccess(req.user.id, req.user.role, existing.course_id);
    if (!allowed) return res.status(403).json({ error: 'You are not authorized to edit this quiz.' });

    const {
      title,
      instructions,
      time_limit_minutes,
      max_attempts,
      passing_score,
      status,
      monitoring_enabled,
      max_violations,
      violation_action
    } = req.body;

    await pool.query(
      `UPDATE quizzes
       SET title = ?,
           instructions = ?,
           time_limit_minutes = ?,
           max_attempts = ?,
           passing_score = ?,
           status = ?,
           monitoring_enabled = ?,
           max_violations = ?,
           violation_action = ?
       WHERE id = ?`,
      [
        title !== undefined ? String(title).trim() : existing.title,
        instructions !== undefined ? instructions : existing.instructions,
        time_limit_minutes !== undefined ? parseInt(time_limit_minutes, 10) : existing.time_limit_minutes,
        max_attempts !== undefined ? parseInt(max_attempts, 10) : existing.max_attempts,
        passing_score !== undefined ? parseFloat(passing_score) : existing.passing_score,
        status || existing.status,
        monitoring_enabled !== undefined ? Boolean(monitoring_enabled) : Boolean(existing.monitoring_enabled),
        max_violations !== undefined ? Math.min(20, Math.max(1, parseInt(max_violations, 10))) : existing.max_violations,
        ['warn', 'auto_submit', 'lock'].includes(violation_action) ? violation_action : existing.violation_action,
        quizId
      ]
    );

    res.json({ success: true, message: 'Quiz updated successfully.' });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// Add question to quiz (supports multiple_choice, true_false, identification)
router.post('/:id/questions', authenticateToken, requireRole('admin', 'teacher'), async (req, res) => {
  const quizId = Number(req.params.id);
  const { question_text, question_type, points, explanation, choices, correct_answer } = req.body;
  if (!question_text || !String(question_text).trim()) {
    return res.status(400).json({ error: 'Question text is required.' });
  }

  const conn = await pool.getConnection();
  try {
    const [qRows] = await conn.query(`SELECT course_id FROM quizzes WHERE id = ? LIMIT 1`, [quizId]);
    if (qRows.length === 0) return res.status(404).json({ error: 'Quiz not found.' });
    const allowed = await verifyTeacherCourseAccess(req.user.id, req.user.role, qRows[0].course_id);
    if (!allowed) return res.status(403).json({ error: 'You are not authorized to edit this quiz.' });

    await conn.beginTransaction();

    const [count] = await conn.query(`SELECT COALESCE(MAX(position), 0) as maxPos FROM questions WHERE quiz_id = ?`, [quizId]);
    const position = (count[0]?.maxPos || 0) + 1;
    const qType = ['multiple_choice', 'true_false', 'identification', 'short_answer'].includes(question_type)
      ? question_type
      : 'multiple_choice';

    const [questResult] = await conn.query(`
      INSERT INTO questions (quiz_id, question_type, question_text, points, position, explanation, correct_answer)
      VALUES (?, ?, ?, ?, ?, ?, ?)
    `, [quizId, qType, String(question_text).trim(), parseFloat(points) || 10, position, explanation || '', correct_answer || null]);

    const questionId = questResult.insertId;

    if ((qType === 'multiple_choice' || qType === 'true_false') && Array.isArray(choices)) {
      for (let i = 0; i < choices.length; i++) {
        const c = choices[i];
        await conn.query(`
          INSERT INTO question_choices (question_id, choice_text, is_correct, position)
          VALUES (?, ?, ?, ?)
        `, [questionId, String(c.text || c.choice_text || '').trim(), Boolean(c.isCorrect || c.is_correct), i + 1]);
      }
    }

    await conn.commit();
    res.status(201).json({ id: questionId, message: 'Question added successfully' });
  } catch (err) {
    await conn.rollback();
    res.status(500).json({ error: err.message });
  } finally {
    conn.release();
  }
});

// Edit an existing quiz question
router.patch('/questions/:questionId', authenticateToken, requireRole('admin', 'teacher'), async (req, res) => {
  const questionId = Number(req.params.questionId);
  const { question_text, question_type, points, explanation, correct_answer, choices } = req.body;

  const conn = await pool.getConnection();
  try {
    const [rows] = await conn.query(
      `SELECT quest.*, q.course_id FROM questions quest JOIN quizzes q ON quest.quiz_id = q.id WHERE quest.id = ? LIMIT 1`,
      [questionId]
    );
    if (rows.length === 0) return res.status(404).json({ error: 'Question not found.' });
    const existing = rows[0];

    const allowed = await verifyTeacherCourseAccess(req.user.id, req.user.role, existing.course_id);
    if (!allowed) return res.status(403).json({ error: 'You are not authorized to edit this question.' });

    await conn.beginTransaction();

    const nextType = question_type || existing.question_type;
    await conn.query(
      `UPDATE questions
       SET question_type = ?, question_text = ?, points = ?, explanation = ?, correct_answer = ?
       WHERE id = ?`,
      [
        nextType,
        question_text !== undefined ? String(question_text).trim() : existing.question_text,
        points !== undefined ? parseFloat(points) : existing.points,
        explanation !== undefined ? explanation : existing.explanation,
        correct_answer !== undefined ? correct_answer : existing.correct_answer,
        questionId
      ]
    );

    if (Array.isArray(choices)) {
      await conn.query(`DELETE FROM question_choices WHERE question_id = ?`, [questionId]);
      if (nextType === 'multiple_choice' || nextType === 'true_false') {
        for (let i = 0; i < choices.length; i++) {
          const c = choices[i];
          await conn.query(
            `INSERT INTO question_choices (question_id, choice_text, is_correct, position) VALUES (?, ?, ?, ?)`,
            [questionId, String(c.text || c.choice_text || '').trim(), Boolean(c.isCorrect || c.is_correct), i + 1]
          );
        }
      }
    }

    await conn.commit();
    res.json({ success: true, message: 'Question updated successfully.' });
  } catch (err) {
    await conn.rollback();
    res.status(500).json({ error: err.message });
  } finally {
    conn.release();
  }
});

// Delete a single quiz question
router.delete('/questions/:questionId', authenticateToken, requireRole('admin', 'teacher'), async (req, res) => {
  try {
    const [rows] = await pool.query(
      `SELECT quest.id, q.course_id FROM questions quest JOIN quizzes q ON quest.quiz_id = q.id WHERE quest.id = ? LIMIT 1`,
      [req.params.questionId]
    );
    if (rows.length === 0) return res.status(404).json({ error: 'Question not found.' });
    const allowed = await verifyTeacherCourseAccess(req.user.id, req.user.role, rows[0].course_id);
    if (!allowed) return res.status(403).json({ error: 'You are not authorized to delete this question.' });

    await pool.query(`DELETE FROM questions WHERE id = ?`, [req.params.questionId]);
    res.json({ success: true, message: 'Question deleted.' });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// Teacher/Admin: inspect all student attempts & violation monitoring logs for a quiz
router.get('/:id/attempts', authenticateToken, requireRole('admin', 'teacher'), async (req, res) => {
  const quizId = Number(req.params.id);
  try {
    const [qRows] = await pool.query(`SELECT id, course_id, title, max_violations, violation_action, monitoring_enabled FROM quizzes WHERE id = ? LIMIT 1`, [quizId]);
    if (qRows.length === 0) return res.status(404).json({ error: 'Quiz not found.' });

    const allowed = await verifyTeacherCourseAccess(req.user.id, req.user.role, qRows[0].course_id);
    if (!allowed) return res.status(403).json({ error: 'You are not authorized to view attempts for this quiz.' });

    const [attempts] = await pool.query(
      `SELECT qa.*, CONCAT(u.first_name, ' ', u.last_name) as student_name, u.email as student_email, u.avatar_url
       FROM quiz_attempts qa
       JOIN users u ON qa.student_id = u.id
       WHERE qa.quiz_id = ?
       ORDER BY qa.started_at DESC`,
      [quizId]
    );

    for (const att of attempts) {
      const [events] = await pool.query(
        `SELECT * FROM quiz_violation_events WHERE attempt_id = ? ORDER BY occurred_at ASC`,
        [att.id]
      );
      att.events = events;
    }

    res.json({
      quiz: qRows[0],
      attempts
    });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// Student starts (or resumes after refresh/disconnect) a monitored quiz attempt
router.post('/:id/attempts/start', authenticateToken, async (req, res) => {
  const quizId = Number(req.params.id);
  const studentId = req.user.id;
  const { existingSessionToken } = req.body || {};

  try {
    const [qRows] = await pool.query(`SELECT * FROM quizzes WHERE id = ? LIMIT 1`, [quizId]);
    if (qRows.length === 0) return res.status(404).json({ error: 'Quiz not found.' });
    const quiz = qRows[0];

    if (req.user.role === 'student') {
      const enrolled = await verifyStudentEnrollment(studentId, quiz.course_id);
      if (!enrolled) return res.status(403).json({ error: 'Enroll in this course before taking this quiz.' });
      if (quiz.status !== 'published') return res.status(403).json({ error: 'This quiz is not currently published.' });
    }

    // Check for an active in_progress attempt (handles browser refresh / crash recovery!)
    const [inProgressRows] = await pool.query(
      `SELECT * FROM quiz_attempts WHERE quiz_id = ? AND student_id = ? AND status = 'in_progress' ORDER BY attempt_number DESC LIMIT 1`,
      [quizId, studentId]
    );

    if (inProgressRows.length > 0) {
      const active = inProgressRows[0];
      const elapsedSec = Math.floor((Date.now() - new Date(active.started_at).getTime()) / 1000);
      const totalSec = (quiz.time_limit_minutes || 15) * 60;
      const remainingSeconds = Math.max(0, totalSec - elapsedSec);

      // Record non-violation page_refresh/resume telemetry event
      if (existingSessionToken && existingSessionToken === active.session_token) {
        await pool.query(
          `INSERT INTO quiz_violation_events (attempt_id, quiz_id, student_id, event_type, is_violation, details)
           VALUES (?, ?, ?, 'page_refresh', FALSE, 'Attempt resumed after browser refresh or reconnection (not counted as violation)')`,
          [active.id, quizId, studentId]
        );
      }

      const [events] = await pool.query(
        `SELECT * FROM quiz_violation_events WHERE attempt_id = ? ORDER BY occurred_at ASC`,
        [active.id]
      );

      return res.json({
        attemptId: active.id,
        attemptNumber: active.attempt_number,
        sessionToken: active.session_token,
        startedAt: active.started_at,
        remainingSeconds,
        violationCount: active.violation_count || 0,
        maxViolations: quiz.max_violations || 3,
        violationAction: quiz.violation_action || 'auto_submit',
        monitoringEnabled: Boolean(quiz.monitoring_enabled),
        status: active.status,
        resumed: true,
        events
      });
    }

    const [countRows] = await pool.query(
      `SELECT COUNT(*) as cnt FROM quiz_attempts WHERE quiz_id = ? AND student_id = ?`,
      [quizId, studentId]
    );
    const completedCount = countRows[0].cnt;
    if (quiz.max_attempts && completedCount >= quiz.max_attempts) {
      return res.status(403).json({ error: `Maximum attempt limit (${quiz.max_attempts}) reached for this quiz.` });
    }

    const [maxScoreRows] = await pool.query(
      `SELECT COALESCE(SUM(points), 0) as totalPts FROM questions WHERE quiz_id = ?`,
      [quizId]
    );
    const maxScore = parseFloat(maxScoreRows[0]?.totalPts) || 0;
    const sessionToken = crypto.randomUUID();
    const attemptNumber = completedCount + 1;

    const [insertRes] = await pool.query(
      `INSERT INTO quiz_attempts (quiz_id, student_id, attempt_number, score, max_score, status, violation_count, session_token, started_at, last_heartbeat_at)
       VALUES (?, ?, ?, 0, ?, 'in_progress', 0, ?, NOW(), NOW())`,
      [quizId, studentId, attemptNumber, maxScore, sessionToken]
    );

    res.status(201).json({
      attemptId: insertRes.insertId,
      attemptNumber,
      sessionToken,
      startedAt: new Date().toISOString(),
      remainingSeconds: (quiz.time_limit_minutes || 15) * 60,
      violationCount: 0,
      maxViolations: quiz.max_violations || 3,
      violationAction: quiz.violation_action || 'auto_submit',
      monitoringEnabled: Boolean(quiz.monitoring_enabled),
      status: 'in_progress',
      resumed: false,
      events: []
    });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// Record quiz attempt monitoring event (distinguishes genuine violations from refreshes/network drops!)
router.post('/attempts/:attemptId/events', authenticateToken, async (req, res) => {
  const attemptId = Number(req.params.attemptId);
  const { event_type, duration_ms, details } = req.body || {};

  const ALLOWED_EVENTS = new Set([
    'tab_switch',
    'window_blur',
    'window_focus',
    'page_refresh',
    'network_offline',
    'network_online'
  ]);
  const VIOLATION_EVENTS = new Set(['tab_switch', 'window_blur']);

  if (!ALLOWED_EVENTS.has(event_type)) {
    return res.status(400).json({ error: 'Invalid monitoring event type.' });
  }

  const conn = await pool.getConnection();
  try {
    const [attRows] = await conn.query(
      `SELECT qa.*, q.monitoring_enabled, q.max_violations, q.violation_action
       FROM quiz_attempts qa
       JOIN quizzes q ON qa.quiz_id = q.id
       WHERE qa.id = ? LIMIT 1`,
      [attemptId]
    );
    if (attRows.length === 0) return res.status(404).json({ error: 'Quiz attempt not found.' });

    const attempt = attRows[0];
    if (Number(attempt.student_id) !== Number(req.user.id) && req.user.role === 'student') {
      return res.status(403).json({ error: 'Unauthorized attempt access.' });
    }
    if (attempt.status !== 'in_progress') {
      return res.json({
        recorded: false,
        status: attempt.status,
        violationCount: attempt.violation_count || 0,
        limitReached: true
      });
    }

    const isViolation = Boolean(attempt.monitoring_enabled) && VIOLATION_EVENTS.has(event_type);

    await conn.beginTransaction();

    await conn.query(
      `INSERT INTO quiz_violation_events (attempt_id, quiz_id, student_id, event_type, is_violation, duration_ms, details)
       VALUES (?, ?, ?, ?, ?, ?, ?)`,
      [
        attemptId,
        attempt.quiz_id,
        attempt.student_id,
        event_type,
        isViolation,
        duration_ms ? parseInt(duration_ms, 10) : null,
        details ? String(details).slice(0, 240) : null
      ]
    );

    let nextCount = attempt.violation_count || 0;
    if (isViolation) {
      nextCount += 1;
      await conn.query(
        `UPDATE quiz_attempts SET violation_count = ?, last_heartbeat_at = NOW() WHERE id = ?`,
        [nextCount, attemptId]
      );
    } else {
      await conn.query(`UPDATE quiz_attempts SET last_heartbeat_at = NOW() WHERE id = ?`, [attemptId]);
    }

    const maxViolations = attempt.max_violations || 3;
    const limitReached = Boolean(attempt.monitoring_enabled) && isViolation && nextCount >= maxViolations;
    let nextStatus = attempt.status;

    if (limitReached && attempt.violation_action === 'lock') {
      nextStatus = 'locked';
      await conn.query(
        `UPDATE quiz_attempts SET status = 'locked', locked_reason = ?, submitted_at = NOW() WHERE id = ?`,
        [`Attempt locked after reaching ${nextCount}/${maxViolations} monitoring violations.`, attemptId]
      );
      await conn.query(
        `INSERT INTO quiz_violation_events (attempt_id, quiz_id, student_id, event_type, is_violation, details)
         VALUES (?, ?, ?, 'attempt_locked', FALSE, ?)`,
        [attemptId, attempt.quiz_id, attempt.student_id, `Locked automatically at ${nextCount}/${maxViolations} violations.`]
      );
    }

    await conn.commit();

    res.json({
      recorded: true,
      isViolation,
      violationCount: nextCount,
      maxViolations,
      limitReached,
      action: limitReached ? attempt.violation_action : 'none',
      status: nextStatus
    });
  } catch (err) {
    await conn.rollback();
    res.status(500).json({ error: err.message });
  } finally {
    conn.release();
  }
});

// Get quiz details and questions (strips correct answers for students!)
router.get('/:id', authenticateToken, async (req, res) => {
  const quizId = Number(req.params.id);
  const userId = req.user.id;
  const userRole = req.user.role;

  try {
    const [quizzes] = await pool.query(`
      SELECT q.*, c.title as course_title, c.course_code
      FROM quizzes q
      JOIN courses c ON q.course_id = c.id
      WHERE q.id = ?
    `, [quizId]);

    if (quizzes.length === 0) return res.status(404).json({ error: 'Quiz not found' });
    const quiz = quizzes[0];

    const isStaff = userRole === 'admin' || (userRole === 'teacher' && await verifyTeacherCourseAccess(userId, userRole, quiz.course_id));
    if (userRole === 'student') {
      const enrolled = await verifyStudentEnrollment(userId, quiz.course_id);
      if (!enrolled) return res.status(403).json({ error: 'Enroll in this course to access this quiz.' });
    }

    const qCols = isStaff
      ? 'id, quiz_id, question_type, question_text, points, position, explanation, correct_answer'
      : 'id, quiz_id, question_type, question_text, points, position';

    const [questions] = await pool.query(
      `SELECT ${qCols} FROM questions WHERE quiz_id = ? ORDER BY position ASC, id ASC`,
      [quizId]
    );

    for (const q of questions) {
      const fields = isStaff
        ? 'id, question_id, choice_text, is_correct, position'
        : 'id, question_id, choice_text, position';

      const [choices] = await pool.query(
        `SELECT ${fields} FROM question_choices WHERE question_id = ? ORDER BY position ASC, id ASC`,
        [q.id]
      );
      q.choices = choices;
    }

    const [myAttempts] = await pool.query(
      `SELECT * FROM quiz_attempts WHERE quiz_id = ? AND student_id = ? ORDER BY attempt_number DESC`,
      [quizId, userId]
    );

    res.json({
      ...quiz,
      questions,
      myAttempts
    });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// Submit quiz answers and auto-grade (supports multiple_choice, true_false, identification, and tracked attempts!)
router.post('/:id/submit', authenticateToken, async (req, res) => {
  const quizId = Number(req.params.id);
  const studentId = req.user.id;
  const { answers, attemptId: providedAttemptId, autoSubmitted = false, reason = null } = req.body || {};

  const conn = await pool.getConnection();
  try {
    await conn.beginTransaction();

    const [quizRows] = await conn.query(`SELECT * FROM quizzes WHERE id = ? LIMIT 1`, [quizId]);
    if (quizRows.length === 0) {
      await conn.rollback();
      return res.status(404).json({ error: 'Quiz not found.' });
    }
    const quiz = quizRows[0];

    const [questions] = await conn.query(
      `SELECT q.id, q.question_type, q.points, q.correct_answer, q.explanation, qc.id as correct_choice_id, qc.choice_text as correct_choice_text
       FROM questions q
       LEFT JOIN question_choices qc ON q.id = qc.question_id AND qc.is_correct = TRUE
       WHERE q.quiz_id = ?
       ORDER BY q.position ASC, q.id ASC`,
      [quizId]
    );

    let totalScore = 0;
    let maxScore = 0;

    const scoredAnswers = questions.map((q) => {
      const pts = parseFloat(q.points) || 0;
      maxScore += pts;
      const studentAns = Array.isArray(answers) ? answers.find((a) => Number(a.question_id) === Number(q.id)) : null;

      let isCorrect = false;
      if (q.question_type === 'identification' || q.question_type === 'short_answer') {
        const expected = normalizeAnswerText(q.correct_answer);
        const given = normalizeAnswerText(studentAns?.answer_text);
        isCorrect = Boolean(expected && given && given === expected);
      } else {
        isCorrect = Boolean(studentAns && studentAns.selected_choice_id && Number(studentAns.selected_choice_id) === Number(q.correct_choice_id));
      }

      const score = isCorrect ? pts : 0;
      if (isCorrect) totalScore += score;

      return {
        question_id: q.id,
        question_type: q.question_type,
        selected_choice_id: studentAns?.selected_choice_id || null,
        answer_text: studentAns?.answer_text || null,
        correct_answer: q.question_type === 'identification' ? q.correct_answer : q.correct_choice_text,
        explanation: q.explanation || '',
        score,
        max_points: pts,
        is_correct: isCorrect
      };
    });

    const finalStatus = autoSubmitted ? 'auto_submitted' : 'submitted';
    let finalAttemptId = null;
    let violationCount = 0;

    if (providedAttemptId) {
      const [attRows] = await conn.query(
        `SELECT * FROM quiz_attempts WHERE id = ? AND quiz_id = ? AND student_id = ? LIMIT 1`,
        [providedAttemptId, quizId, studentId]
      );
      if (attRows.length > 0 && attRows[0].status === 'in_progress') {
        finalAttemptId = attRows[0].id;
        violationCount = attRows[0].violation_count || 0;
        await conn.query(
          `UPDATE quiz_attempts SET score = ?, max_score = ?, status = ?, locked_reason = ?, submitted_at = NOW() WHERE id = ?`,
          [totalScore, maxScore, finalStatus, reason || null, finalAttemptId]
        );
        await conn.query(`DELETE FROM quiz_answers WHERE attempt_id = ?`, [finalAttemptId]);
        if (autoSubmitted) {
          await conn.query(
            `INSERT INTO quiz_violation_events (attempt_id, quiz_id, student_id, event_type, is_violation, details)
             VALUES (?, ?, ?, 'auto_submit', FALSE, ?)`,
            [finalAttemptId, quizId, studentId, reason || 'Quiz automatically submitted due to monitoring policy or timer expiration.']
          );
        }
      }
    }

    if (!finalAttemptId) {
      const [existingAttempts] = await conn.query(
        `SELECT COUNT(*) as count FROM quiz_attempts WHERE quiz_id = ? AND student_id = ?`,
        [quizId, studentId]
      );
      const attemptNumber = existingAttempts[0].count + 1;

      const [attemptResult] = await conn.query(
        `INSERT INTO quiz_attempts (quiz_id, student_id, attempt_number, score, max_score, status, locked_reason, started_at, submitted_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, NOW(), NOW())`,
        [quizId, studentId, attemptNumber, totalScore, maxScore, finalStatus, reason || null]
      );
      finalAttemptId = attemptResult.insertId;
    }

    for (const ans of scoredAnswers) {
      await conn.query(
        `INSERT INTO quiz_answers (attempt_id, question_id, selected_choice_id, answer_text, score, is_correct)
         VALUES (?, ?, ?, ?, ?, ?)`,
        [finalAttemptId, ans.question_id, ans.selected_choice_id, ans.answer_text, ans.score, ans.is_correct]
      );
    }

    await conn.commit();

    const percentage = maxScore > 0 ? Math.round((totalScore / maxScore) * 100) : 0;
    const passingThreshold = parseFloat(quiz.passing_score) || 70;
    let newlyUnlocked = [];
    if (req.user.role === 'student') {
      try {
        const evalRes = await evaluateAndAwardAchievements(studentId, {
          courseId: quiz.course_id,
          contextLabel: `${quiz.title} (${percentage}%)`
        });
        newlyUnlocked = evalRes?.newlyUnlocked || [];
      } catch (achErr) {
        console.error('Quiz achievement evaluation error:', achErr);
      }
    }

    res.json({
      success: true,
      attemptId: finalAttemptId,
      score: totalScore,
      totalScore,
      maxScore,
      percentage,
      passingScore: passingThreshold,
      passed: percentage >= passingThreshold,
      status: finalStatus,
      violationCount,
      scoredAnswers,
      newlyUnlocked
    });
  } catch (err) {
    await conn.rollback();
    res.status(500).json({ error: err.message });
  } finally {
    conn.release();
  }
});

// Delete quiz
router.delete('/:id', authenticateToken, requireRole('admin', 'teacher'), async (req, res) => {
  try {
    const [rows] = await pool.query(`SELECT id, course_id FROM quizzes WHERE id = ? LIMIT 1`, [req.params.id]);
    if (rows.length === 0) return res.status(404).json({ error: 'Quiz not found.' });
    const allowed = await verifyTeacherCourseAccess(req.user.id, req.user.role, rows[0].course_id);
    if (!allowed) return res.status(403).json({ error: 'You are not authorized to delete this quiz.' });

    await pool.query(`DELETE FROM quizzes WHERE id = ?`, [req.params.id]);
    res.json({ success: true, message: 'Quiz deleted' });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

export default router;
