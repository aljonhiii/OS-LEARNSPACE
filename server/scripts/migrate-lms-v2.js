import crypto from 'crypto';
import { pool } from '../db.js';

function generateClassCode(prefix = '') {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  const bytes = crypto.randomBytes(7);
  let code = '';
  for (let i = 0; i < 7; i++) {
    code += chars[bytes[i] % chars.length];
  }
  return prefix ? `${prefix.replace(/[^A-Z0-9]/gi, '').toUpperCase().slice(0, 3)}-${code.slice(0, 5)}` : code;
}

async function addColumnIfMissing(conn, table, column, definition) {
  const [rows] = await conn.query(
    `SELECT COUNT(*) as cnt FROM information_schema.COLUMNS
     WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = ? AND COLUMN_NAME = ?`,
    [table, column]
  );
  if (rows[0].cnt === 0) {
    await conn.query(`ALTER TABLE \`${table}\` ADD COLUMN \`${column}\` ${definition}`);
  }
}

export async function runLmsV2Migration({ closePool = false } = {}) {
  console.log('Running LearnSpace LMS v2 schema migration...');
  const conn = await pool.getConnection();

  try {
    // 1. Extend courses
    await addColumnIfMissing(conn, 'courses', 'subject', 'VARCHAR(150) DEFAULT NULL AFTER `title`');
    await addColumnIfMissing(conn, 'courses', 'section_name', 'VARCHAR(100) DEFAULT NULL AFTER `subject`');
    await addColumnIfMissing(conn, 'courses', 'cover_image_path', 'VARCHAR(500) DEFAULT NULL AFTER `cover_image`');

    // 2. Extend modules
    await addColumnIfMissing(conn, 'modules', 'document_title', 'VARCHAR(255) DEFAULT NULL');
    await addColumnIfMissing(conn, 'modules', 'document_path', 'VARCHAR(500) DEFAULT NULL');
    await addColumnIfMissing(conn, 'modules', 'document_original_name', 'VARCHAR(255) DEFAULT NULL');
    await addColumnIfMissing(conn, 'modules', 'document_size', 'INT DEFAULT NULL');
    await addColumnIfMissing(conn, 'modules', 'updated_at', 'TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP');

    // 3. Extend lessons
    await addColumnIfMissing(conn, 'lessons', 'learning_objectives', 'LONGTEXT DEFAULT NULL');
    await addColumnIfMissing(conn, 'lessons', 'presentation_slides', 'LONGTEXT DEFAULT NULL');
    await addColumnIfMissing(conn, 'lessons', 'presentation_material_id', 'INT DEFAULT NULL');
    await addColumnIfMissing(conn, 'lessons', 'ai_generated', 'BOOLEAN DEFAULT FALSE');
    await addColumnIfMissing(conn, 'lessons', 'ai_model', 'VARCHAR(100) DEFAULT NULL');
    await addColumnIfMissing(conn, 'lessons', 'source_document_name', 'VARCHAR(255) DEFAULT NULL');
    await addColumnIfMissing(conn, 'lessons', 'updated_at', 'TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP');

    // 4. Extend learning_materials
    await addColumnIfMissing(conn, 'learning_materials', 'module_id', 'INT DEFAULT NULL AFTER `course_id`');
    await addColumnIfMissing(conn, 'learning_materials', 'original_filename', 'VARCHAR(255) DEFAULT NULL');
    await addColumnIfMissing(conn, 'learning_materials', 'mime_type', 'VARCHAR(150) DEFAULT NULL');
    await addColumnIfMissing(conn, 'learning_materials', 'is_visible', 'BOOLEAN DEFAULT TRUE');
    await addColumnIfMissing(conn, 'learning_materials', 'allow_download', 'BOOLEAN DEFAULT TRUE');
    await addColumnIfMissing(conn, 'learning_materials', 'updated_at', 'TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP');

    // 5. Extend assignments & submissions
    await addColumnIfMissing(conn, 'assignments', 'reference_url', 'TEXT DEFAULT NULL');
    await addColumnIfMissing(conn, 'assignments', 'attachment_path', 'VARCHAR(500) DEFAULT NULL');
    await addColumnIfMissing(conn, 'assignments', 'attachment_name', 'VARCHAR(255) DEFAULT NULL');
    await addColumnIfMissing(conn, 'assignments', 'attachment_mime', 'VARCHAR(150) DEFAULT NULL');
    await addColumnIfMissing(conn, 'assignments', 'submission_requirements', 'TEXT DEFAULT NULL');
    await addColumnIfMissing(conn, 'assignments', 'grade_category_id', 'INT DEFAULT NULL');

    await addColumnIfMissing(conn, 'submissions', 'attachment_path', 'VARCHAR(500) DEFAULT NULL');
    await addColumnIfMissing(conn, 'submissions', 'attachment_mime', 'VARCHAR(150) DEFAULT NULL');

    // 6. Extend quizzes, questions, quiz_attempts
    await addColumnIfMissing(conn, 'quizzes', 'monitoring_enabled', 'BOOLEAN DEFAULT TRUE');
    await addColumnIfMissing(conn, 'quizzes', 'max_violations', 'INT DEFAULT 3');
    await addColumnIfMissing(conn, 'quizzes', 'violation_action', "ENUM('warn', 'auto_submit', 'lock') DEFAULT 'auto_submit'");
    await addColumnIfMissing(conn, 'quizzes', 'grade_category_id', 'INT DEFAULT NULL');
    await addColumnIfMissing(conn, 'quizzes', 'ai_generated', 'BOOLEAN DEFAULT FALSE');
    await addColumnIfMissing(conn, 'quizzes', 'ai_model', 'VARCHAR(100) DEFAULT NULL');

    await conn.query(`
      ALTER TABLE questions
      MODIFY COLUMN question_type ENUM('multiple_choice', 'true_false', 'identification', 'short_answer') DEFAULT 'multiple_choice'
    `);
    await addColumnIfMissing(conn, 'questions', 'correct_answer', 'TEXT DEFAULT NULL');

    await conn.query(`
      ALTER TABLE quiz_attempts
      MODIFY COLUMN status ENUM('in_progress', 'submitted', 'auto_submitted', 'locked') DEFAULT 'submitted'
    `);
    await addColumnIfMissing(conn, 'quiz_attempts', 'violation_count', 'INT DEFAULT 0');
    await addColumnIfMissing(conn, 'quiz_attempts', 'locked_reason', 'VARCHAR(255) DEFAULT NULL');
    await addColumnIfMissing(conn, 'quiz_attempts', 'session_token', 'VARCHAR(100) DEFAULT NULL');
    await addColumnIfMissing(conn, 'quiz_attempts', 'last_heartbeat_at', 'TIMESTAMP NULL DEFAULT NULL');

    // 7. Create course_sections
    await conn.query(`
      CREATE TABLE IF NOT EXISTS course_sections (
        id INT AUTO_INCREMENT PRIMARY KEY,
        course_id INT NOT NULL,
        name VARCHAR(100) NOT NULL,
        schedule VARCHAR(150) DEFAULT NULL,
        room VARCHAR(100) DEFAULT NULL,
        created_by INT DEFAULT NULL,
        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
        UNIQUE KEY uq_course_section_name (course_id, name),
        FOREIGN KEY (course_id) REFERENCES courses(id) ON DELETE CASCADE,
        FOREIGN KEY (created_by) REFERENCES users(id) ON DELETE SET NULL
      ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
    `);

    // 8. Create class_codes
    await conn.query(`
      CREATE TABLE IF NOT EXISTS class_codes (
        id INT AUTO_INCREMENT PRIMARY KEY,
        course_id INT NOT NULL,
        section_id INT DEFAULT NULL,
        teacher_id INT NOT NULL,
        code VARCHAR(20) NOT NULL UNIQUE,
        is_active BOOLEAN DEFAULT TRUE,
        expires_at DATETIME DEFAULT NULL,
        usage_count INT DEFAULT 0,
        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
        updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
        INDEX idx_class_codes_course (course_id),
        FOREIGN KEY (course_id) REFERENCES courses(id) ON DELETE CASCADE,
        FOREIGN KEY (section_id) REFERENCES course_sections(id) ON DELETE SET NULL,
        FOREIGN KEY (teacher_id) REFERENCES users(id) ON DELETE CASCADE
      ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
    `);

    // 9. Extend enrollments with section_id & joined_via_code
    await addColumnIfMissing(conn, 'enrollments', 'section_id', 'INT DEFAULT NULL');
    await addColumnIfMissing(conn, 'enrollments', 'joined_via_code', 'VARCHAR(32) DEFAULT NULL');

    // 10. Create quiz_violation_events
    await conn.query(`
      CREATE TABLE IF NOT EXISTS quiz_violation_events (
        id INT AUTO_INCREMENT PRIMARY KEY,
        attempt_id INT NOT NULL,
        quiz_id INT NOT NULL,
        student_id INT NOT NULL,
        event_type ENUM('tab_switch', 'window_blur', 'window_focus', 'page_refresh', 'network_offline', 'network_online', 'auto_submit', 'attempt_locked') NOT NULL,
        is_violation BOOLEAN DEFAULT TRUE,
        duration_ms INT DEFAULT NULL,
        details VARCHAR(255) DEFAULT NULL,
        occurred_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
        INDEX idx_qve_attempt (attempt_id),
        INDEX idx_qve_quiz_student (quiz_id, student_id),
        FOREIGN KEY (attempt_id) REFERENCES quiz_attempts(id) ON DELETE CASCADE,
        FOREIGN KEY (quiz_id) REFERENCES quizzes(id) ON DELETE CASCADE,
        FOREIGN KEY (student_id) REFERENCES users(id) ON DELETE CASCADE
      ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
    `);

    // 11. Create grade_categories
    await conn.query(`
      CREATE TABLE IF NOT EXISTS grade_categories (
        id INT AUTO_INCREMENT PRIMARY KEY,
        course_id INT NOT NULL,
        name VARCHAR(100) NOT NULL,
        category_type ENUM('assignment', 'quiz', 'activity', 'examination', 'custom') DEFAULT 'custom',
        weight DECIMAL(5,2) NOT NULL DEFAULT 25.00,
        position INT DEFAULT 1,
        created_by INT DEFAULT NULL,
        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
        updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
        UNIQUE KEY uq_course_category_name (course_id, name),
        FOREIGN KEY (course_id) REFERENCES courses(id) ON DELETE CASCADE,
        FOREIGN KEY (created_by) REFERENCES users(id) ON DELETE SET NULL
      ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
    `);

    // 12. Create grade_items
    await conn.query(`
      CREATE TABLE IF NOT EXISTS grade_items (
        id INT AUTO_INCREMENT PRIMARY KEY,
        course_id INT NOT NULL,
        category_id INT NOT NULL,
        title VARCHAR(255) NOT NULL,
        item_type ENUM('assignment', 'quiz', 'activity', 'examination', 'custom') DEFAULT 'activity',
        linked_assignment_id INT DEFAULT NULL,
        linked_quiz_id INT DEFAULT NULL,
        max_score DECIMAL(6,2) NOT NULL DEFAULT 100.00,
        due_at DATETIME DEFAULT NULL,
        created_by INT DEFAULT NULL,
        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
        FOREIGN KEY (course_id) REFERENCES courses(id) ON DELETE CASCADE,
        FOREIGN KEY (category_id) REFERENCES grade_categories(id) ON DELETE CASCADE,
        FOREIGN KEY (linked_assignment_id) REFERENCES assignments(id) ON DELETE CASCADE,
        FOREIGN KEY (linked_quiz_id) REFERENCES quizzes(id) ON DELETE CASCADE,
        FOREIGN KEY (created_by) REFERENCES users(id) ON DELETE SET NULL
      ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
    `);

    // 13. Create student_grades
    await conn.query(`
      CREATE TABLE IF NOT EXISTS student_grades (
        id INT AUTO_INCREMENT PRIMARY KEY,
        course_id INT NOT NULL,
        student_id INT NOT NULL,
        grade_item_id INT DEFAULT NULL,
        source_type ENUM('assignment', 'quiz', 'grade_item') NOT NULL,
        source_id INT NOT NULL,
        score DECIMAL(6,2) NOT NULL,
        max_score DECIMAL(6,2) NOT NULL DEFAULT 100.00,
        remarks TEXT DEFAULT NULL,
        updated_by INT DEFAULT NULL,
        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
        updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
        UNIQUE KEY uq_student_grade_source (course_id, student_id, source_type, source_id),
        FOREIGN KEY (course_id) REFERENCES courses(id) ON DELETE CASCADE,
        FOREIGN KEY (student_id) REFERENCES users(id) ON DELETE CASCADE,
        FOREIGN KEY (grade_item_id) REFERENCES grade_items(id) ON DELETE CASCADE,
        FOREIGN KEY (updated_by) REFERENCES users(id) ON DELETE SET NULL
      ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
    `);

    // 14. Create grade_change_logs
    await conn.query(`
      CREATE TABLE IF NOT EXISTS grade_change_logs (
        id INT AUTO_INCREMENT PRIMARY KEY,
        course_id INT NOT NULL,
        student_id INT NOT NULL,
        source_type ENUM('assignment', 'quiz', 'grade_item') NOT NULL,
        source_id INT NOT NULL,
        item_title VARCHAR(255) DEFAULT NULL,
        previous_score DECIMAL(6,2) DEFAULT NULL,
        new_score DECIMAL(6,2) NOT NULL,
        max_score DECIMAL(6,2) NOT NULL DEFAULT 100.00,
        previous_remarks TEXT DEFAULT NULL,
        new_remarks TEXT DEFAULT NULL,
        modified_by INT NOT NULL,
        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
        INDEX idx_gcl_course_student (course_id, student_id),
        FOREIGN KEY (course_id) REFERENCES courses(id) ON DELETE CASCADE,
        FOREIGN KEY (student_id) REFERENCES users(id) ON DELETE CASCADE,
        FOREIGN KEY (modified_by) REFERENCES users(id) ON DELETE CASCADE
      ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
    `);

    // 15. Backfill existing courses with subject, default section, active class code, and default grade categories
    const [existingCourses] = await conn.query(`SELECT id, course_code, title, subject, section_name, created_by FROM courses`);
    for (const c of existingCourses) {
      const defaultSubject = c.subject || (c.course_code?.startsWith('UXD') ? 'UI/UX Design' : c.course_code?.startsWith('WEB') ? 'Web Engineering' : 'Computer Science');
      const defaultSection = c.section_name || 'Section A';

      await conn.query(
        `UPDATE courses SET subject = COALESCE(subject, ?), section_name = COALESCE(section_name, ?) WHERE id = ?`,
        [defaultSubject, defaultSection, c.id]
      );

      // Ensure default section exists
      const [secRows] = await conn.query(
        `SELECT id FROM course_sections WHERE course_id = ? ORDER BY id ASC LIMIT 1`,
        [c.id]
      );
      let sectionId = secRows[0]?.id;
      if (!sectionId) {
        const [secRes] = await conn.query(
          `INSERT IGNORE INTO course_sections (course_id, name, created_by) VALUES (?, ?, ?)`,
          [c.id, defaultSection, c.created_by || 2]
        );
        sectionId = secRes.insertId;
        if (!sectionId) {
          const [refetch] = await conn.query(`SELECT id FROM course_sections WHERE course_id = ? LIMIT 1`, [c.id]);
          sectionId = refetch[0]?.id;
        }
      }

      // Ensure at least one class code exists for this course
      const [codeRows] = await conn.query(`SELECT id FROM class_codes WHERE course_id = ? LIMIT 1`, [c.id]);
      if (codeRows.length === 0) {
        const [teacherRow] = await conn.query(
          `SELECT teacher_id FROM course_teachers WHERE course_id = ? LIMIT 1`,
          [c.id]
        );
        const teacherId = teacherRow[0]?.teacher_id || c.created_by || 2;
        const code = generateClassCode(c.course_code || 'CLS');
        await conn.query(
          `INSERT IGNORE INTO class_codes (course_id, section_id, teacher_id, code, is_active) VALUES (?, ?, ?, ?, TRUE)`,
          [c.id, sectionId || null, teacherId, code]
        );
      }

      // Backfill default grading categories (Assignments 20%, Quizzes 30%, Activities 20%, Examinations 30%)
      const [catCount] = await conn.query(`SELECT COUNT(*) as cnt FROM grade_categories WHERE course_id = ?`, [c.id]);
      if (catCount[0].cnt === 0) {
        const defaults = [
          ['Assignments', 'assignment', 20.00, 1],
          ['Quizzes', 'quiz', 30.00, 2],
          ['Activities', 'activity', 20.00, 3],
          ['Examinations', 'examination', 30.00, 4],
        ];
        for (const [name, ctype, weight, pos] of defaults) {
          await conn.query(
            `INSERT IGNORE INTO grade_categories (course_id, name, category_type, weight, position, created_by)
             VALUES (?, ?, ?, ?, ?, ?)`,
            [c.id, name, ctype, weight, pos, c.created_by || 2]
          );
        }
      }

      // Link uncategorized assignments & quizzes to their matching categories
      const [courseCats] = await conn.query(`SELECT id, category_type FROM grade_categories WHERE course_id = ?`, [c.id]);
      const assignCat = courseCats.find(x => x.category_type === 'assignment');
      const quizCat = courseCats.find(x => x.category_type === 'quiz');
      const actCat = courseCats.find(x => x.category_type === 'activity');
      const examCat = courseCats.find(x => x.category_type === 'examination');

      if (assignCat) {
        await conn.query(`UPDATE assignments SET grade_category_id = ? WHERE course_id = ? AND grade_category_id IS NULL`, [assignCat.id, c.id]);
      }
      if (quizCat) {
        await conn.query(`UPDATE quizzes SET grade_category_id = ? WHERE course_id = ? AND grade_category_id IS NULL`, [quizCat.id, c.id]);
      }

      // Seed one sample Activity and one Midterm Examination grade item per course if none exist yet
      const [itemCount] = await conn.query(`SELECT COUNT(*) as cnt FROM grade_items WHERE course_id = ?`, [c.id]);
      if (itemCount[0].cnt === 0 && actCat && examCat) {
        await conn.query(
          `INSERT INTO grade_items (course_id, category_id, title, item_type, max_score, created_by) VALUES (?, ?, ?, 'activity', 100, ?), (?, ?, ?, 'examination', 100, ?)`,
          [c.id, actCat.id, 'Hands-on Lab Activity 1', c.created_by || 2, c.id, examCat.id, 'Midterm Examination', c.created_by || 2]
        );
      }

      // Backfill enrollments with default section_id if NULL
      if (sectionId) {
        await conn.query(`UPDATE enrollments SET section_id = ? WHERE course_id = ? AND section_id IS NULL`, [sectionId, c.id]);
      }
    }

    // Backfill module_id on learning_materials that have lesson_id
    await conn.query(`
      UPDATE learning_materials lm
      JOIN lessons l ON lm.lesson_id = l.id
      SET lm.module_id = l.module_id
      WHERE lm.module_id IS NULL AND lm.lesson_id IS NOT NULL
    `);

    console.log('✅ LearnSpace LMS v2 schema migration completed successfully!');
  } finally {
    conn.release();
    if (closePool) {
      await pool.end();
    }
  }
}

if (import.meta.url === `file://${process.argv[1]}`) {
  runLmsV2Migration({ closePool: true }).catch(err => {
    console.error('❌ Migration failed:', err);
    process.exit(1);
  });
}
