import express from 'express';
import { pool } from '../../db.js';
import { authenticateToken, requireRole } from '../middleware/auth.js';
import { verifyTeacherCourseAccess } from '../middleware/accessControl.js';

const router = express.Router();

function getLetterGrade(pct) {
  if (pct >= 90) return 'A';
  if (pct >= 80) return 'B';
  if (pct >= 70) return 'C';
  if (pct >= 60) return 'D';
  return 'F';
}

async function ensureDefaultCategories(courseId, actorId = 2) {
  const [cats] = await pool.query(
    `SELECT * FROM grade_categories WHERE course_id = ? ORDER BY position ASC, id ASC`,
    [courseId]
  );
  if (cats.length > 0) return cats;

  const defaults = [
    ['Assignments', 'assignment', 20.00, 1],
    ['Quizzes', 'quiz', 30.00, 2],
    ['Activities', 'activity', 20.00, 3],
    ['Examinations', 'examination', 30.00, 4]
  ];
  for (const [name, ctype, weight, pos] of defaults) {
    await pool.query(
      `INSERT IGNORE INTO grade_categories (course_id, name, category_type, weight, position, created_by)
       VALUES (?, ?, ?, ?, ?, ?)`,
      [courseId, name, ctype, weight, pos, actorId]
    );
  }
  const [refetched] = await pool.query(
    `SELECT * FROM grade_categories WHERE course_id = ? ORDER BY position ASC, id ASC`,
    [courseId]
  );
  return refetched;
}

/**
 * Computes the complete weighted gradebook for a course (used by both Teacher Gradebook and Student Grades).
 */
async function buildCourseGradebook(courseId, filterStudentId = null) {
  const [courses] = await pool.query(
    `SELECT id, title, course_code, subject, section_name FROM courses WHERE id = ? LIMIT 1`,
    [courseId]
  );
  if (courses.length === 0) return null;
  const course = courses[0];

  const categories = await ensureDefaultCategories(courseId);
  const defaultAssignCatId = categories.find((c) => c.category_type === 'assignment')?.id || categories[0]?.id || null;
  const defaultQuizCatId = categories.find((c) => c.category_type === 'quiz')?.id || categories[0]?.id || null;

  const [assignments] = await pool.query(
    `SELECT id, title, max_score, due_at, grade_category_id FROM assignments WHERE course_id = ? ORDER BY created_at ASC`,
    [courseId]
  );
  const [quizzes] = await pool.query(
    `SELECT q.id, q.title, q.passing_score, q.grade_category_id,
            COALESCE((SELECT SUM(points) FROM questions WHERE quiz_id = q.id), 100) as computed_max_score
     FROM quizzes q WHERE q.course_id = ? ORDER BY q.created_at ASC`,
    [courseId]
  );
  const [gradeItems] = await pool.query(
    `SELECT gi.*, gc.name as category_name, gc.category_type
     FROM grade_items gi
     JOIN grade_categories gc ON gi.category_id = gc.id
     WHERE gi.course_id = ?
     ORDER BY gc.position ASC, gi.created_at ASC`,
    [courseId]
  );

  // Unified items list mapped to categories
  const normalizedAssignments = assignments.map((a) => ({
    ...a,
    source_type: 'assignment',
    source_id: a.id,
    max_score: parseFloat(a.max_score) || 100,
    category_id: a.grade_category_id || defaultAssignCatId
  }));
  const normalizedQuizzes = quizzes.map((q) => ({
    ...q,
    source_type: 'quiz',
    source_id: q.id,
    max_score: parseFloat(q.computed_max_score) || 100,
    category_id: q.grade_category_id || defaultQuizCatId
  }));
  const normalizedCustomItems = gradeItems.map((gi) => ({
    ...gi,
    source_type: 'grade_item',
    source_id: gi.id,
    max_score: parseFloat(gi.max_score) || 100,
    category_id: gi.category_id
  }));

  const allItems = [...normalizedAssignments, ...normalizedQuizzes, ...normalizedCustomItems];

  let stuQuery = `
    SELECT u.id, CONCAT(u.first_name, ' ', u.last_name) as name, u.email, u.avatar_url,
           e.enrolled_at, e.status as enrollment_status, cs.name as section_name
    FROM enrollments e
    JOIN users u ON e.student_id = u.id
    LEFT JOIN course_sections cs ON e.section_id = cs.id
    WHERE e.course_id = ?
  `;
  const stuParams = [courseId];
  if (filterStudentId) {
    stuQuery += ` AND u.id = ?`;
    stuParams.push(filterStudentId);
  }
  stuQuery += ` ORDER BY u.last_name ASC, u.first_name ASC`;
  const [students] = await pool.query(stuQuery, stuParams);

  // Fetch all manual/overridden student_grades for this course in one query
  const [manualGrades] = await pool.query(
    `SELECT sg.*, CONCAT(m.first_name, ' ', m.last_name) as updated_by_name
     FROM student_grades sg
     LEFT JOIN users m ON sg.updated_by = m.id
     WHERE sg.course_id = ? ${filterStudentId ? 'AND sg.student_id = ?' : ''}`,
    filterStudentId ? [courseId, filterStudentId] : [courseId]
  );
  const manualMap = new Map();
  manualGrades.forEach((mg) => {
    manualMap.set(`${mg.student_id}:${mg.source_type}:${mg.source_id}`, mg);
  });

  for (const s of students) {
    // Native assignment grades
    const [aGrades] = await pool.query(`
      SELECT a.id as assignment_id, g.score, g.max_score, g.student_feedback, g.graded_at
      FROM assignments a
      JOIN submissions sub ON a.id = sub.assignment_id AND sub.student_id = ?
      LEFT JOIN assignment_grades g ON sub.id = g.submission_id
      WHERE a.course_id = ?
    `, [s.id, courseId]);
    const aMap = new Map(aGrades.map((g) => [g.assignment_id, g]));

    // Native quiz scores (highest completed attempt)
    const [qScores] = await pool.query(`
      SELECT q.id as quiz_id, MAX(qa.score) as highest_score, MAX(qa.max_score) as max_score
      FROM quizzes q
      LEFT JOIN quiz_attempts qa ON q.id = qa.quiz_id AND qa.student_id = ? AND qa.status != 'in_progress'
      WHERE q.course_id = ?
      GROUP BY q.id
    `, [s.id, courseId]);
    const qMap = new Map(qScores.map((qs) => [qs.quiz_id, qs]));

    // Build unified item grade entries for this student
    const itemGrades = {};
    const assignmentGradesOut = [];
    const quizScoresOut = [];
    const customItemGradesOut = [];

    for (const item of allItems) {
      const key = `${item.source_type}:${item.source_id}`;
      const manual = manualMap.get(`${s.id}:${key}`);

      let score = null;
      let maxScore = item.max_score;
      let remarks = '';
      let isManualOverride = false;
      let updatedAt = null;
      let updatedByName = null;

      if (manual) {
        score = parseFloat(manual.score);
        maxScore = parseFloat(manual.max_score) || item.max_score;
        remarks = manual.remarks || '';
        isManualOverride = true;
        updatedAt = manual.updated_at;
        updatedByName = manual.updated_by_name || null;
      } else if (item.source_type === 'assignment') {
        const native = aMap.get(item.source_id);
        if (native && native.score !== null && native.score !== undefined) {
          score = parseFloat(native.score);
          maxScore = parseFloat(native.max_score) || item.max_score;
          remarks = native.student_feedback || '';
          updatedAt = native.graded_at;
        }
      } else if (item.source_type === 'quiz') {
        const native = qMap.get(item.source_id);
        if (native && native.highest_score !== null && native.highest_score !== undefined) {
          score = parseFloat(native.highest_score);
          maxScore = parseFloat(native.max_score) || item.max_score;
        }
      }

      const pct = score !== null && maxScore > 0 ? Math.round((score / maxScore) * 1000) / 10 : null;
      const entry = {
        key,
        source_type: item.source_type,
        source_id: item.source_id,
        category_id: item.category_id,
        title: item.title,
        score,
        max_score: maxScore,
        percentage: pct,
        remarks,
        isManualOverride,
        updatedAt,
        updatedByName
      };
      itemGrades[key] = entry;

      if (item.source_type === 'assignment') {
        assignmentGradesOut.push({
          assignment_id: item.source_id,
          score: score !== null ? score : undefined,
          max_score: maxScore,
          student_feedback: remarks
        });
      } else if (item.source_type === 'quiz') {
        quizScoresOut.push({
          quiz_id: item.source_id,
          highest_score: score,
          max_score: maxScore,
          remarks
        });
      } else {
        customItemGradesOut.push({
          grade_item_id: item.source_id,
          category_id: item.category_id,
          title: item.title,
          item_type: item.item_type,
          score,
          max_score: maxScore,
          remarks
        });
      }
    }

    // Weighted category aggregation
    let weightedSum = 0;
    let activeWeightTotal = 0;
    let totalEarnedRaw = 0;
    let totalMaxRaw = 0;

    const categoryBreakdown = categories.map((cat) => {
      const catItems = allItems.filter((i) => Number(i.category_id) === Number(cat.id));
      const gradedInCat = catItems
        .map((i) => itemGrades[`${i.source_type}:${i.source_id}`])
        .filter((e) => e && e.score !== null && e.max_score > 0);

      let earned = 0;
      let possible = 0;
      gradedInCat.forEach((e) => {
        earned += e.score;
        possible += e.max_score;
      });

      totalEarnedRaw += earned;
      totalMaxRaw += possible;

      const weight = parseFloat(cat.weight) || 0;
      const catPct = possible > 0 ? Math.round((earned / possible) * 1000) / 10 : null;
      const weightedContribution = catPct !== null ? Math.round(((catPct * weight) / 100) * 100) / 100 : 0;

      if (catPct !== null) {
        weightedSum += (catPct * weight) / 100;
        activeWeightTotal += weight;
      }

      return {
        category_id: cat.id,
        name: cat.name,
        category_type: cat.category_type,
        weight,
        gradedCount: gradedInCat.length,
        totalItems: catItems.length,
        earned: Math.round(earned * 100) / 100,
        possible: Math.round(possible * 100) / 100,
        percentage: catPct,
        weightedContribution
      };
    });

    // Normalized weighted final grade (scales across categories that have graded items so ungraded future exams don't unfairly zero out mid-term grades!)
    const finalWeightedPct = activeWeightTotal > 0
      ? Math.round((weightedSum / activeWeightTotal) * 1000) / 10
      : 0;
    const absoluteWeightedPct = Math.round(weightedSum * 10) / 10;

    s.assignmentGrades = assignmentGradesOut;
    s.quizScores = quizScoresOut;
    s.customItemGrades = customItemGradesOut;
    s.itemGrades = itemGrades;
    s.categoryBreakdown = categoryBreakdown;
    s.totalEarned = Math.round(totalEarnedRaw * 100) / 100;
    s.totalPossible = Math.round(totalMaxRaw * 100) / 100;
    s.averagePct = Math.round(finalWeightedPct);
    s.weightedFinalPct = finalWeightedPct;
    s.absoluteWeightedPct = absoluteWeightedPct;
    s.activeWeightTotal = Math.round(activeWeightTotal * 10) / 10;
    s.letterGrade = activeWeightTotal > 0 ? getLetterGrade(finalWeightedPct) : 'N/A';
  }

  return {
    course,
    categories: categories.map((c) => ({ ...c, weight: parseFloat(c.weight) })),
    totalWeight: Math.round(categories.reduce((acc, c) => acc + parseFloat(c.weight || 0), 0) * 100) / 100,
    assignments: normalizedAssignments,
    quizzes: normalizedQuizzes,
    gradeItems: normalizedCustomItems,
    students
  };
}

// Teacher / Admin Gradebook Matrix
router.get('/', authenticateToken, async (req, res) => {
  const { courseId } = req.query;
  const user = req.user;

  try {
    let targetCourseId = courseId ? Number(courseId) : null;
    if (!targetCourseId) {
      if (user.role === 'teacher') {
        const [courses] = await pool.query(
          `SELECT c.id FROM courses c LEFT JOIN course_teachers ct ON c.id = ct.course_id
           WHERE c.created_by = ? OR ct.teacher_id = ? ORDER BY c.id ASC LIMIT 1`,
          [user.id, user.id]
        );
        targetCourseId = courses[0]?.id || 1;
      } else {
        const [courses] = await pool.query(`SELECT id FROM courses ORDER BY id ASC LIMIT 1`);
        targetCourseId = courses[0]?.id || 1;
      }
    }

    if (user.role === 'teacher') {
      const allowed = await verifyTeacherCourseAccess(user.id, user.role, targetCourseId);
      if (!allowed) {
        return res.status(403).json({ error: 'You are not authorized to access the gradebook for this course.' });
      }
    } else if (user.role === 'student') {
      const data = await buildCourseGradebook(targetCourseId, user.id);
      if (!data) return res.status(404).json({ error: 'Course not found.' });
      return res.json(data);
    }

    const data = await buildCourseGradebook(targetCourseId);
    if (!data) return res.status(404).json({ error: 'Course not found.' });

    const [recentChanges] = await pool.query(
      `SELECT gcl.*,
              CONCAT(stu.first_name, ' ', stu.last_name) as student_name,
              CONCAT(modu.first_name, ' ', modu.last_name) as modified_by_name
       FROM grade_change_logs gcl
       JOIN users stu ON gcl.student_id = stu.id
       JOIN users modu ON gcl.modified_by = modu.id
       WHERE gcl.course_id = ?
       ORDER BY gcl.created_at DESC
       LIMIT 30`,
      [targetCourseId]
    );

    res.json({
      ...data,
      changeLogs: recentChanges
    });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// Student: fetch weighted grades across ALL enrolled courses
router.get('/my-grades', authenticateToken, async (req, res) => {
  try {
    const [enrollments] = await pool.query(
      `SELECT course_id FROM enrollments WHERE student_id = ? AND status IN ('active', 'completed')`,
      [req.user.id]
    );

    const courseGrades = [];
    for (const row of enrollments) {
      const gb = await buildCourseGradebook(row.course_id, req.user.id);
      if (gb && gb.students.length > 0) {
        courseGrades.push({
          course: gb.course,
          categories: gb.categories,
          student: gb.students[0]
        });
      }
    }

    const gradedCourses = courseGrades.filter((cg) => cg.student.activeWeightTotal > 0);
    const overallAverage = gradedCourses.length > 0
      ? Math.round((gradedCourses.reduce((acc, cg) => acc + cg.student.weightedFinalPct, 0) / gradedCourses.length) * 10) / 10
      : 0;

    res.json({
      overallAverage,
      overallLetter: gradedCourses.length > 0 ? getLetterGrade(overallAverage) : 'N/A',
      courses: courseGrades
    });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// Teacher / Admin: configure custom grading categories & weights (must sum to 100%)
router.put('/categories/:courseId', authenticateToken, requireRole('admin', 'teacher'), async (req, res) => {
  const courseId = Number(req.params.courseId);
  const { categories } = req.body || {};

  if (!Array.isArray(categories) || categories.length === 0) {
    return res.status(400).json({ error: 'Provide at least one grading category.' });
  }

  const totalWeight = categories.reduce((sum, c) => sum + (parseFloat(c.weight) || 0), 0);
  if (Math.abs(totalWeight - 100) > 0.01) {
    return res.status(400).json({ error: `Category weights must total exactly 100% (currently ${totalWeight.toFixed(2)}%).` });
  }

  const conn = await pool.getConnection();
  try {
    const allowed = await verifyTeacherCourseAccess(req.user.id, req.user.role, courseId);
    if (!allowed) {
      return res.status(403).json({ error: 'You are not authorized to configure grading weights for this course.' });
    }

    await conn.beginTransaction();

    const keptIds = [];
    for (let i = 0; i < categories.length; i++) {
      const cat = categories[i];
      const name = String(cat.name || '').trim();
      const weight = parseFloat(cat.weight);
      const ctype = ['assignment', 'quiz', 'activity', 'examination', 'custom'].includes(cat.category_type)
        ? cat.category_type
        : 'custom';

      if (!name || Number.isNaN(weight) || weight < 0 || weight > 100) {
        await conn.rollback();
        return res.status(400).json({ error: 'Each category must have a valid name and weight between 0% and 100%.' });
      }

      if (cat.id) {
        await conn.query(
          `UPDATE grade_categories SET name = ?, category_type = ?, weight = ?, position = ? WHERE id = ? AND course_id = ?`,
          [name, ctype, weight, i + 1, Number(cat.id), courseId]
        );
        keptIds.push(Number(cat.id));
      } else {
        const [ins] = await conn.query(
          `INSERT INTO grade_categories (course_id, name, category_type, weight, position, created_by)
           VALUES (?, ?, ?, ?, ?, ?)
           ON DUPLICATE KEY UPDATE category_type = VALUES(category_type), weight = VALUES(weight), position = VALUES(position)`,
          [courseId, name, ctype, weight, i + 1, req.user.id]
        );
        if (ins.insertId) keptIds.push(ins.insertId);
      }
    }

    // Remove deleted custom categories if they have no grade items
    if (keptIds.length > 0) {
      await conn.query(
        `DELETE FROM grade_categories WHERE course_id = ? AND id NOT IN (${keptIds.map(() => '?').join(',')})`,
        [courseId, ...keptIds]
      );
    }

    await conn.query(
      `INSERT INTO audit_logs (actor_user_id, action, entity_type, entity_id, summary)
       VALUES (?, 'UPDATE_GRADING_WEIGHTS', 'courses', ?, ?)`,
      [req.user.id, courseId, `Updated grading categories for course #${courseId}: ${categories.map((c) => `${c.name} ${c.weight}%`).join(', ')}`]
    );

    await conn.commit();
    const [updatedCats] = await pool.query(`SELECT * FROM grade_categories WHERE course_id = ? ORDER BY position ASC`, [courseId]);
    res.json({ success: true, categories: updatedCats, message: 'Grading system weights updated!' });
  } catch (err) {
    await conn.rollback();
    res.status(500).json({ error: err.message });
  } finally {
    conn.release();
  }
});

// Teacher / Admin: create an Activity, Examination, or custom gradebook item
router.post('/items/:courseId', authenticateToken, requireRole('admin', 'teacher'), async (req, res) => {
  const courseId = Number(req.params.courseId);
  const { category_id, title, item_type, max_score, due_at } = req.body || {};

  if (!category_id || !title || !String(title).trim()) {
    return res.status(400).json({ error: 'Category and item title are required.' });
  }

  try {
    const allowed = await verifyTeacherCourseAccess(req.user.id, req.user.role, courseId);
    if (!allowed) return res.status(403).json({ error: 'Unauthorized to add grade items to this course.' });

    const [catRows] = await pool.query(`SELECT id, category_type FROM grade_categories WHERE id = ? AND course_id = ? LIMIT 1`, [category_id, courseId]);
    if (catRows.length === 0) return res.status(404).json({ error: 'Grade category not found in this course.' });

    const resolvedType = ['assignment', 'quiz', 'activity', 'examination', 'custom'].includes(item_type)
      ? item_type
      : catRows[0].category_type;

    const [resInsert] = await pool.query(
      `INSERT INTO grade_items (course_id, category_id, title, item_type, max_score, due_at, created_by)
       VALUES (?, ?, ?, ?, ?, ?, ?)`,
      [courseId, Number(category_id), String(title).trim(), resolvedType, parseFloat(max_score) || 100, due_at || null, req.user.id]
    );

    res.status(201).json({
      success: true,
      id: resInsert.insertId,
      message: 'Gradebook item created successfully.'
    });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// Delete custom grade item
router.delete('/items/:itemId', authenticateToken, requireRole('admin', 'teacher'), async (req, res) => {
  try {
    const [rows] = await pool.query(`SELECT id, course_id FROM grade_items WHERE id = ? LIMIT 1`, [req.params.itemId]);
    if (rows.length === 0) return res.status(404).json({ error: 'Grade item not found.' });

    const allowed = await verifyTeacherCourseAccess(req.user.id, req.user.role, rows[0].course_id);
    if (!allowed) return res.status(403).json({ error: 'Unauthorized to delete this grade item.' });

    await pool.query(`DELETE FROM grade_items WHERE id = ?`, [req.params.itemId]);
    res.json({ success: true, message: 'Grade item deleted.' });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// Teacher / Admin: manually enter or modify ANY student grade (assignment, quiz, activity, examination) + audit log!
router.put('/scores/:courseId', authenticateToken, requireRole('admin', 'teacher'), async (req, res) => {
  const courseId = Number(req.params.courseId);
  const { student_id, source_type, source_id, score, max_score, remarks } = req.body || {};

  if (!student_id || !['assignment', 'quiz', 'grade_item'].includes(source_type) || !source_id) {
    return res.status(400).json({ error: 'student_id, valid source_type, and source_id are required.' });
  }

  const numericScore = parseFloat(score);
  const numericMax = parseFloat(max_score) || 100;
  if (Number.isNaN(numericScore) || numericScore < 0 || numericScore > numericMax) {
    return res.status(400).json({ error: `Score must be a number between 0 and ${numericMax}.` });
  }

  const conn = await pool.getConnection();
  try {
    const allowed = await verifyTeacherCourseAccess(req.user.id, req.user.role, courseId);
    if (!allowed) {
      return res.status(403).json({ error: 'You are not authorized to modify grades in this course.' });
    }

    // Resolve item title and previous score for audit history
    let itemTitle = '';
    if (source_type === 'assignment') {
      const [r] = await conn.query(`SELECT title, max_score FROM assignments WHERE id = ? AND course_id = ?`, [source_id, courseId]);
      if (r.length === 0) return res.status(404).json({ error: 'Assignment not found in this course.' });
      itemTitle = r[0].title;
    } else if (source_type === 'quiz') {
      const [r] = await conn.query(`SELECT title FROM quizzes WHERE id = ? AND course_id = ?`, [source_id, courseId]);
      if (r.length === 0) return res.status(404).json({ error: 'Quiz not found in this course.' });
      itemTitle = r[0].title;
    } else {
      const [r] = await conn.query(`SELECT title, max_score FROM grade_items WHERE id = ? AND course_id = ?`, [source_id, courseId]);
      if (r.length === 0) return res.status(404).json({ error: 'Grade item not found in this course.' });
      itemTitle = r[0].title;
    }

    const [prevRows] = await conn.query(
      `SELECT score, remarks FROM student_grades WHERE course_id = ? AND student_id = ? AND source_type = ? AND source_id = ? LIMIT 1`,
      [courseId, student_id, source_type, source_id]
    );
    let previousScore = prevRows[0]?.score ?? null;
    let previousRemarks = prevRows[0]?.remarks ?? null;

    await conn.beginTransaction();

    await conn.query(
      `INSERT INTO student_grades (course_id, student_id, grade_item_id, source_type, source_id, score, max_score, remarks, updated_by)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON DUPLICATE KEY UPDATE
         score = VALUES(score),
         max_score = VALUES(max_score),
         remarks = VALUES(remarks),
         updated_by = VALUES(updated_by),
         updated_at = NOW()`,
      [
        courseId,
        Number(student_id),
        source_type === 'grade_item' ? Number(source_id) : null,
        source_type,
        Number(source_id),
        numericScore,
        numericMax,
        remarks || null,
        req.user.id
      ]
    );

    // Keep assignment_grades synced if this student has a submission for that assignment
    if (source_type === 'assignment') {
      const [subs] = await conn.query(
        `SELECT s.id, g.score as native_score, g.student_feedback as native_feedback
         FROM submissions s LEFT JOIN assignment_grades g ON s.id = g.submission_id
         WHERE s.assignment_id = ? AND s.student_id = ? LIMIT 1`,
        [source_id, student_id]
      );
      if (subs.length > 0) {
        if (previousScore === null && subs[0].native_score !== null) {
          previousScore = subs[0].native_score;
          previousRemarks = subs[0].native_feedback;
        }
        await conn.query(
          `INSERT INTO assignment_grades (submission_id, graded_by, score, max_score, student_feedback, graded_at)
           VALUES (?, ?, ?, ?, ?, NOW())
           ON DUPLICATE KEY UPDATE score = VALUES(score), max_score = VALUES(max_score), student_feedback = VALUES(student_feedback), graded_by = VALUES(graded_by), graded_at = NOW()`,
          [subs[0].id, req.user.id, numericScore, numericMax, remarks || null]
        );
        await conn.query(`UPDATE submissions SET status = 'graded' WHERE id = ?`, [subs[0].id]);
      }
    }

    // Record immutable grade change log
    await conn.query(
      `INSERT INTO grade_change_logs (
        course_id, student_id, source_type, source_id, item_title,
        previous_score, new_score, max_score, previous_remarks, new_remarks, modified_by
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        courseId,
        Number(student_id),
        source_type,
        Number(source_id),
        itemTitle,
        previousScore,
        numericScore,
        numericMax,
        previousRemarks,
        remarks || null,
        req.user.id
      ]
    );

    await conn.query(
      `INSERT INTO audit_logs (actor_user_id, action, entity_type, entity_id, summary)
       VALUES (?, 'MODIFY_STUDENT_GRADE', 'student_grades', ?, ?)`,
      [
        req.user.id,
        Number(student_id),
        `Updated ${source_type} "${itemTitle}" score for student #${student_id}: ${previousScore ?? 'ungraded'} -> ${numericScore}/${numericMax}`
      ]
    );

    await conn.commit();
    res.json({ success: true, message: 'Student grade saved and logged.' });
  } catch (err) {
    await conn.rollback();
    res.status(500).json({ error: err.message });
  } finally {
    conn.release();
  }
});

// Teacher / Admin: fetch grade modification audit history
router.get('/history/:courseId', authenticateToken, requireRole('admin', 'teacher'), async (req, res) => {
  const courseId = Number(req.params.courseId);
  const { studentId } = req.query;

  try {
    const allowed = await verifyTeacherCourseAccess(req.user.id, req.user.role, courseId);
    if (!allowed) return res.status(403).json({ error: 'Unauthorized to view grade history for this course.' });

    let query = `
      SELECT gcl.*,
             CONCAT(stu.first_name, ' ', stu.last_name) as student_name,
             stu.email as student_email,
             CONCAT(modu.first_name, ' ', modu.last_name) as modified_by_name
      FROM grade_change_logs gcl
      JOIN users stu ON gcl.student_id = stu.id
      JOIN users modu ON gcl.modified_by = modu.id
      WHERE gcl.course_id = ?
    `;
    const params = [courseId];
    if (studentId) {
      query += ` AND gcl.student_id = ?`;
      params.push(Number(studentId));
    }
    query += ` ORDER BY gcl.created_at DESC LIMIT 100`;

    const [logs] = await pool.query(query, params);
    res.json(logs);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

export default router;
