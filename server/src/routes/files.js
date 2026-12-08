import fs from 'fs';
import path from 'path';
import express from 'express';
import { pool } from '../../db.js';
import {
  authenticateHeaderOrQuery,
  verifyCourseViewAccess,
  verifyTeacherCourseAccess
} from '../middleware/accessControl.js';
import { resolveSafeUploadPath } from '../services/fileStorage.js';
import { parsePptxFile } from '../services/pptxParser.js';

const router = express.Router();

function sendSafeFile(res, relativePath, { filename, mimeType, download = false } = {}) {
  const absPath = resolveSafeUploadPath(relativePath);
  if (!absPath || !fs.existsSync(absPath)) {
    return res.status(404).json({ error: 'Stored file not found on server.' });
  }

  const safeName = String(filename || path.basename(absPath)).replace(/["\r\n\\]/g, '_');
  const ext = path.extname(absPath).toLowerCase();
  const inferredMime = mimeType || (
    ext === '.pdf' ? 'application/pdf' :
    ext === '.pptx' ? 'application/vnd.openxmlformats-officedocument.presentationml.presentation' :
    ext === '.png' ? 'image/png' :
    ext === '.jpg' || ext === '.jpeg' ? 'image/jpeg' :
    ext === '.webp' ? 'image/webp' :
    ext === '.gif' ? 'image/gif' :
    ext === '.txt' ? 'text/plain; charset=utf-8' :
    'application/octet-stream'
  );

  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Content-Type', inferredMime);
  res.setHeader('Content-Disposition', `${download ? 'attachment' : 'inline'}; filename="${safeName}"`);
  return res.sendFile(absPath);
}

// Public course cover images (referenced directly in <img> tags)
router.get('/public/course-cover/:filename', (req, res) => {
  const fname = path.basename(req.params.filename || '');
  if (!fname || fname.includes('..')) {
    return res.status(400).json({ error: 'Invalid filename' });
  }
  return sendSafeFile(res, `courses/${fname}`, { filename: fname, download: false });
});

// Module PDF document preview/download
router.get('/module-doc/:moduleId', authenticateHeaderOrQuery, async (req, res) => {
  try {
    const [rows] = await pool.query(
      `SELECT id, course_id, document_path, document_original_name, document_title FROM modules WHERE id = ? LIMIT 1`,
      [req.params.moduleId]
    );
    if (rows.length === 0 || !rows[0].document_path) {
      return res.status(404).json({ error: 'Module document not found.' });
    }
    const mod = rows[0];
    const allowed = await verifyCourseViewAccess(req.user.id, req.user.role, mod.course_id);
    if (!allowed) {
      return res.status(403).json({ error: 'You do not have access to this course module document.' });
    }

    const download = req.query.download === '1' || req.query.download === 'true';
    return sendSafeFile(res, mod.document_path, {
      filename: mod.document_original_name || `${mod.document_title || 'module'}.pdf`,
      mimeType: 'application/pdf',
      download
    });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// Learning Material preview/download (enforces visibility & allow_download for students!)
router.get('/material/:materialId', authenticateHeaderOrQuery, async (req, res) => {
  try {
    const [rows] = await pool.query(
      `SELECT * FROM learning_materials WHERE id = ? LIMIT 1`,
      [req.params.materialId]
    );
    if (rows.length === 0) {
      return res.status(404).json({ error: 'Learning material not found.' });
    }
    const mat = rows[0];
    if (!mat.storage_path) {
      return res.status(404).json({ error: 'This material is an external link rather than an uploaded file.' });
    }

    const allowed = await verifyCourseViewAccess(req.user.id, req.user.role, mat.course_id);
    if (!allowed) {
      return res.status(403).json({ error: 'Access denied to this course material.' });
    }

    const download = req.query.download === '1' || req.query.download === 'true';
    if (req.user.role === 'student') {
      if (!mat.is_visible) {
        return res.status(403).json({ error: 'This learning material is currently hidden by the instructor.' });
      }
      if (download && !mat.allow_download) {
        return res.status(403).json({ error: 'Downloading is disabled for this material. Preview only.' });
      }
    }

    return sendSafeFile(res, mat.storage_path, {
      filename: mat.original_filename || `${mat.title}.${mat.file_type || 'pdf'}`,
      mimeType: mat.mime_type,
      download
    });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// Assignment attachment download/preview
router.get('/assignment/:assignmentId', authenticateHeaderOrQuery, async (req, res) => {
  try {
    const [rows] = await pool.query(
      `SELECT id, course_id, attachment_path, attachment_name, attachment_mime FROM assignments WHERE id = ? LIMIT 1`,
      [req.params.assignmentId]
    );
    if (rows.length === 0 || !rows[0].attachment_path) {
      return res.status(404).json({ error: 'Assignment attachment not found.' });
    }
    const assignment = rows[0];
    const allowed = await verifyCourseViewAccess(req.user.id, req.user.role, assignment.course_id);
    if (!allowed) {
      return res.status(403).json({ error: 'Access denied to this assignment attachment.' });
    }
    const download = req.query.download === '1' || req.query.download === 'true';
    return sendSafeFile(res, assignment.attachment_path, {
      filename: assignment.attachment_name,
      mimeType: assignment.attachment_mime,
      download
    });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// Submission attachment download/preview
router.get('/submission/:submissionId', authenticateHeaderOrQuery, async (req, res) => {
  try {
    const [rows] = await pool.query(
      `SELECT s.id, s.student_id, s.file_name, s.attachment_path, s.attachment_mime, a.course_id
       FROM submissions s
       JOIN assignments a ON s.assignment_id = a.id
       WHERE s.id = ? LIMIT 1`,
      [req.params.submissionId]
    );
    if (rows.length === 0 || !rows[0].attachment_path) {
      return res.status(404).json({ error: 'Submission file not found.' });
    }
    const sub = rows[0];
    const isOwnerStudent = req.user.role === 'student' && Number(req.user.id) === Number(sub.student_id);
    const isCourseStaff = await verifyTeacherCourseAccess(req.user.id, req.user.role, sub.course_id);
    if (!isOwnerStudent && !isCourseStaff) {
      return res.status(403).json({ error: 'Access denied to this submission file.' });
    }
    const download = req.query.download === '1' || req.query.download === 'true';
    return sendSafeFile(res, sub.attachment_path, {
      filename: sub.file_name,
      mimeType: sub.attachment_mime,
      download
    });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// Generated PowerPoint presentation download
router.get('/presentation/:filename', authenticateHeaderOrQuery, (req, res) => {
  const fname = path.basename(req.params.filename || '');
  if (!fname || !fname.endsWith('.pptx')) {
    return res.status(400).json({ error: 'Invalid presentation filename.' });
  }
  const downloadName = req.query.name ? path.basename(String(req.query.name)) : fname;
  return sendSafeFile(res, `presentations/${fname}`, {
    filename: downloadName.endsWith('.pptx') ? downloadName : `${downloadName}.pptx`,
    mimeType: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
    download: true
  });
});

// =========================================================================
// INLINE POWERPOINT (.pptx) SLIDE DECK PREVIEW PARSER ENDPOINTS
// =========================================================================
async function sendParsedPptx(res, relativePath, fallbackTitle) {
  const absPath = resolveSafeUploadPath(relativePath);
  if (!absPath || !fs.existsSync(absPath)) {
    return res.status(404).json({ error: 'Presentation file not found on server.' });
  }
  const ext = path.extname(absPath).toLowerCase();
  if (ext !== '.pptx') {
    return res.status(400).json({ error: 'Inline slide preview supports modern PowerPoint (.pptx) files.' });
  }
  try {
    const parsed = await parsePptxFile(absPath);
    return res.json({
      deckTitle: parsed.deckTitle || fallbackTitle || path.basename(absPath),
      slideCount: parsed.slideCount,
      slides: parsed.slides
    });
  } catch (err) {
    console.error('PPTX parse error:', err);
    return res.status(422).json({ error: 'Could not read slide content from this .pptx file.' });
  }
}

router.get('/pptx-slides/material/:materialId', authenticateHeaderOrQuery, async (req, res) => {
  try {
    const [rows] = await pool.query(`SELECT * FROM learning_materials WHERE id = ? LIMIT 1`, [req.params.materialId]);
    if (rows.length === 0 || !rows[0].storage_path) {
      return res.status(404).json({ error: 'Learning material file not found.' });
    }
    const mat = rows[0];
    const allowed = await verifyCourseViewAccess(req.user.id, req.user.role, mat.course_id);
    if (!allowed) {
      return res.status(403).json({ error: 'Access denied to this presentation.' });
    }
    if (req.user.role === 'student' && !mat.is_visible) {
      return res.status(403).json({ error: 'This learning material is currently hidden by the instructor.' });
    }
    return await sendParsedPptx(res, mat.storage_path, mat.title);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

router.get('/pptx-slides/presentation/:filename', authenticateHeaderOrQuery, async (req, res) => {
  const fname = path.basename(req.params.filename || '');
  if (!fname || !fname.endsWith('.pptx')) {
    return res.status(400).json({ error: 'Invalid presentation filename.' });
  }
  return await sendParsedPptx(res, `presentations/${fname}`, req.query.name || fname);
});

router.get('/pptx-slides/assignment/:assignmentId', authenticateHeaderOrQuery, async (req, res) => {
  try {
    const [rows] = await pool.query(
      `SELECT id, course_id, title, attachment_path FROM assignments WHERE id = ? LIMIT 1`,
      [req.params.assignmentId]
    );
    if (rows.length === 0 || !rows[0].attachment_path) {
      return res.status(404).json({ error: 'Assignment attachment not found.' });
    }
    const allowed = await verifyCourseViewAccess(req.user.id, req.user.role, rows[0].course_id);
    if (!allowed) return res.status(403).json({ error: 'Access denied.' });
    return await sendParsedPptx(res, rows[0].attachment_path, rows[0].title);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

router.get('/pptx-slides/submission/:submissionId', authenticateHeaderOrQuery, async (req, res) => {
  try {
    const [rows] = await pool.query(
      `SELECT s.id, s.student_id, s.file_name, s.attachment_path, a.course_id
       FROM submissions s
       JOIN assignments a ON s.assignment_id = a.id
       WHERE s.id = ? LIMIT 1`,
      [req.params.submissionId]
    );
    if (rows.length === 0 || !rows[0].attachment_path) {
      return res.status(404).json({ error: 'Submission file not found.' });
    }
    const sub = rows[0];
    const isOwnerStudent = req.user.role === 'student' && Number(req.user.id) === Number(sub.student_id);
    const isCourseStaff = await verifyTeacherCourseAccess(req.user.id, req.user.role, sub.course_id);
    if (!isOwnerStudent && !isCourseStaff) {
      return res.status(403).json({ error: 'Access denied to this submission file.' });
    }
    return await sendParsedPptx(res, sub.attachment_path, sub.file_name);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// Direct message attachment preview/download (strictly restricted to conversation participants)
router.get('/message-attachment/:messageId', authenticateHeaderOrQuery, async (req, res) => {
  try {
    const [rows] = await pool.query(
      `SELECT m.id, m.attachment_path, m.attachment_name, m.attachment_mime, c.student_id, c.teacher_id
       FROM direct_messages m
       JOIN conversations c ON m.conversation_id = c.id
       WHERE m.id = ? LIMIT 1`,
      [req.params.messageId]
    );
    if (rows.length === 0 || !rows[0].attachment_path) {
      return res.status(404).json({ error: 'Message attachment not found.' });
    }
    const msg = rows[0];
    const uid = Number(req.user.id);
    if (req.user.role !== 'admin' && uid !== Number(msg.student_id) && uid !== Number(msg.teacher_id)) {
      return res.status(403).json({ error: 'Access denied to this private conversation attachment.' });
    }
    const download = req.query.download === '1' || req.query.download === 'true';
    return sendSafeFile(res, msg.attachment_path, {
      filename: msg.attachment_name || 'attachment',
      mimeType: msg.attachment_mime,
      download
    });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

export default router;
