import express from 'express';
import { pool } from '../../db.js';
import { authenticateToken } from '../middleware/auth.js';
import { verifyCourseViewAccess } from '../middleware/accessControl.js';
import { evaluateAndAwardAchievements } from '../services/achievementEngine.js';

const router = express.Router();

function safeJsonArray(val) {
  if (!val) return [];
  if (Array.isArray(val)) return val;
  try {
    const parsed = JSON.parse(val);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

// Get lesson details (with objectives, slides, attached lesson materials, module PDF, and prev/next navigation)
router.get('/:id', authenticateToken, async (req, res) => {
  const lessonId = Number(req.params.id);
  const userId = req.user.id;
  const userRole = req.user.role;

  try {
    const [lessons] = await pool.query(`
      SELECT l.*, m.title as module_title, m.document_title as module_document_title,
             m.document_path as module_document_path, m.document_original_name as module_document_name,
             c.id as course_id, c.title as course_title, c.course_code
      FROM lessons l
      JOIN modules m ON l.module_id = m.id
      JOIN courses c ON m.course_id = c.id
      WHERE l.id = ?
    `, [lessonId]);

    if (lessons.length === 0) return res.status(404).json({ error: 'Lesson not found' });
    const lesson = lessons[0];

    const allowed = await verifyCourseViewAccess(userId, userRole, lesson.course_id);
    if (!allowed) {
      return res.status(403).json({ error: 'Enroll in this course to view its lessons.' });
    }
    if (userRole === 'student' && lesson.status !== 'published') {
      return res.status(403).json({ error: 'This lesson is still a draft and not yet published.' });
    }

    const [progress] = await pool.query(
      `SELECT status, completed_at FROM lesson_progress WHERE lesson_id = ? AND student_id = ?`,
      [lessonId, userId]
    );

    const visFilter = userRole === 'student' ? 'AND lm.is_visible = 1' : '';
    const [materials] = await pool.query(
      `SELECT lm.*, CONCAT(u.first_name, ' ', u.last_name) as uploader_name
       FROM learning_materials lm
       LEFT JOIN users u ON lm.uploaded_by = u.id
       WHERE lm.lesson_id = ? ${visFilter}
       ORDER BY lm.created_at DESC`,
      [lessonId]
    );

    // Compute prev/next published lessons in this course
    const [courseLessons] = await pool.query(
      `SELECT l.id, l.title
       FROM lessons l
       JOIN modules m ON l.module_id = m.id
       WHERE m.course_id = ? ${userRole === 'student' ? "AND l.status = 'published'" : ''}
       ORDER BY m.position ASC, m.id ASC, l.position ASC, l.id ASC`,
      [lesson.course_id]
    );
    const idx = courseLessons.findIndex((item) => Number(item.id) === lessonId);

    res.json({
      ...lesson,
      learning_objectives: safeJsonArray(lesson.learning_objectives),
      presentation_slides: safeJsonArray(lesson.presentation_slides),
      module_document_url: lesson.module_document_path ? `/api/files/module-doc/${lesson.module_id}` : null,
      materials: materials.map((m) => ({
        ...m,
        preview_url: m.storage_path ? `/api/files/material/${m.id}` : m.external_url,
        download_url: m.storage_path ? `/api/files/material/${m.id}?download=1` : m.external_url
      })),
      prevLesson: idx > 0 ? courseLessons[idx - 1] : null,
      nextLesson: idx >= 0 && idx < courseLessons.length - 1 ? courseLessons[idx + 1] : null,
      isCompleted: progress.length > 0 && progress[0].status === 'completed',
      completedAt: progress[0]?.completed_at || null
    });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// Mark lesson as complete (syncs course progress + awards any newly unlocked milestone achievements!)
router.post('/:id/complete', authenticateToken, async (req, res) => {
  const lessonId = Number(req.params.id);
  const userId = req.user.id;

  try {
    await pool.query(`
      INSERT INTO lesson_progress (lesson_id, student_id, status, completed_at)
      VALUES (?, ?, 'completed', NOW())
      ON DUPLICATE KEY UPDATE status = 'completed', completed_at = NOW()
    `, [lessonId, userId]);

    let newlyUnlocked = [];
    if (req.user.role === 'student') {
      const [metaRows] = await pool.query(
        `SELECT l.title as lesson_title, m.course_id, c.title as course_title
         FROM lessons l
         JOIN modules m ON l.module_id = m.id
         JOIN courses c ON m.course_id = c.id
         WHERE l.id = ? LIMIT 1`,
        [lessonId]
      );
      const evalResult = await evaluateAndAwardAchievements(userId, {
        courseId: metaRows[0]?.course_id || null,
        contextLabel: metaRows[0]?.course_title || metaRows[0]?.lesson_title || 'Lesson Completed'
      });
      newlyUnlocked = evalResult?.newlyUnlocked || [];
    }

    res.json({ success: true, message: 'Lesson marked as completed!', newlyUnlocked });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

export default router;
