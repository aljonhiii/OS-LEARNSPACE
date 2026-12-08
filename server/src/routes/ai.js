import fs from 'fs';
import path from 'path';
import express from 'express';
import { pool } from '../../db.js';
import { authenticateToken, requireRole } from '../middleware/auth.js';
import { verifyTeacherCourseAccess } from '../middleware/accessControl.js';
import {
  createUploader,
  validateUploadedFileSignature,
  resolveSafeUploadPath
} from '../services/fileStorage.js';
import {
  extractDocumentText,
  buildStructuredDocFromRawText,
  buildStructuredChunks,
  detectLocalPdfTools,
  countWords
} from '../services/pdfExtractor.js';
import {
  getOllamaStatus,
  generateLessonWithOllama,
  generateQuizWithOllama
} from '../services/ollamaService.js';
import { buildLessonPresentationPptx } from '../services/pptxGenerator.js';

const router = express.Router();
const aiFileUpload = createUploader({ subdir: 'temp', mode: 'ai-source', maxMb: 25 });

function cleanupTempFile(filePath) {
  try {
    if (filePath && fs.existsSync(filePath)) fs.unlinkSync(filePath);
  } catch {
    // ignore
  }
}

function summarizeExtraction(doc) {
  return {
    pageCount: doc.pageCount || 1,
    wordCount: doc.wordCount || 0,
    charCount: doc.charCount || 0,
    extractionRoute: doc.extractionRoute || 'plain-text',
    ocrPages: doc.ocrPages || 0,
    scannedPagesDetected: doc.scannedPagesDetected || 0,
    tablesDetected: doc.tables?.length || 0,
    headingsDetected: doc.headings?.length || 0,
    chunksCount: doc.chunks?.length || 0,
    headersRemoved: doc.headersRemoved || 0,
    footersRemoved: doc.footersRemoved || 0,
    duplicatesRemoved: doc.duplicatesRemoved || 0,
    extractionMs: doc.extractionMs || 0
  };
}

function initNdjsonStream(res) {
  res.setHeader('Content-Type', 'application/x-ndjson; charset=utf-8');
  res.setHeader('Cache-Control', 'no-cache, no-transform');
  res.setHeader('Connection', 'keep-alive');
  if (typeof res.flushHeaders === 'function') res.flushHeaders();
  return (obj) => {
    if (!res.writableEnded) {
      res.write(`${JSON.stringify(obj)}\n`);
    }
  };
}

function parseJsonArraySafe(raw) {
  if (!raw) return [];
  if (Array.isArray(raw)) return raw;
  try {
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

/**
 * Extracts and builds a unified structured document from an entire class/course or specific selected module(s),
 * combining lesson text, learning objectives, attached module PDFs, and uploaded course/module PDF/TXT/MD materials.
 */
async function buildStructuredDocFromCourseOrModules({
  courseId,
  moduleIds = [],
  sourceMode = 'course',
  userId,
  userRole,
  emitProgress = () => {}
}) {
  const startMs = Date.now();
  const numCourseId = Number(courseId);
  if (!numCourseId) {
    throw Object.assign(new Error('Please select a class/course to generate the quiz from.'), { statusCode: 400 });
  }

  const allowed = await verifyTeacherCourseAccess(userId, userRole, numCourseId);
  if (!allowed) {
    throw Object.assign(new Error('You are not authorized to generate AI quizzes from this course.'), { statusCode: 403 });
  }

  const [courseRows] = await pool.query(
    `SELECT id, title, course_code, section_name, description FROM courses WHERE id = ? LIMIT 1`,
    [numCourseId]
  );
  if (courseRows.length === 0) {
    throw Object.assign(new Error('Selected course was not found.'), { statusCode: 404 });
  }
  const course = courseRows[0];

  let modulesQuery = `SELECT * FROM modules WHERE course_id = ?`;
  const modulesParams = [numCourseId];

  const cleanModIds = moduleIds.map((id) => Number(id)).filter((id) => Number.isFinite(id) && id > 0);
  if (sourceMode === 'modules') {
    if (cleanModIds.length === 0) {
      throw Object.assign(new Error('Select at least one module to generate quiz questions from.'), { statusCode: 400 });
    }
    modulesQuery += ` AND id IN (${cleanModIds.map(() => '?').join(',')})`;
    modulesParams.push(...cleanModIds);
  }
  modulesQuery += ` ORDER BY position ASC, id ASC`;

  const [modules] = await pool.query(modulesQuery, modulesParams);
  if (modules.length === 0) {
    throw Object.assign(
      new Error(
        sourceMode === 'modules'
          ? 'Selected module(s) were not found in this course.'
          : 'This course does not have any modules yet. Add modules/lessons or upload a PDF document directly.'
      ),
      { statusCode: 400 }
    );
  }

  emitProgress({
    stage: 'extracting',
    percent: 10,
    message: `Reading ${modules.length} module(s), lessons, and attached PDFs from ${course.course_code}...`
  });

  const pages = [];
  const allHeadings = [];
  const allTables = [];
  let ocrPages = 0;
  let scannedPagesDetected = 0;
  let headersRemoved = 0;
  let footersRemoved = 0;
  let filesExtracted = 0;
  let lessonsIncluded = 0;
  const MAX_EXTRACTED_FILES = 6;

  const targetModIds = modules.map((m) => m.id);

  // 1. Gather lessons + module PDFs per selected module
  for (let mIdx = 0; mIdx < modules.length; mIdx++) {
    const mod = modules[mIdx];
    const [lessons] = await pool.query(
      `SELECT id, title, description, content, learning_objectives, presentation_slides
       FROM lessons WHERE module_id = ? ORDER BY position ASC, id ASC`,
      [mod.id]
    );

    const modTextParts = [`## Module ${mod.position || mIdx + 1}: ${mod.title}`];
    if (mod.description) modTextParts.push(mod.description);
    allHeadings.push({ level: 1, title: mod.title, page: pages.length + 1 });

    for (const les of lessons) {
      const lessonBlock = [`### ${les.title}`];
      if (les.description) lessonBlock.push(les.description);
      const objectives = parseJsonArraySafe(les.learning_objectives);
      if (objectives.length > 0) {
        lessonBlock.push(`Learning Objectives:\n${objectives.map((o) => `- ${o}`).join('\n')}`);
      }
      if (les.content && String(les.content).trim()) {
        lessonBlock.push(String(les.content).trim());
      }
      const slides = parseJsonArraySafe(les.presentation_slides);
      if (slides.length > 0 && (!les.content || les.content.length < 120)) {
        const slideSummary = slides
          .map((s) => `${s.title}: ${(s.bullets || []).join('; ')} ${s.key_takeaway || ''}`.trim())
          .join('\n');
        lessonBlock.push(slideSummary);
      }
      if (lessonBlock.length > 1) {
        lessonsIncluded++;
        allHeadings.push({ level: 2, title: les.title, page: pages.length + 1 });
        modTextParts.push(lessonBlock.join('\n'));
      }
    }

    if (modTextParts.length > 1 || (mod.description && mod.description.length > 25)) {
      const joined = modTextParts.join('\n\n').trim();
      pages.push({
        pageNumber: pages.length + 1,
        text: joined,
        charCount: joined.length,
        wordCount: countWords(joined),
        ocrUsed: false
      });
    }

    // Extract attached Module PDF if present
    if (mod.document_path && filesExtracted < MAX_EXTRACTED_FILES) {
      const absPath = resolveSafeUploadPath(mod.document_path);
      if (absPath && fs.existsSync(absPath)) {
        try {
          const pdfDoc = await extractDocumentText(absPath, mod.document_original_name || 'module.pdf');
          filesExtracted++;
          ocrPages += pdfDoc.ocrPages || 0;
          scannedPagesDetected += pdfDoc.scannedPagesDetected || 0;
          headersRemoved += pdfDoc.headersRemoved || 0;
          footersRemoved += pdfDoc.footersRemoved || 0;

          pdfDoc.pages.forEach((p) => {
            if (!p.text) return;
            const pageNum = pages.length + 1;
            const prefixed = `## ${mod.title} (${mod.document_original_name || 'Module PDF'} - p.${p.pageNumber})\n\n${p.text}`;
            pages.push({
              pageNumber: pageNum,
              text: prefixed,
              charCount: prefixed.length,
              wordCount: countWords(prefixed),
              ocrUsed: p.ocrUsed
            });
          });
          allTables.push(...(pdfDoc.tables || []));
        } catch (err) {
          console.warn(`[AI Course Quiz] Skipped module PDF for module #${mod.id}:`, err.message);
        }
      }
    }
  }

  // 2. Also include uploaded PDF/TXT/MD learning materials linked to selected modules (or whole course)
  if (filesExtracted < MAX_EXTRACTED_FILES) {
    let matQuery = `
      SELECT id, title, storage_path, original_filename, module_id
      FROM learning_materials
      WHERE course_id = ? AND storage_path IS NOT NULL
    `;
    const matParams = [numCourseId];
    if (sourceMode === 'modules') {
      matQuery += ` AND module_id IN (${targetModIds.map(() => '?').join(',')})`;
      matParams.push(...targetModIds);
    }
    matQuery += ` ORDER BY created_at DESC LIMIT 8`;

    const [matRows] = await pool.query(matQuery, matParams);
    for (const mat of matRows) {
      if (filesExtracted >= MAX_EXTRACTED_FILES) break;
      const ext = path.extname(mat.original_filename || mat.storage_path || '').toLowerCase();
      if (!['.pdf', '.txt', '.md'].includes(ext)) continue;
      const absPath = resolveSafeUploadPath(mat.storage_path);
      if (!absPath || !fs.existsSync(absPath)) continue;

      try {
        const matDoc = await extractDocumentText(absPath, mat.original_filename || `material${ext}`);
        filesExtracted++;
        ocrPages += matDoc.ocrPages || 0;
        scannedPagesDetected += matDoc.scannedPagesDetected || 0;
        headersRemoved += matDoc.headersRemoved || 0;
        footersRemoved += matDoc.footersRemoved || 0;

        matDoc.pages.forEach((p) => {
          if (!p.text) return;
          const pageNum = pages.length + 1;
          const prefixed = `## Material: ${mat.title}\n\n${p.text}`;
          pages.push({
            pageNumber: pageNum,
            text: prefixed,
            charCount: prefixed.length,
            wordCount: countWords(prefixed),
            ocrUsed: p.ocrUsed
          });
        });
        allTables.push(...(matDoc.tables || []));
      } catch (err) {
        console.warn(`[AI Course Quiz] Skipped material #${mat.id}:`, err.message);
      }
    }
  }

  const combinedText = pages
    .filter((p) => p.text)
    .map((p) => `[Page ${p.pageNumber}]\n${p.text}`)
    .join('\n\n');

  if (!combinedText || combinedText.replace(/[^a-zA-Z0-9]/g, '').length < 40) {
    throw Object.assign(
      new Error(
        sourceMode === 'modules'
          ? 'The selected module(s) have no lesson text or uploaded PDF/text materials yet. Add lessons/PDFs or switch to Upload PDF / Text.'
          : 'This class has no lesson text or uploaded PDF/text materials yet. Add lessons/PDFs or switch to Upload PDF / Text.'
      ),
      { statusCode: 400 }
    );
  }

  const { chunks, duplicatesRemoved } = buildStructuredChunks(pages);
  const sourceLabel = sourceMode === 'modules'
    ? `${course.course_code}: ${modules.map((m) => m.title).slice(0, 2).join(' + ')}${modules.length > 2 ? ` (+${modules.length - 2} more)` : ''}`
    : `${course.course_code} — ${course.title}${course.section_name ? ` (${course.section_name})` : ''}`;

  return {
    sourceName: sourceLabel,
    doc: {
      text: combinedText,
      pageCount: pages.length,
      wordCount: countWords(combinedText),
      charCount: combinedText.length,
      pages,
      headings: allHeadings,
      tables: allTables,
      chunks,
      extractionRoute: sourceMode === 'modules'
        ? `modules(${modules.length})+lessons(${lessonsIncluded})+files(${filesExtracted})`
        : `class(${modules.length}mod)+lessons(${lessonsIncluded})+files(${filesExtracted})`,
      ocrPages,
      scannedPagesDetected,
      headersRemoved,
      footersRemoved,
      duplicatesRemoved,
      extractionMs: Date.now() - startMs
    }
  };
}

// Inspect locally installed Ollama status, available models, and local PDF/OCR tools
router.get('/status', authenticateToken, async (_req, res) => {
  try {
    const status = await getOllamaStatus();
    res.json({
      ...status,
      pdfTools: detectLocalPdfTools()
    });
  } catch (err) {
    res.status(500).json({ available: false, models: [], error: err.message });
  }
});

// Generate structured lesson + optional PowerPoint presentation from uploaded PDF/text (draft only — never auto-published!)
router.post('/generate-lesson', authenticateToken, requireRole('admin', 'teacher'), (req, res) => {
  aiFileUpload.single('document')(req, res, async (uploadErr) => {
    if (uploadErr) {
      return res.status(400).json({ error: uploadErr.message });
    }

    const wantStream = req.query.stream === '1' || req.query.stream === 'true';
    const sendEvent = wantStream ? initNdjsonStream(res) : null;
    const emitProgress = (evt) => {
      if (sendEvent) sendEvent({ type: 'progress', ...evt });
    };
    const sendError = (statusCode, message) => {
      if (sendEvent) {
        sendEvent({ type: 'error', error: message });
        return res.end();
      }
      return res.status(statusCode).json({ error: message });
    };

    const tempPath = req.file?.path;
    try {
      let extractedDoc = null;
      let sourceName = req.body.sourceName || 'Teacher Text Input';

      if (req.file) {
        emitProgress({ stage: 'extracting', percent: 8, message: `Extracting layout, tables & pages from ${req.file.originalname}...` });
        const sig = validateUploadedFileSignature(req.file.path);
        if (!sig.valid) {
          cleanupTempFile(tempPath);
          return sendError(400, sig.error);
        }
        sourceName = req.file.originalname;
        extractedDoc = await extractDocumentText(req.file.path, req.file.originalname);
      } else if (req.body.rawText && String(req.body.rawText).trim().length >= 30) {
        emitProgress({ stage: 'extracting', percent: 10, message: 'Structuring pasted lecture text into chunks...' });
        extractedDoc = buildStructuredDocFromRawText(String(req.body.rawText).trim());
      } else {
        return sendError(400, 'Upload a PDF/TXT/MD document or provide at least 30 characters of source text.');
      }

      const extractionMeta = summarizeExtraction(extractedDoc);
      emitProgress({
        stage: 'extracted',
        percent: 15,
        message: `Extracted ${extractionMeta.pageCount} page(s) via ${extractionMeta.extractionRoute}${extractionMeta.ocrPages ? ` (${extractionMeta.ocrPages} OCR)` : ''}, ${extractionMeta.chunksCount} chunk(s), ${extractionMeta.tablesDetected} table(s).`
      });

      const includeSlides = req.body.includeSlides !== 'false' && req.body.includeSlides !== false;
      const model = req.body.model || undefined;
      const courseTitle = req.body.courseTitle || 'LearnSpace LMS';
      const customInstructions = req.body.customInstructions || '';

      const generated = await generateLessonWithOllama({
        text: extractedDoc.text,
        extractedDoc,
        sourceName,
        model,
        includeSlides,
        customInstructions,
        onProgress: emitProgress
      });

      let presentation = null;
      if (generated.presentation_suitable && generated.slides.length > 0) {
        emitProgress({ stage: 'pptx', percent: 95, message: 'Building downloadable 16:9 PowerPoint (.pptx) deck...' });
        const pptx = await buildLessonPresentationPptx({
          title: generated.title,
          subtitle: generated.description,
          courseTitle,
          learningObjectives: generated.learning_objectives,
          slides: generated.slides,
          sourceName
        });
        presentation = {
          ...pptx,
          downloadUrl: `/api/files/presentation/${pptx.filename}?name=${encodeURIComponent(pptx.originalFilename)}`
        };
      }

      const payload = {
        success: true,
        draftOnly: true,
        sourceName,
        extraction: extractionMeta,
        extractedTextPreview: extractedDoc.text.slice(0, 1500),
        lesson: generated,
        presentation
      };

      if (sendEvent) {
        sendEvent({ type: 'complete', percent: 100, data: payload });
        return res.end();
      }
      return res.json(payload);
    } catch (err) {
      console.error('AI lesson generation failed:', err);
      return sendError(err.statusCode || 500, err.message || 'Failed to generate lesson with local Ollama AI.');
    } finally {
      cleanupTempFile(tempPath);
    }
  });
});

// Regenerate a PowerPoint (.pptx) deck after the teacher edits AI slides
router.post('/generate-pptx', authenticateToken, requireRole('admin', 'teacher'), async (req, res) => {
  try {
    const { title, description, courseTitle, learning_objectives, slides, sourceName } = req.body;
    if (!title || !Array.isArray(slides) || slides.length === 0) {
      return res.status(400).json({ error: 'Title and at least one slide are required to build a presentation.' });
    }

    const pptx = await buildLessonPresentationPptx({
      title,
      subtitle: description || '',
      courseTitle: courseTitle || 'LearnSpace LMS',
      learningObjectives: Array.isArray(learning_objectives) ? learning_objectives : [],
      slides,
      sourceName: sourceName || ''
    });

    res.json({
      success: true,
      presentation: {
        ...pptx,
        downloadUrl: `/api/files/presentation/${pptx.filename}?name=${encodeURIComponent(pptx.originalFilename)}`
      }
    });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// Generate grounded, deduplicated, page-cited quiz questions from:
// - sourceMode = 'course' (entire selected class: all modules, lessons, attached module PDFs & materials)
// - sourceMode = 'modules' (specific selected modules in the class)
// - sourceMode = 'upload' (uploaded PDF/TXT/MD file or pasted text — default for backward compatibility)
router.post('/generate-quiz', authenticateToken, requireRole('admin', 'teacher'), (req, res) => {
  const runHandler = async () => {
    const wantStream = req.query.stream === '1' || req.query.stream === 'true';
    const sendEvent = wantStream ? initNdjsonStream(res) : null;
    const emitProgress = (evt) => {
      if (sendEvent) sendEvent({ type: 'progress', ...evt });
    };
    const sendError = (statusCode, message) => {
      if (sendEvent) {
        sendEvent({ type: 'error', error: message });
        return res.end();
      }
      return res.status(statusCode).json({ error: message });
    };

    const tempPath = req.file?.path;
    try {
      let extractedDoc = null;
      let sourceName = req.body.sourceName || 'Uploaded Source Material';
      const sourceMode = String(req.body.sourceMode || 'upload').toLowerCase();

      if (sourceMode === 'course' || sourceMode === 'modules') {
        let parsedModuleIds = [];
        if (req.body.moduleIds) {
          if (Array.isArray(req.body.moduleIds)) {
            parsedModuleIds = req.body.moduleIds;
          } else {
            try {
              parsedModuleIds = JSON.parse(req.body.moduleIds);
            } catch {
              parsedModuleIds = String(req.body.moduleIds).split(',').map((s) => s.trim()).filter(Boolean);
            }
          }
        }
        const built = await buildStructuredDocFromCourseOrModules({
          courseId: req.body.courseId || req.body.course_id,
          moduleIds: parsedModuleIds,
          sourceMode,
          userId: req.user.id,
          userRole: req.user.role,
          emitProgress
        });
        extractedDoc = built.doc;
        sourceName = built.sourceName;
      } else if (req.file) {
        emitProgress({ stage: 'extracting', percent: 8, message: `Extracting layout, tables & pages from ${req.file.originalname}...` });
        const sig = validateUploadedFileSignature(req.file.path);
        if (!sig.valid) {
          cleanupTempFile(tempPath);
          return sendError(400, sig.error);
        }
        sourceName = req.file.originalname;
        extractedDoc = await extractDocumentText(req.file.path, req.file.originalname);
      } else if (req.body.rawText && String(req.body.rawText).trim().length >= 30) {
        emitProgress({ stage: 'extracting', percent: 10, message: 'Structuring pasted source material...' });
        extractedDoc = buildStructuredDocFromRawText(String(req.body.rawText).trim());
      } else {
        return sendError(400, 'Select a class/module source, upload a PDF/TXT/MD document, or paste source material to generate quiz questions.');
      }

      const extractionMeta = summarizeExtraction(extractedDoc);
      emitProgress({
        stage: 'extracted',
        percent: 14,
        message: `Indexed ${extractionMeta.chunksCount} chunk(s) across ${extractionMeta.pageCount} section/page(s)${extractionMeta.ocrPages ? ` (${extractionMeta.ocrPages} OCR)` : ''}.`
      });

      let questionTypes = ['multiple_choice', 'true_false', 'identification'];
      if (req.body.questionTypes) {
        try {
          const parsed = typeof req.body.questionTypes === 'string'
            ? JSON.parse(req.body.questionTypes)
            : req.body.questionTypes;
          if (Array.isArray(parsed) && parsed.length > 0) {
            questionTypes = parsed;
          }
        } catch {
          // keep defaults
        }
      }

      const generated = await generateQuizWithOllama({
        text: extractedDoc.text,
        extractedDoc,
        sourceName,
        model: req.body.model || undefined,
        numQuestions: Math.min(30, Math.max(1, parseInt(req.body.numQuestions, 10) || 6)),
        questionTypes,
        difficulty: req.body.difficulty || 'intermediate',
        onProgress: emitProgress
      });

      const payload = {
        success: true,
        draftOnly: true,
        sourceMode,
        sourceName,
        extraction: extractionMeta,
        quiz: generated
      };

      if (sendEvent) {
        sendEvent({ type: 'complete', percent: 100, data: payload });
        return res.end();
      }
      return res.json(payload);
    } catch (err) {
      console.error('AI quiz generation failed:', err);
      return sendError(err.statusCode || 500, err.message || 'Failed to generate quiz with local Ollama AI.');
    } finally {
      cleanupTempFile(tempPath);
    }
  };

  if (req.is('multipart/form-data')) {
    aiFileUpload.single('document')(req, res, (uploadErr) => {
      if (uploadErr) return res.status(400).json({ error: uploadErr.message });
      runHandler();
    });
  } else {
    runHandler();
  }
});

export default router;
