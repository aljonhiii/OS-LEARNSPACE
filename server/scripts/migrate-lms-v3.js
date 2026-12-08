import crypto from 'crypto';
import dotenv from 'dotenv';
import { pool } from '../db.js';

dotenv.config();

async function addColumnIfMissing(conn, table, column, definition) {
  const [rows] = await conn.query(
    `SELECT COLUMN_NAME FROM INFORMATION_SCHEMA.COLUMNS
     WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = ? AND COLUMN_NAME = ?`,
    [table, column]
  );
  if (rows.length === 0) {
    await conn.query(`ALTER TABLE \`${table}\` ADD COLUMN \`${column}\` ${definition}`);
  }
}

export function generateCertificateCode() {
  const rnd = crypto.randomBytes(4).toString('hex').toUpperCase();
  const yr = new Date().getFullYear();
  return `LS-${yr}-${rnd}`;
}

export async function runLmsV3Migration(externalConn = null) {
  const conn = externalConn || (await pool.getConnection());
  const ownConn = !externalConn;

  try {
    console.log('Running LMS v3 schema migration (Achievements, Certificates, Real-time Messaging)...');

    // 1. Upgrade achievement_definitions with real progress rules & certificate metadata
    await addColumnIfMissing(conn, 'achievement_definitions', 'category', "VARCHAR(50) DEFAULT 'milestone'");
    await addColumnIfMissing(conn, 'achievement_definitions', 'target_metric', 'VARCHAR(60) NULL');
    await addColumnIfMissing(conn, 'achievement_definitions', 'target_value', 'INT DEFAULT 1');
    await addColumnIfMissing(conn, 'achievement_definitions', 'certificate_title', 'VARCHAR(180) NULL');
    await addColumnIfMissing(conn, 'achievement_definitions', 'badge_color', "VARCHAR(40) DEFAULT 'blue'");

    // 2. Upgrade student_achievements with unique certificate codes, context & popup ack flag
    await addColumnIfMissing(conn, 'student_achievements', 'certificate_code', 'VARCHAR(64) NULL');
    await addColumnIfMissing(conn, 'student_achievements', 'course_id', 'INT NULL');
    await addColumnIfMissing(conn, 'student_achievements', 'context_label', 'VARCHAR(200) NULL');
    await addColumnIfMissing(conn, 'student_achievements', 'seen_popup', 'TINYINT(1) DEFAULT 0');

    // Ensure unique index on student_achievements (student_id, achievement_id) so duplicate awards never happen
    const [saIdx] = await conn.query(
      `SELECT INDEX_NAME FROM INFORMATION_SCHEMA.STATISTICS
       WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'student_achievements' AND INDEX_NAME = 'uq_student_achievement'`
    );
    if (saIdx.length === 0) {
      await conn.query(
        `ALTER TABLE student_achievements ADD UNIQUE KEY uq_student_achievement (student_id, achievement_id)`
      );
    }

    // Seed / update canonical progress-driven achievements
    const canonicalAchievements = [
      {
        code: 'FIRST_ENROLLMENT',
        name: 'First Steps',
        description: 'Enrolled in your first LearnSpace course and began your learning journey.',
        icon: 'GraduationCap',
        points: 50,
        category: 'onboarding',
        target_metric: 'courses_enrolled',
        target_value: 1,
        certificate_title: 'Certificate of Course Enrollment',
        badge_color: 'blue'
      },
      {
        code: 'FIRST_LESSON',
        name: 'Knowledge Seeker',
        description: 'Completed your first interactive lesson in LearnSpace.',
        icon: 'BookOpen',
        points: 75,
        category: 'lessons',
        target_metric: 'lessons_completed',
        target_value: 1,
        certificate_title: 'Certificate of First Lesson Mastery',
        badge_color: 'teal'
      },
      {
        code: 'LESSON_STREAK_5',
        name: 'Dedicated Scholar',
        description: 'Completed 5 lessons across your enrolled courses.',
        icon: 'Flame',
        points: 150,
        category: 'lessons',
        target_metric: 'lessons_completed',
        target_value: 5,
        certificate_title: 'Certificate of Consistent Study',
        badge_color: 'amber'
      },
      {
        code: 'HALFWAY_HERO',
        name: 'Halfway Milestone',
        description: 'Reached at least 50% lesson completion in a course.',
        icon: 'TrendingUp',
        points: 150,
        category: 'progress',
        target_metric: 'max_course_progress',
        target_value: 50,
        certificate_title: 'Certificate of Mid-Course Achievement',
        badge_color: 'indigo'
      },
      {
        code: 'COURSE_FINISHER',
        name: 'Course Completer',
        description: 'Completed 100% of published lessons in an enrolled course.',
        icon: 'Trophy',
        points: 300,
        category: 'progress',
        target_metric: 'courses_completed',
        target_value: 1,
        certificate_title: 'Certificate of Course Completion',
        badge_color: 'emerald'
      },
      {
        code: 'FIRST_SUBMISSION',
        name: 'Active Contributor',
        description: 'Submitted your first course assignment deliverable.',
        icon: 'Upload',
        points: 75,
        category: 'assignments',
        target_metric: 'assignments_submitted',
        target_value: 1,
        certificate_title: 'Certificate of Project Delivery',
        badge_color: 'sky'
      },
      {
        code: 'VERIFIED_DELIVERABLE',
        name: 'Verified Deliverable',
        description: 'Achieved a graded assignment submission with 90% or higher score.',
        icon: 'FileText',
        points: 150,
        category: 'assignments',
        target_metric: 'high_grade_submissions',
        target_value: 1,
        certificate_title: 'Certificate of Honors Distinction',
        badge_color: 'emerald'
      },
      {
        code: 'QUIZ_PASSER',
        name: 'Quiz Challenger',
        description: 'Successfully passed a timed course assessment quiz.',
        icon: 'CheckCircle',
        points: 100,
        category: 'quizzes',
        target_metric: 'quizzes_passed',
        target_value: 1,
        certificate_title: 'Certificate of Assessment Proficiency',
        badge_color: 'violet'
      },
      {
        code: 'QUIZ_ACE',
        name: 'Perfect Quiz Ace',
        description: 'Achieved a flawless 100% score on a course quiz.',
        icon: 'Sparkles',
        points: 250,
        category: 'quizzes',
        target_metric: 'perfect_quizzes',
        target_value: 1,
        certificate_title: 'Certificate of Academic Excellence',
        badge_color: 'amber'
      },
      {
        code: 'TOKEN_MASTER',
        name: 'Multi-Track Learner',
        description: 'Enrolled in 2 or more active courses to broaden your expertise.',
        icon: 'Award',
        points: 100,
        category: 'onboarding',
        target_metric: 'courses_enrolled',
        target_value: 2,
        certificate_title: 'Certificate of Multi-Disciplinary Study',
        badge_color: 'blue'
      }
    ];

    for (const ach of canonicalAchievements) {
      await conn.query(
        `INSERT INTO achievement_definitions
           (code, name, description, icon, points, is_active, category, target_metric, target_value, certificate_title, badge_color)
         VALUES (?, ?, ?, ?, ?, 1, ?, ?, ?, ?, ?)
         ON DUPLICATE KEY UPDATE
           category = VALUES(category),
           target_metric = VALUES(target_metric),
           target_value = VALUES(target_value),
           certificate_title = COALESCE(certificate_title, VALUES(certificate_title)),
           badge_color = VALUES(badge_color),
           is_active = 1`,
        [
          ach.code,
          ach.name,
          ach.description,
          ach.icon,
          ach.points,
          ach.category,
          ach.target_metric,
          ach.target_value,
          ach.certificate_title,
          ach.badge_color
        ]
      );
    }

    // Backfill unique certificate codes on existing earned achievements and mark historical rows seen
    const [existingEarned] = await conn.query(
      `SELECT id FROM student_achievements WHERE certificate_code IS NULL`
    );
    for (const row of existingEarned) {
      await conn.query(
        `UPDATE student_achievements SET certificate_code = ?, seen_popup = 1 WHERE id = ?`,
        [generateCertificateCode(), row.id]
      );
    }

    // 3. Direct Conversations & Real-time Messages (Facebook Messenger-style Student <-> Instructor chat)
    await conn.query(`
      CREATE TABLE IF NOT EXISTS conversations (
        id INT AUTO_INCREMENT PRIMARY KEY,
        student_id INT NOT NULL,
        teacher_id INT NOT NULL,
        course_id INT NULL,
        last_message_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
        UNIQUE KEY uq_conversation_pair (student_id, teacher_id),
        INDEX idx_conv_student (student_id, last_message_at),
        INDEX idx_conv_teacher (teacher_id, last_message_at),
        FOREIGN KEY (student_id) REFERENCES users(id) ON DELETE CASCADE,
        FOREIGN KEY (teacher_id) REFERENCES users(id) ON DELETE CASCADE,
        FOREIGN KEY (course_id) REFERENCES courses(id) ON DELETE SET NULL
      ) ENGINE=InnoDB;
    `);

    await conn.query(`
      CREATE TABLE IF NOT EXISTS direct_messages (
        id INT AUTO_INCREMENT PRIMARY KEY,
        conversation_id INT NOT NULL,
        sender_id INT NOT NULL,
        body TEXT,
        attachment_path VARCHAR(500) NULL,
        attachment_name VARCHAR(255) NULL,
        attachment_mime VARCHAR(120) NULL,
        read_at TIMESTAMP NULL,
        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
        INDEX idx_dm_conv_time (conversation_id, created_at),
        INDEX idx_dm_unread (conversation_id, sender_id, read_at),
        FOREIGN KEY (conversation_id) REFERENCES conversations(id) ON DELETE CASCADE,
        FOREIGN KEY (sender_id) REFERENCES users(id) ON DELETE CASCADE
      ) ENGINE=InnoDB;
    `);

    console.log('✅ LMS v3 schema migration complete!');
  } finally {
    if (ownConn) conn.release();
  }
}

// Allow standalone CLI execution
if (process.argv[1] && process.argv[1].endsWith('migrate-lms-v3.js')) {
  runLmsV3Migration()
    .then(() => process.exit(0))
    .catch((err) => {
      console.error('❌ LMS v3 migration failed:', err);
      process.exit(1);
    });
}
