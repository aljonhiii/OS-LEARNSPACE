import express from 'express';
import { pool } from '../../db.js';
import { authenticateToken } from '../middleware/auth.js';
import { authenticateHeaderOrQuery } from '../middleware/accessControl.js';
import {
  createUploader,
  validateUploadedFileSignature,
  toRelativeStoragePath,
  deleteStoredFile
} from '../services/fileStorage.js';
import {
  registerSseClient,
  emitToUser,
  emitToUsers,
  isUserOnline,
  getOnlineUserIds
} from '../services/realtimeBroker.js';

const router = express.Router();
const messageAttachmentUpload = createUploader({ subdir: 'messages', mode: 'document', maxMb: 15 });

function maybeSingleAttachment(req, res, next) {
  const ct = String(req.headers['content-type'] || '');
  if (ct.includes('multipart/form-data')) {
    return messageAttachmentUpload.single('attachment')(req, res, next);
  }
  return next();
}

async function computeUnreadCountForUser(userId) {
  const uid = Number(userId);
  const [rows] = await pool.query(
    `SELECT COUNT(*) as cnt
     FROM direct_messages m
     JOIN conversations c ON m.conversation_id = c.id
     WHERE (c.student_id = ? OR c.teacher_id = ?)
       AND m.sender_id <> ?
       AND m.read_at IS NULL`,
    [uid, uid, uid]
  );
  return Number(rows[0]?.cnt) || 0;
}

async function formatConversationRow(row, currentUserId) {
  const uid = Number(currentUserId);
  const isStudentSide = Number(row.student_id) === uid;
  const peerId = isStudentSide ? Number(row.teacher_id) : Number(row.student_id);
  const peerName = isStudentSide ? row.teacher_name : row.student_name;
  const peerAvatar = isStudentSide ? row.teacher_avatar : row.student_avatar;
  const peerEmail = isStudentSide ? row.teacher_email : row.student_email;
  const peerHeadline = isStudentSide ? row.teacher_headline : row.student_headline;
  const peerRole = isStudentSide ? 'teacher' : 'student';

  return {
    id: row.id,
    student_id: row.student_id,
    teacher_id: row.teacher_id,
    course_id: row.course_id,
    course_title: row.course_title || null,
    course_code: row.course_code || null,
    last_message_at: row.last_message_at,
    last_message_body: row.last_message_body || (row.last_attachment_name ? `📎 ${row.last_attachment_name}` : ''),
    last_sender_id: row.last_sender_id || null,
    unread_count: Number(row.unread_count) || 0,
    peer: {
      id: peerId,
      name: peerName,
      avatar_url: peerAvatar,
      email: peerEmail,
      headline: peerHeadline || (peerRole === 'teacher' ? 'Course Instructor' : 'LearnSpace Student'),
      role: peerRole,
      online: isUserOnline(peerId)
    }
  };
}

// =========================================================================
// 1. REAL-TIME SERVER-SENT EVENTS (SSE) STREAM
// =========================================================================
router.get('/stream', authenticateHeaderOrQuery, (req, res) => {
  registerSseClient(req, res, req.user.id);
});

// Fast unread counter + online presence snapshot
router.get('/unread-count', authenticateToken, async (req, res) => {
  try {
    const unreadCount = await computeUnreadCountForUser(req.user.id);
    res.json({ unreadCount, onlineUserIds: getOnlineUserIds() });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// =========================================================================
// 2. DIRECTORY OF MESSAGABLE CONTACTS (INSTRUCTORS FOR STUDENTS, STUDENTS FOR TEACHERS)
// =========================================================================
router.get('/contacts', authenticateToken, async (req, res) => {
  const uid = Number(req.user.id);
  const role = req.user.role;

  try {
    if (role === 'student') {
      // Find all instructors of courses the student is enrolled in
      const [enrolledInstructors] = await pool.query(
        `SELECT DISTINCT u.id, CONCAT(u.first_name, ' ', u.last_name) as name,
                u.email, u.avatar_url, u.headline, 'teacher' as role,
                GROUP_CONCAT(DISTINCT c.title ORDER BY c.title SEPARATOR ' • ') as shared_courses,
                MIN(c.id) as primary_course_id
         FROM enrollments e
         JOIN courses c ON e.course_id = c.id
         LEFT JOIN course_teachers ct ON ct.course_id = c.id
         JOIN users u ON (u.id = ct.teacher_id OR u.id = c.created_by)
         JOIN user_roles ur ON u.id = ur.user_id
         JOIN roles r ON ur.role_id = r.id AND r.name = 'teacher'
         WHERE e.student_id = ? AND e.status IN ('active', 'completed') AND u.account_status = 'active'
         GROUP BY u.id
         ORDER BY u.first_name ASC`,
        [uid]
      );

      // Also include any active institutional instructors if student wants to message faculty
      const [allTeachers] = await pool.query(
        `SELECT u.id, CONCAT(u.first_name, ' ', u.last_name) as name,
                u.email, u.avatar_url, u.headline, 'teacher' as role,
                NULL as shared_courses, NULL as primary_course_id
         FROM users u
         JOIN user_roles ur ON u.id = ur.user_id
         JOIN roles r ON ur.role_id = r.id AND r.name = 'teacher'
         WHERE u.account_status = 'active'
         ORDER BY u.first_name ASC`
      );

      const mergedMap = new Map();
      for (const t of enrolledInstructors) {
        mergedMap.set(Number(t.id), { ...t, isCourseInstructor: true, online: isUserOnline(t.id) });
      }
      for (const t of allTeachers) {
        if (!mergedMap.has(Number(t.id))) {
          mergedMap.set(Number(t.id), { ...t, isCourseInstructor: false, online: isUserOnline(t.id) });
        }
      }
      return res.json([...mergedMap.values()]);
    }

    if (role === 'teacher') {
      const [myStudents] = await pool.query(
        `SELECT DISTINCT u.id, CONCAT(u.first_name, ' ', u.last_name) as name,
                u.email, u.avatar_url, u.headline, 'student' as role,
                GROUP_CONCAT(DISTINCT c.title ORDER BY c.title SEPARATOR ' • ') as shared_courses,
                MIN(c.id) as primary_course_id
         FROM enrollments e
         JOIN courses c ON e.course_id = c.id
         LEFT JOIN course_teachers ct ON ct.course_id = c.id
         JOIN users u ON e.student_id = u.id
         WHERE (ct.teacher_id = ? OR c.created_by = ?)
           AND e.status IN ('active', 'completed')
           AND u.account_status = 'active'
         GROUP BY u.id
         ORDER BY u.first_name ASC`,
        [uid, uid]
      );

      return res.json(
        myStudents.map((s) => ({
          ...s,
          isCourseStudent: true,
          online: isUserOnline(s.id)
        }))
      );
    }

    // Admin fallback: list active students & teachers
    const [users] = await pool.query(
      `SELECT u.id, CONCAT(u.first_name, ' ', u.last_name) as name,
              u.email, u.avatar_url, u.headline, r.name as role,
              NULL as shared_courses, NULL as primary_course_id
       FROM users u
       JOIN user_roles ur ON u.id = ur.user_id
       JOIN roles r ON ur.role_id = r.id
       WHERE u.id <> ? AND u.account_status = 'active'
       ORDER BY r.name ASC, u.first_name ASC`,
      [uid]
    );
    res.json(users.map((u) => ({ ...u, online: isUserOnline(u.id) })));
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// =========================================================================
// 3. LIST USER CONVERSATIONS (MESSENGER SIDEBAR)
// =========================================================================
router.get('/conversations', authenticateToken, async (req, res) => {
  const uid = Number(req.user.id);
  try {
    const [rows] = await pool.query(
      `SELECT c.*,
              crs.title as course_title, crs.course_code,
              CONCAT(stu.first_name, ' ', stu.last_name) as student_name,
              stu.avatar_url as student_avatar, stu.email as student_email, stu.headline as student_headline,
              CONCAT(tch.first_name, ' ', tch.last_name) as teacher_name,
              tch.avatar_url as teacher_avatar, tch.email as teacher_email, tch.headline as teacher_headline,
              (SELECT m.body FROM direct_messages m WHERE m.conversation_id = c.id ORDER BY m.id DESC LIMIT 1) as last_message_body,
              (SELECT m.attachment_name FROM direct_messages m WHERE m.conversation_id = c.id ORDER BY m.id DESC LIMIT 1) as last_attachment_name,
              (SELECT m.sender_id FROM direct_messages m WHERE m.conversation_id = c.id ORDER BY m.id DESC LIMIT 1) as last_sender_id,
              (SELECT COUNT(*) FROM direct_messages m WHERE m.conversation_id = c.id AND m.sender_id <> ? AND m.read_at IS NULL) as unread_count
       FROM conversations c
       JOIN users stu ON c.student_id = stu.id
       JOIN users tch ON c.teacher_id = tch.id
       LEFT JOIN courses crs ON c.course_id = crs.id
       WHERE c.student_id = ? OR c.teacher_id = ?
       ORDER BY c.last_message_at DESC, c.id DESC`,
      [uid, uid, uid]
    );

    const formatted = await Promise.all(rows.map((r) => formatConversationRow(r, uid)));
    res.json(formatted);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// =========================================================================
// 4. FIND OR CREATE 1:1 CONVERSATION WITH AN INSTRUCTOR / STUDENT
// =========================================================================
router.post('/conversations', authenticateToken, async (req, res) => {
  const uid = Number(req.user.id);
  const role = req.user.role;
  const peerId = Number(req.body?.peerId || req.body?.recipientId);
  const courseId = req.body?.courseId ? Number(req.body.courseId) : null;

  if (!peerId || peerId === uid) {
    return res.status(400).json({ error: 'A valid recipient user is required.' });
  }

  try {
    const [peerRows] = await pool.query(
      `SELECT u.id, r.name as role
       FROM users u
       JOIN user_roles ur ON u.id = ur.user_id
       JOIN roles r ON ur.role_id = r.id
       WHERE u.id = ? AND u.account_status = 'active' LIMIT 1`,
      [peerId]
    );
    if (peerRows.length === 0) {
      return res.status(404).json({ error: 'Recipient account not found.' });
    }
    const peerRole = peerRows[0].role;

    let studentId;
    let teacherId;
    if (role === 'student' && (peerRole === 'teacher' || peerRole === 'admin')) {
      studentId = uid;
      teacherId = peerId;
    } else if ((role === 'teacher' || role === 'admin') && peerRole === 'student') {
      studentId = peerId;
      teacherId = uid;
    } else {
      // Allow admin or general 1:1 pairing deterministically
      studentId = Math.min(uid, peerId);
      teacherId = Math.max(uid, peerId);
    }

    // Check existing conversation first
    const [existing] = await pool.query(
      `SELECT id FROM conversations WHERE student_id = ? AND teacher_id = ? LIMIT 1`,
      [studentId, teacherId]
    );

    let convId;
    if (existing.length > 0) {
      convId = existing[0].id;
      if (courseId) {
        await pool.query(`UPDATE conversations SET course_id = COALESCE(course_id, ?) WHERE id = ?`, [courseId, convId]);
      }
    } else {
      // Auto-infer a shared course if courseId wasn't passed
      let resolvedCourseId = courseId;
      if (!resolvedCourseId) {
        const [shared] = await pool.query(
          `SELECT e.course_id
           FROM enrollments e
           JOIN courses c ON e.course_id = c.id
           LEFT JOIN course_teachers ct ON ct.course_id = c.id
           WHERE e.student_id = ? AND (ct.teacher_id = ? OR c.created_by = ?)
           LIMIT 1`,
          [studentId, teacherId, teacherId]
        );
        resolvedCourseId = shared[0]?.course_id || null;
      }

      const [ins] = await pool.query(
        `INSERT INTO conversations (student_id, teacher_id, course_id, last_message_at)
         VALUES (?, ?, ?, NOW())`,
        [studentId, teacherId, resolvedCourseId]
      );
      convId = ins.insertId;
    }

    // Fetch enriched conversation row
    const [rows] = await pool.query(
      `SELECT c.*,
              crs.title as course_title, crs.course_code,
              CONCAT(stu.first_name, ' ', stu.last_name) as student_name,
              stu.avatar_url as student_avatar, stu.email as student_email, stu.headline as student_headline,
              CONCAT(tch.first_name, ' ', tch.last_name) as teacher_name,
              tch.avatar_url as teacher_avatar, tch.email as teacher_email, tch.headline as teacher_headline,
              (SELECT m.body FROM direct_messages m WHERE m.conversation_id = c.id ORDER BY m.id DESC LIMIT 1) as last_message_body,
              (SELECT m.attachment_name FROM direct_messages m WHERE m.conversation_id = c.id ORDER BY m.id DESC LIMIT 1) as last_attachment_name,
              (SELECT m.sender_id FROM direct_messages m WHERE m.conversation_id = c.id ORDER BY m.id DESC LIMIT 1) as last_sender_id,
              (SELECT COUNT(*) FROM direct_messages m WHERE m.conversation_id = c.id AND m.sender_id <> ? AND m.read_at IS NULL) as unread_count
       FROM conversations c
       JOIN users stu ON c.student_id = stu.id
       JOIN users tch ON c.teacher_id = tch.id
       LEFT JOIN courses crs ON c.course_id = crs.id
       WHERE c.id = ? LIMIT 1`,
      [uid, convId]
    );

    const formatted = await formatConversationRow(rows[0], uid);
    res.status(201).json(formatted);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// =========================================================================
// 5. GET CONVERSATION MESSAGES + SHARED COURSES/MEDIA + AUTO MARK READ
// =========================================================================
router.get('/conversations/:id', authenticateToken, async (req, res) => {
  const convId = Number(req.params.id);
  const uid = Number(req.user.id);
  const limit = Math.min(100, Math.max(10, parseInt(req.query.limit, 10) || 60));

  try {
    const [cRows] = await pool.query(
      `SELECT c.*,
              crs.title as course_title, crs.course_code,
              CONCAT(stu.first_name, ' ', stu.last_name) as student_name,
              stu.avatar_url as student_avatar, stu.email as student_email, stu.headline as student_headline,
              CONCAT(tch.first_name, ' ', tch.last_name) as teacher_name,
              tch.avatar_url as teacher_avatar, tch.email as teacher_email, tch.headline as teacher_headline,
              NULL as last_message_body, NULL as last_attachment_name, NULL as last_sender_id, 0 as unread_count
       FROM conversations c
       JOIN users stu ON c.student_id = stu.id
       JOIN users tch ON c.teacher_id = tch.id
       LEFT JOIN courses crs ON c.course_id = crs.id
       WHERE c.id = ? LIMIT 1`,
      [convId]
    );
    if (cRows.length === 0) return res.status(404).json({ error: 'Conversation not found.' });
    const conv = cRows[0];

    if (req.user.role !== 'admin' && uid !== Number(conv.student_id) && uid !== Number(conv.teacher_id)) {
      return res.status(403).json({ error: 'Access denied to this private conversation.' });
    }

    // Mark incoming unread messages as read immediately
    const [readRes] = await pool.query(
      `UPDATE direct_messages
       SET read_at = NOW()
       WHERE conversation_id = ? AND sender_id <> ? AND read_at IS NULL`,
      [convId, uid]
    );

    if (readRes.affectedRows > 0) {
      const peerId = uid === Number(conv.student_id) ? Number(conv.teacher_id) : Number(conv.student_id);
      const readAt = new Date().toISOString();
      emitToUser(peerId, 'message:read', { conversationId: convId, readerId: uid, readAt });
      const unreadCount = await computeUnreadCountForUser(uid);
      emitToUser(uid, 'unread:count', { unreadCount }, { replayable: false });
    }

    const [msgRows] = await pool.query(
      `SELECT m.*,
              CONCAT(u.first_name, ' ', u.last_name) as sender_name,
              u.avatar_url as sender_avatar
       FROM direct_messages m
       JOIN users u ON m.sender_id = u.id
       WHERE m.conversation_id = ?
       ORDER BY m.id DESC
       LIMIT ?`,
      [convId, limit]
    );

    // Reverse to chronological ascending order
    const messages = msgRows.reverse().map((m) => ({
      id: m.id,
      conversation_id: m.conversation_id,
      sender_id: m.sender_id,
      sender_name: m.sender_name,
      sender_avatar: m.sender_avatar,
      body: m.body || '',
      attachment_name: m.attachment_name || null,
      attachment_mime: m.attachment_mime || null,
      attachment_url: m.attachment_path ? `/api/files/message-attachment/${m.id}` : null,
      read_at: m.read_at,
      created_at: m.created_at
    }));

    // Shared courses for the right Info Drawer
    const [sharedCourses] = await pool.query(
      `SELECT DISTINCT c.id, c.title, c.course_code
       FROM enrollments e
       JOIN courses c ON e.course_id = c.id
       LEFT JOIN course_teachers ct ON ct.course_id = c.id
       WHERE e.student_id = ? AND (ct.teacher_id = ? OR c.created_by = ?)`,
      [conv.student_id, conv.teacher_id, conv.teacher_id]
    );

    const formattedConv = await formatConversationRow(conv, uid);
    res.json({
      conversation: formattedConv,
      messages,
      sharedCourses
    });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// =========================================================================
// 6. SEND MESSAGE (TEXT AND/OR ATTACHMENT) + INSTANT REAL-TIME SSE PUSH
// =========================================================================
router.post('/conversations/:id', authenticateToken, maybeSingleAttachment, async (req, res) => {
  const convId = Number(req.params.id);
  const uid = Number(req.user.id);
  const bodyText = String(req.body?.body || '').trim();

  const cleanup = () => {
    if (req.file) deleteStoredFile(toRelativeStoragePath(req.file.path));
  };

  if (!bodyText && !req.file) {
    return res.status(400).json({ error: 'Message text or attachment is required.' });
  }

  try {
    const [cRows] = await pool.query(`SELECT * FROM conversations WHERE id = ? LIMIT 1`, [convId]);
    if (cRows.length === 0) {
      cleanup();
      return res.status(404).json({ error: 'Conversation not found.' });
    }
    const conv = cRows[0];
    if (req.user.role !== 'admin' && uid !== Number(conv.student_id) && uid !== Number(conv.teacher_id)) {
      cleanup();
      return res.status(403).json({ error: 'You cannot send messages in this conversation.' });
    }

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

    const [ins] = await pool.query(
      `INSERT INTO direct_messages (conversation_id, sender_id, body, attachment_path, attachment_name, attachment_mime)
       VALUES (?, ?, ?, ?, ?, ?)`,
      [convId, uid, bodyText, attPath, attName, attMime]
    );
    await pool.query(`UPDATE conversations SET last_message_at = NOW() WHERE id = ?`, [convId]);

    const [senderRows] = await pool.query(
      `SELECT CONCAT(first_name, ' ', last_name) as name, avatar_url FROM users WHERE id = ? LIMIT 1`,
      [uid]
    );

    const messagePayload = {
      id: ins.insertId,
      conversation_id: convId,
      sender_id: uid,
      sender_name: senderRows[0]?.name || 'User',
      sender_avatar: senderRows[0]?.avatar_url || null,
      body: bodyText,
      attachment_name: attName,
      attachment_mime: attMime,
      attachment_url: attPath ? `/api/files/message-attachment/${ins.insertId}` : null,
      read_at: null,
      created_at: new Date().toISOString()
    };

    const recipientId = uid === Number(conv.student_id) ? Number(conv.teacher_id) : Number(conv.student_id);

    // Push instantly via SSE to BOTH participants (syncs recipient in real time + sender's other tabs!)
    emitToUsers([recipientId, uid], 'message:new', messagePayload);

    // Update recipient's live unread counter badge immediately
    const recipientUnread = await computeUnreadCountForUser(recipientId);
    emitToUser(recipientId, 'unread:count', { unreadCount: recipientUnread }, { replayable: false });

    res.status(201).json(messagePayload);
  } catch (err) {
    cleanup();
    res.status(500).json({ error: err.message });
  }
});

// =========================================================================
// 7. REAL-TIME TYPING INDICATOR & READ RECEIPT ENDPOINTS
// =========================================================================
router.post('/conversations/:id/typing', authenticateToken, async (req, res) => {
  const convId = Number(req.params.id);
  const uid = Number(req.user.id);
  const isTyping = Boolean(req.body?.isTyping);

  try {
    const [cRows] = await pool.query(`SELECT student_id, teacher_id FROM conversations WHERE id = ? LIMIT 1`, [convId]);
    if (cRows.length === 0) return res.status(404).json({ error: 'Conversation not found.' });
    const conv = cRows[0];
    if (uid !== Number(conv.student_id) && uid !== Number(conv.teacher_id)) {
      return res.status(403).json({ error: 'Access denied.' });
    }
    const peerId = uid === Number(conv.student_id) ? Number(conv.teacher_id) : Number(conv.student_id);
    emitToUser(
      peerId,
      'typing',
      { conversationId: convId, userId: uid, isTyping },
      { replayable: false }
    );
    res.json({ success: true });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

router.patch('/conversations/:id/read', authenticateToken, async (req, res) => {
  const convId = Number(req.params.id);
  const uid = Number(req.user.id);

  try {
    const [cRows] = await pool.query(`SELECT student_id, teacher_id FROM conversations WHERE id = ? LIMIT 1`, [convId]);
    if (cRows.length === 0) return res.status(404).json({ error: 'Conversation not found.' });
    const conv = cRows[0];
    if (uid !== Number(conv.student_id) && uid !== Number(conv.teacher_id)) {
      return res.status(403).json({ error: 'Access denied.' });
    }

    const [upd] = await pool.query(
      `UPDATE direct_messages SET read_at = NOW()
       WHERE conversation_id = ? AND sender_id <> ? AND read_at IS NULL`,
      [convId, uid]
    );
    if (upd.affectedRows > 0) {
      const peerId = uid === Number(conv.student_id) ? Number(conv.teacher_id) : Number(conv.student_id);
      emitToUser(peerId, 'message:read', {
        conversationId: convId,
        readerId: uid,
        readAt: new Date().toISOString()
      });
    }
    const unreadCount = await computeUnreadCountForUser(uid);
    emitToUser(uid, 'unread:count', { unreadCount }, { replayable: false });
    res.json({ success: true, unreadCount });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

export default router;
