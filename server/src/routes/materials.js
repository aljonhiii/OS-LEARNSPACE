import express from 'express';
import { pool } from '../../db.js';
import { authenticateToken, requireRole } from '../middleware/auth.js';
import { verifyTeacherCourseAccess } from '../middleware/accessControl.js';
import {
  createUploader,
  validateUploadedFileSignature,
  toRelativeStoragePath,
  deleteStoredFile,
  inferFileTypeFromExt
} from '../services/fileStorage.js';

const router = express.Router();
const materialUpload = createUploader({ subdir: 'materials', mode: 'document', maxMb: 25 });

function handleMultipartFiles(req, res, next) {
  if (!req.is('multipart/form-data')) return next();
  materialUpload.fields([
    { name: 'files', maxCount: 10 },
    { name: 'file', maxCount: 1 }
  ])(req, res, (err) => {
    if (err) return res.status(400).json({ error: err.message });
    next();
  });
}

// List materials with Course -> Module -> Lesson hierarchy metadata (enforces role visibility & enrollment!)
router.get('/', authenticateToken, async (req, res) => {
  const { courseId, moduleId, lessonId } = req.query;
  const user = req.user;

  try {
    let query = `
      SELECT lm.*,
             c.title as course_title, c.course_code,
             COALESCE(lm.module_id, l.module_id) as resolved_module_id,
             m.title as module_title, m.position as module_position,
             l.title as lesson_title, l.position as lesson_position,
             CONCAT(u.first_name, ' ', u.last_name) as uploader_name
      FROM learning_materials lm
      JOIN courses c ON lm.course_id = c.id
      LEFT JOIN lessons l ON lm.lesson_id = l.id
      LEFT JOIN modules m ON COALESCE(lm.module_id, l.module_id) = m.id
      LEFT JOIN users u ON lm.uploaded_by = u.id
      WHERE 1=1
    `;
    const params = [];

    if (user.role === 'student') {
      query += ` AND lm.is_visible = 1 AND EXISTS (
        SELECT 1 FROM enrollments e
        WHERE e.course_id = lm.course_id AND e.student_id = ? AND e.status IN ('active', 'completed')
      )`;
      params.push(user.id);
    } else if (user.role === 'teacher') {
      query += ` AND (c.created_by = ? OR EXISTS (
        SELECT 1 FROM course_teachers ct WHERE ct.course_id = c.id AND ct.teacher_id = ?
      ))`;
      params.push(user.id, user.id);
    }

    if (courseId) {
      query += ` AND lm.course_id = ?`;
      params.push(courseId);
    }
    if (moduleId) {
      query += ` AND COALESCE(lm.module_id, l.module_id) = ?`;
      params.push(moduleId);
    }
    if (lessonId) {
      query += ` AND lm.lesson_id = ?`;
      params.push(lessonId);
    }

    query += ` ORDER BY c.title ASC, COALESCE(m.position, 999) ASC, COALESCE(l.position, 999) ASC, lm.created_at DESC`;

    const [materials] = await pool.query(query, params);
    const enriched = materials.map((m) => ({
      ...m,
      module_id: m.resolved_module_id || m.module_id || null,
      is_visible: Boolean(m.is_visible),
      allow_download: Boolean(m.allow_download),
      has_uploaded_file: Boolean(m.storage_path),
      preview_url: m.storage_path ? `/api/files/material/${m.id}` : m.external_url,
      download_url: m.storage_path
        ? (m.allow_download || user.role !== 'student' ? `/api/files/material/${m.id}?download=1` : null)
        : m.external_url
    }));

    res.json(enriched);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// Upload one or multiple learning materials (or add an external reference link)
router.post('/', authenticateToken, requireRole('admin', 'teacher'), handleMultipartFiles, async (req, res) => {
  const {
    course_id,
    module_id,
    lesson_id,
    title,
    description,
    external_url,
    file_type,
    file_size,
    is_visible,
    allow_download
  } = req.body;

  const uploadedFiles = [
    ...(req.files?.files || []),
    ...(req.files?.file || [])
  ];

  const cleanupAll = () => {
    uploadedFiles.forEach((f) => deleteStoredFile(toRelativeStoragePath(f.path)));
  };

  if (!course_id) {
    cleanupAll();
    return res.status(400).json({ error: 'Target course_id is required.' });
  }

  try {
    const allowed = await verifyTeacherCourseAccess(req.user.id, req.user.role, Number(course_id));
    if (!allowed) {
      cleanupAll();
      return res.status(403).json({ error: 'You are not authorized to upload materials to this course.' });
    }

    // Resolve module_id automatically if lesson_id was provided
    let resolvedModuleId = module_id ? Number(module_id) : null;
    const resolvedLessonId = lesson_id ? Number(lesson_id) : null;
    if (resolvedLessonId && !resolvedModuleId) {
      const [lesRows] = await pool.query(`SELECT module_id FROM lessons WHERE id = ? LIMIT 1`, [resolvedLessonId]);
      resolvedModuleId = lesRows[0]?.module_id || null;
    }

    const visibleFlag = is_visible === 'false' || is_visible === false ? false : true;
    const downloadFlag = allow_download === 'false' || allow_download === false ? false : true;

    // Validate signatures for all uploaded files first
    for (const f of uploadedFiles) {
      const sig = validateUploadedFileSignature(f.path);
      if (!sig.valid) {
        cleanupAll();
        return res.status(400).json({ error: `${f.originalname}: ${sig.error}` });
      }
    }

    if (uploadedFiles.length > 0) {
      const created = [];
      for (const f of uploadedFiles) {
        const relPath = toRelativeStoragePath(f.path);
        const inferredType = inferFileTypeFromExt(f.originalname, file_type || 'pdf');
        const itemTitle = uploadedFiles.length === 1 && title && String(title).trim()
          ? String(title).trim()
          : f.originalname.replace(/\.[^.]+$/, '');
        const sizeKb = Math.max(1, Math.round(f.size / 1024));

        const [result] = await pool.query(
          `INSERT INTO learning_materials (
            course_id, module_id, lesson_id, title, description, storage_path, original_filename,
            external_url, file_type, mime_type, file_size, is_visible, allow_download, uploaded_by
          ) VALUES (?, ?, ?, ?, ?, ?, ?, NULL, ?, ?, ?, ?, ?, ?)`,
          [
            Number(course_id),
            resolvedModuleId,
            resolvedLessonId,
            itemTitle,
            description || '',
            relPath,
            f.originalname,
            inferredType,
            f.mimetype || 'application/octet-stream',
            sizeKb,
            visibleFlag,
            downloadFlag,
            req.user.id
          ]
        );
        created.push({
          id: result.insertId,
          title: itemTitle,
          original_filename: f.originalname,
          file_type: inferredType,
          file_size: sizeKb,
          preview_url: `/api/files/material/${result.insertId}`
        });
      }

      return res.status(201).json({
        id: created[0].id,
        created,
        message: `${created.length} learning material${created.length === 1 ? '' : 's'} uploaded successfully.`
      });
    }

    // Fallback: external link material
    if (!title || !String(title).trim()) {
      return res.status(400).json({ error: 'Either upload a file or provide a material title.' });
    }

    const [result] = await pool.query(
      `INSERT INTO learning_materials (
        course_id, module_id, lesson_id, title, description, storage_path, external_url,
        file_type, file_size, is_visible, allow_download, uploaded_by
      ) VALUES (?, ?, ?, ?, ?, NULL, ?, ?, ?, ?, ?, ?)`,
      [
        Number(course_id),
        resolvedModuleId,
        resolvedLessonId,
        String(title).trim(),
        description || '',
        external_url || null,
        file_type || 'link',
        parseInt(file_size, 10) || 1024,
        visibleFlag,
        downloadFlag,
        req.user.id
      ]
    );

    res.status(201).json({ id: result.insertId, message: 'Learning material added successfully.' });
  } catch (err) {
    cleanupAll();
    res.status(500).json({ error: err.message });
  }
});

// Rename, move (module/lesson), toggle visibility/download, or replace uploaded file
router.patch('/:id', authenticateToken, requireRole('admin', 'teacher'), handleMultipartFiles, async (req, res) => {
  const materialId = Number(req.params.id);
  const replacementFile = (req.files?.file || req.files?.files || [])[0] || null;

  try {
    const [rows] = await pool.query(`SELECT * FROM learning_materials WHERE id = ? LIMIT 1`, [materialId]);
    if (rows.length === 0) {
      if (replacementFile) deleteStoredFile(toRelativeStoragePath(replacementFile.path));
      return res.status(404).json({ error: 'Learning material not found.' });
    }

    const existing = rows[0];
    const allowed = await verifyTeacherCourseAccess(req.user.id, req.user.role, existing.course_id);
    if (!allowed) {
      if (replacementFile) deleteStoredFile(toRelativeStoragePath(replacementFile.path));
      return res.status(403).json({ error: 'You are not authorized to modify this material.' });
    }

    const { title, description, module_id, lesson_id, is_visible, allow_download, external_url } = req.body;

    let storagePath = existing.storage_path;
    let originalFilename = existing.original_filename;
    let fileType = existing.file_type;
    let mimeType = existing.mime_type;
    let fileSize = existing.file_size;

    if (replacementFile) {
      const sig = validateUploadedFileSignature(replacementFile.path);
      if (!sig.valid) {
        deleteStoredFile(toRelativeStoragePath(replacementFile.path));
        return res.status(400).json({ error: sig.error });
      }
      if (existing.storage_path) deleteStoredFile(existing.storage_path);
      storagePath = toRelativeStoragePath(replacementFile.path);
      originalFilename = replacementFile.originalname;
      fileType = inferFileTypeFromExt(replacementFile.originalname, existing.file_type);
      mimeType = replacementFile.mimetype || 'application/octet-stream';
      fileSize = Math.max(1, Math.round(replacementFile.size / 1024));
    }

    let nextModuleId = module_id !== undefined ? (module_id ? Number(module_id) : null) : existing.module_id;
    const nextLessonId = lesson_id !== undefined ? (lesson_id ? Number(lesson_id) : null) : existing.lesson_id;
    if (nextLessonId && !nextModuleId) {
      const [lesRows] = await pool.query(`SELECT module_id FROM lessons WHERE id = ? LIMIT 1`, [nextLessonId]);
      nextModuleId = lesRows[0]?.module_id || null;
    }

    const nextVisible = is_visible !== undefined
      ? !(is_visible === 'false' || is_visible === false || is_visible === 0 || is_visible === '0')
      : Boolean(existing.is_visible);
    const nextDownload = allow_download !== undefined
      ? !(allow_download === 'false' || allow_download === false || allow_download === 0 || allow_download === '0')
      : Boolean(existing.allow_download);

    await pool.query(
      `UPDATE learning_materials
       SET title = ?,
           description = ?,
           module_id = ?,
           lesson_id = ?,
           storage_path = ?,
           original_filename = ?,
           external_url = ?,
           file_type = ?,
           mime_type = ?,
           file_size = ?,
           is_visible = ?,
           allow_download = ?
       WHERE id = ?`,
      [
        title !== undefined ? String(title).trim() : existing.title,
        description !== undefined ? description : existing.description,
        nextModuleId,
        nextLessonId,
        storagePath,
        originalFilename,
        external_url !== undefined ? (external_url || null) : existing.external_url,
        fileType,
        mimeType,
        fileSize,
        nextVisible,
        nextDownload,
        materialId
      ]
    );

    res.json({
      success: true,
      is_visible: nextVisible,
      allow_download: nextDownload,
      preview_url: storagePath ? `/api/files/material/${materialId}` : (external_url || existing.external_url),
      message: 'Learning material updated successfully.'
    });
  } catch (err) {
    if (replacementFile) deleteStoredFile(toRelativeStoragePath(replacementFile.path));
    res.status(500).json({ error: err.message });
  }
});

// Delete material (and clean up physical file)
router.delete('/:id', authenticateToken, requireRole('admin', 'teacher'), async (req, res) => {
  try {
    const [rows] = await pool.query(`SELECT id, course_id, storage_path FROM learning_materials WHERE id = ? LIMIT 1`, [req.params.id]);
    if (rows.length === 0) return res.status(404).json({ error: 'Material not found.' });

    const allowed = await verifyTeacherCourseAccess(req.user.id, req.user.role, rows[0].course_id);
    if (!allowed) {
      return res.status(403).json({ error: 'You are not authorized to delete this material.' });
    }

    await pool.query(`DELETE FROM learning_materials WHERE id = ?`, [req.params.id]);
    if (rows[0].storage_path) deleteStoredFile(rows[0].storage_path);

    res.json({ success: true, message: 'Material deleted' });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

export default router;
