import express from 'express';
import { pool } from '../../db.js';
import { authenticateToken } from '../middleware/auth.js';
import { evaluateAndAwardAchievements } from '../services/achievementEngine.js';

const router = express.Router();

// Evaluate & fetch authenticated student's achievements, progress bars, certificates & pending popups
router.get('/my', authenticateToken, async (req, res) => {
  try {
    const result = await evaluateAndAwardAchievements(req.user.id);
    res.json(result);
  } catch (err) {
    console.error('Error fetching achievements:', err);
    res.status(500).json({ error: err.message });
  }
});

// Mark an earned achievement certificate popup as seen so it does not re-trigger
router.post('/:achievementId/ack', authenticateToken, async (req, res) => {
  try {
    await pool.query(
      `UPDATE student_achievements SET seen_popup = 1 WHERE student_id = ? AND achievement_id = ?`,
      [req.user.id, Number(req.params.achievementId)]
    );
    res.json({ success: true });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// Mark ALL pending achievement certificate popups as seen
router.post('/ack-all', authenticateToken, async (req, res) => {
  try {
    await pool.query(
      `UPDATE student_achievements SET seen_popup = 1 WHERE student_id = ? AND seen_popup = 0`,
      [req.user.id]
    );
    res.json({ success: true });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// Public-safe certificate verification lookup by unique certificate_code (for shared links!)
router.get('/verify/:code', async (req, res) => {
  try {
    const code = String(req.params.code || '').trim().toUpperCase();
    if (!code) return res.status(400).json({ error: 'Certificate code required.' });

    const [rows] = await pool.query(
      `SELECT sa.certificate_code, sa.earned_at, sa.context_label,
              ad.name as achievement_name, ad.description, ad.points, ad.certificate_title,
              CONCAT(u.first_name, ' ', u.last_name) as student_name
       FROM student_achievements sa
       JOIN achievement_definitions ad ON sa.achievement_id = ad.id
       JOIN users u ON sa.student_id = u.id
       WHERE UPPER(sa.certificate_code) = ?
       LIMIT 1`,
      [code]
    );
    if (rows.length === 0) {
      return res.status(404).json({ valid: false, error: 'Certificate code not found.' });
    }
    res.json({ valid: true, certificate: rows[0] });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

export default router;
