import jwt from 'jsonwebtoken';
import { pool } from '../../db.js';

const JWT_SECRET = process.env.JWT_SECRET || 'learnspace-secret-key-2026';

/**
 * Verifies whether a user is allowed to manage a specific course (Admin or assigned/creating Teacher).
 */
export async function verifyTeacherCourseAccess(userId, userRole, courseId) {
  if (!courseId) return false;
  if (userRole === 'admin') return true;
  if (userRole !== 'teacher') return false;

  const [rows] = await pool.query(
    `SELECT c.id
     FROM courses c
     LEFT JOIN course_teachers ct ON c.id = ct.course_id AND ct.teacher_id = ?
     WHERE c.id = ? AND (c.created_by = ? OR ct.teacher_id IS NOT NULL)
     LIMIT 1`,
    [userId, courseId, userId]
  );
  return rows.length > 0;
}

/**
 * Verifies whether a student is enrolled in a specific course.
 */
export async function verifyStudentEnrollment(userId, courseId) {
  if (!courseId || !userId) return false;
  const [rows] = await pool.query(
    `SELECT id FROM enrollments WHERE course_id = ? AND student_id = ? AND status IN ('active', 'completed') LIMIT 1`,
    [courseId, userId]
  );
  return rows.length > 0;
}

/**
 * Verifies whether a user can view resources inside a course (Admin, course Teacher, or enrolled Student).
 */
export async function verifyCourseViewAccess(userId, userRole, courseId) {
  if (userRole === 'admin') return true;
  if (userRole === 'teacher') return verifyTeacherCourseAccess(userId, userRole, courseId);
  if (userRole === 'student') return verifyStudentEnrollment(userId, courseId);
  return false;
}

/**
 * Resolves course_id for a given module_id.
 */
export async function getCourseIdByModule(moduleId) {
  const [rows] = await pool.query(`SELECT course_id FROM modules WHERE id = ? LIMIT 1`, [moduleId]);
  return rows[0]?.course_id || null;
}

/**
 * Resolves course_id for a given lesson_id.
 */
export async function getCourseIdByLesson(lessonId) {
  const [rows] = await pool.query(
    `SELECT m.course_id FROM lessons l JOIN modules m ON l.module_id = m.id WHERE l.id = ? LIMIT 1`,
    [lessonId]
  );
  return rows[0]?.course_id || null;
}

/**
 * Auth middleware that accepts Bearer header OR ?token= query parameter (used for inline PDF iframe previews).
 */
export function authenticateHeaderOrQuery(req, res, next) {
  const authHeader = req.headers['authorization'];
  const headerToken = authHeader && authHeader.split(' ')[1];
  const token = headerToken || req.query.token;

  if (!token) {
    return res.status(401).json({ error: 'Authentication required to access this file.' });
  }

  jwt.verify(token, JWT_SECRET, (err, decoded) => {
    if (err) {
      return res.status(403).json({ error: 'Invalid or expired session token.' });
    }
    req.user = decoded;
    next();
  });
}

/**
 * Attaches req.user if a valid Bearer token is present; does not fail when unauthenticated.
 */
export function optionalAuthenticate(req, res, next) {
  const authHeader = req.headers['authorization'];
  const token = authHeader && authHeader.split(' ')[1];
  if (!token) return next();

  jwt.verify(token, JWT_SECRET, (err, decoded) => {
    if (!err) req.user = decoded;
    next();
  });
}
