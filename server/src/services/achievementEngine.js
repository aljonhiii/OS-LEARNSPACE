import { pool } from '../../db.js';
import { generateCertificateCode } from '../../scripts/migrate-lms-v3.js';
import { emitToUser } from './realtimeBroker.js';

/**
 * Computes scholar rank label & next rank threshold from total earned points.
 */
export function computeScholarRank(totalPoints) {
  const pts = Number(totalPoints) || 0;
  if (pts >= 1000) return { title: 'Grand Scholar', tier: 5, nextPoints: null };
  if (pts >= 650) return { title: 'Dean’s Honors', tier: 4, nextPoints: 1000 };
  if (pts >= 350) return { title: 'Senior Learner', tier: 3, nextPoints: 650 };
  if (pts >= 150) return { title: 'Rising Scholar', tier: 2, nextPoints: 350 };
  return { title: 'New Learner', tier: 1, nextPoints: 150 };
}

/**
 * Recalculates and persists `enrollments.progress_pct` for a student in a specific course
 * (or all enrolled courses if `courseId` is omitted).
 */
export async function syncStudentCourseProgress(studentId, courseId = null) {
  const params = [studentId];
  let courseClause = '';
  if (courseId) {
    courseClause = 'AND e.course_id = ?';
    params.push(Number(courseId));
  }

  const [rows] = await pool.query(
    `SELECT e.id as enrollment_id, e.course_id, c.title as course_title,
            COUNT(DISTINCT CASE WHEN l.status = 'published' THEN l.id END) as total_lessons,
            COUNT(DISTINCT CASE WHEN l.status = 'published' AND lp.status = 'completed' THEN l.id END) as completed_lessons
     FROM enrollments e
     JOIN courses c ON e.course_id = c.id
     LEFT JOIN modules m ON m.course_id = e.course_id
     LEFT JOIN lessons l ON l.module_id = m.id
     LEFT JOIN lesson_progress lp ON lp.lesson_id = l.id AND lp.student_id = e.student_id
     WHERE e.student_id = ? AND e.status IN ('active', 'completed') ${courseClause}
     GROUP BY e.id, e.course_id, c.title`,
    params
  );

  const courseStats = [];
  for (const r of rows) {
    const total = Number(r.total_lessons) || 0;
    const completed = Number(r.completed_lessons) || 0;
    const pct = total > 0 ? Math.min(100, Math.round((completed / total) * 100)) : 0;
    if (total > 0 && pct >= 100) {
      await pool.query(
        `UPDATE enrollments
         SET status = 'completed',
             completed_at = COALESCE(completed_at, NOW())
         WHERE id = ? AND status = 'active'`,
        [r.enrollment_id]
      );
    }
    courseStats.push({
      course_id: r.course_id,
      course_title: r.course_title,
      total_lessons: total,
      completed_lessons: completed,
      progress_pct: pct
    });
  }
  return courseStats;
}

/**
 * Collects live student progress metrics directly from MariaDB.
 */
export async function getStudentProgressMetrics(studentId) {
  const uid = Number(studentId);
  const courseStats = await syncStudentCourseProgress(uid);

  const [
    [lessonRows],
    [subRows],
    [highGradeRows],
    [quizRows]
  ] = await Promise.all([
    pool.query(
      `SELECT COUNT(DISTINCT lesson_id) as cnt
       FROM lesson_progress
       WHERE student_id = ? AND status = 'completed'`,
      [uid]
    ),
    pool.query(
      `SELECT COUNT(*) as cnt FROM submissions WHERE student_id = ?`,
      [uid]
    ),
    pool.query(
      `SELECT COUNT(*) as cnt
       FROM assignment_grades ag
       JOIN submissions s ON ag.submission_id = s.id
       WHERE s.student_id = ? AND ag.max_score > 0 AND (ag.score / ag.max_score) * 100 >= 90`,
      [uid]
    ),
    pool.query(
      `SELECT qa.id, qa.quiz_id, qa.score, qa.max_score, COALESCE(q.passing_score, 70) as passing_score, q.title as quiz_title
       FROM quiz_attempts qa
       JOIN quizzes q ON qa.quiz_id = q.id
       WHERE qa.student_id = ? AND qa.status IN ('submitted', 'auto_submitted', 'graded')`,
      [uid]
    )
  ]);

  const passedQuizIds = new Set();
  const perfectQuizIds = new Set();
  for (const qa of quizRows) {
    const maxS = parseFloat(qa.max_score) || 0;
    const sc = parseFloat(qa.score) || 0;
    const pct = maxS > 0 ? (sc / maxS) * 100 : 0;
    if (pct >= (parseFloat(qa.passing_score) || 70)) passedQuizIds.add(qa.quiz_id);
    if (maxS > 0 && pct >= 100) perfectQuizIds.add(qa.quiz_id);
  }

  const maxCourseProgress = courseStats.reduce((max, c) => Math.max(max, c.progress_pct), 0);
  const coursesCompleted = courseStats.filter((c) => c.total_lessons > 0 && c.progress_pct >= 100).length;

  return {
    courses_enrolled: courseStats.length,
    lessons_completed: Number(lessonRows[0]?.cnt) || 0,
    max_course_progress: maxCourseProgress,
    courses_completed: coursesCompleted,
    assignments_submitted: Number(subRows[0]?.cnt) || 0,
    high_grade_submissions: Number(highGradeRows[0]?.cnt) || 0,
    quizzes_passed: passedQuizIds.size,
    perfect_quizzes: perfectQuizIds.size,
    courseStats
  };
}

/**
 * Evaluates all active achievements against a student's real progress, awards any newly qualified
 * badges with unique certificate verification codes, sends notifications & real-time SSE events,
 * and returns the full achievement + certificate state.
 */
export async function evaluateAndAwardAchievements(studentId, context = {}) {
  const uid = Number(studentId);
  if (!uid) return null;

  const [userRows] = await pool.query(
    `SELECT u.id, u.first_name, u.last_name, u.email, r.name as role
     FROM users u
     JOIN user_roles ur ON u.id = ur.user_id
     JOIN roles r ON ur.role_id = r.id
     WHERE u.id = ? LIMIT 1`,
    [uid]
  );
  if (userRows.length === 0 || userRows[0].role !== 'student') {
    return { achievements: [], newlyUnlocked: [], pendingPopups: [], totalPoints: 0, rank: computeScholarRank(0) };
  }

  const student = userRows[0];
  const studentFullName = `${student.first_name} ${student.last_name}`.trim();

  const metrics = await getStudentProgressMetrics(uid);
  const [definitions] = await pool.query(
    `SELECT * FROM achievement_definitions WHERE is_active = 1 ORDER BY points ASC, id ASC`
  );
  const [earnedRows] = await pool.query(
    `SELECT * FROM student_achievements WHERE student_id = ?`,
    [uid]
  );

  const earnedMap = new Map(earnedRows.map((r) => [Number(r.achievement_id), r]));
  const newlyUnlocked = [];

  for (const def of definitions) {
    const metricKey = def.target_metric;
    const targetVal = Math.max(1, Number(def.target_value) || 1);
    const currentVal = metricKey ? Number(metrics[metricKey] || 0) : 0;

    if (!earnedMap.has(Number(def.id)) && metricKey && currentVal >= targetVal) {
      const certCode = generateCertificateCode();
      const contextLabel =
        context.contextLabel ||
        (metricKey === 'courses_completed'
          ? metrics.courseStats.find((c) => c.progress_pct >= 100)?.course_title
          : metricKey === 'max_course_progress'
          ? metrics.courseStats.find((c) => c.progress_pct >= 50)?.course_title
          : null) ||
        'LearnSpace Academic Milestone';

      try {
        const [ins] = await pool.query(
          `INSERT INTO student_achievements (student_id, achievement_id, certificate_code, course_id, context_label, seen_popup, earned_at)
           VALUES (?, ?, ?, ?, ?, 0, NOW())`,
          [uid, def.id, certCode, context.courseId || null, contextLabel]
        );

        const record = {
          id: ins.insertId,
          student_id: uid,
          achievement_id: def.id,
          certificate_code: certCode,
          course_id: context.courseId || null,
          context_label: contextLabel,
          seen_popup: 0,
          earned_at: new Date().toISOString()
        };
        earnedMap.set(Number(def.id), record);

        const unlockedItem = {
          id: def.id,
          student_achievement_id: record.id,
          code: def.code,
          name: def.name,
          description: def.description,
          icon: def.icon,
          points: def.points,
          category: def.category,
          badge_color: def.badge_color,
          certificate_title: def.certificate_title || `Certificate of Achievement — ${def.name}`,
          certificate_code: certCode,
          context_label: contextLabel,
          student_name: studentFullName,
          earned_at: record.earned_at,
          seen_popup: false,
          unlocked: true
        };
        newlyUnlocked.push(unlockedItem);

        // Insert persistent in-app notification
        await pool.query(
          `INSERT INTO notifications (user_id, type, title, message, related_id)
           VALUES (?, 'achievement', ?, ?, ?)`,
          [
            uid,
            `Achievement Unlocked: ${def.name}`,
            `Congratulations! You earned "${def.name}" (+${def.points} pts). Certificate ${certCode} is ready to download and share.`,
            def.id
          ]
        );

        // Real-time SSE push so certificate pop-up triggers immediately across active tabs!
        emitToUser(uid, 'achievement:unlocked', unlockedItem);
        emitToUser(uid, 'notification:new', {
          type: 'achievement',
          title: `Achievement Unlocked: ${def.name}`,
          message: `You earned "${def.name}" (+${def.points} pts)!`
        });
      } catch (err) {
        // Ignore duplicate race condition cleanly
        if (err.code !== 'ER_DUP_ENTRY') {
          console.error('Achievement award error:', err);
        }
      }
    }
  }

  // Assemble full enriched achievements payload
  const achievements = definitions.map((def) => {
    const earned = earnedMap.get(Number(def.id));
    const targetVal = Math.max(1, Number(def.target_value) || 1);
    const currentVal = def.target_metric ? Number(metrics[def.target_metric] || 0) : (earned ? targetVal : 0);
    const progressPct = earned ? 100 : Math.min(99, Math.round((currentVal / targetVal) * 100));

    return {
      id: def.id,
      student_achievement_id: earned?.id || null,
      code: def.code,
      name: def.name,
      description: def.description,
      icon: def.icon || 'Award',
      points: Number(def.points) || 50,
      category: def.category || 'milestone',
      badge_color: def.badge_color || 'blue',
      target_metric: def.target_metric,
      target_value: targetVal,
      current_value: Math.min(targetVal, currentVal),
      progress_pct: progressPct,
      certificate_title: def.certificate_title || `Certificate of Achievement — ${def.name}`,
      certificate_code: earned?.certificate_code || null,
      context_label: earned?.context_label || null,
      student_name: studentFullName,
      earned_at: earned?.earned_at || null,
      seen_popup: earned ? Boolean(earned.seen_popup) : true,
      unlocked: Boolean(earned)
    };
  });

  const earnedList = achievements.filter((a) => a.unlocked);
  const totalPoints = earnedList.reduce((sum, a) => sum + a.points, 0);
  const pendingPopups = earnedList.filter((a) => !a.seen_popup);

  return {
    studentName: studentFullName,
    metrics,
    achievements,
    newlyUnlocked,
    pendingPopups,
    earnedCount: earnedList.length,
    totalCount: achievements.length,
    totalPoints,
    rank: computeScholarRank(totalPoints)
  };
}
