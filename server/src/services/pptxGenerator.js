import fs from 'fs';
import path from 'path';
import crypto from 'crypto';
import PptxGenJS from 'pptxgenjs';
import { UPLOADS_ROOT } from './fileStorage.js';

/**
 * Generates a clean, structured 16:9 PowerPoint (.pptx) deck for an AI-generated lesson.
 * Follows pptx/SKILL.md guidelines:
 * - Explicit LAYOUT_16x9 (10" x 5.625") set before adding slides
 * - 6-digit hex colors without '#' prefix
 * - Fresh options objects on every add* call (never mutated/shared)
 * - Safe Office fonts (Cambria headings + Calibri body)
 * - isTextBox: true on non-placeholder text shapes, margin: 0 when aligning
 * - bullet: true + breakLine: true (except last item)
 * - Speaker notes via slide.addNotes()
 * - Varied slide layouts (dark title cover, objectives grid, two-column concept+takeaway, dark summary)
 */
export async function buildLessonPresentationPptx({
  title,
  subtitle = '',
  courseTitle = 'LearnSpace LMS',
  learningObjectives = [],
  slides = [],
  sourceName = ''
}) {
  const pres = new PptxGenJS();
  pres.layout = 'LAYOUT_16x9'; // 10" x 5.625"
  pres.title = String(title || 'Lesson Presentation').slice(0, 120);
  pres.subject = courseTitle;
  pres.author = 'LearnSpace Local AI Studio';

  // Palette (6-digit hex ONLY, no '#')
  const PALETTE = {
    deepTeal: '0F3D3E',
    teal: '0D9488',
    softTeal: 'E6F7F5',
    ink: '0F172A',
    slate: '475569',
    muted: '64748B',
    surface: 'F8FAFC',
    white: 'FFFFFF',
    amber: 'D97706',
    softAmber: 'FEF3C7',
    border: 'CBD5E1'
  };

  // SLIDE 1: Dark Title Cover
  const cover = pres.addSlide();
  cover.background = { color: PALETTE.deepTeal };

  cover.addShape(pres.ShapeType.roundRect, {
    x: 0.7, y: 0.65, w: 3.6, h: 0.38,
    fill: { color: PALETTE.teal },
    rectRadius: 0.08
  });
  cover.addText(String(courseTitle || 'LearnSpace Curriculum').toUpperCase().slice(0, 42), {
    x: 0.7, y: 0.65, w: 3.6, h: 0.38,
    fontFace: 'Calibri', fontSize: 11, bold: true, color: PALETTE.white,
    align: 'center', valign: 'middle', isTextBox: true, margin: 0
  });

  cover.addText(String(title || 'Structured Lesson Presentation').replace(/\.$/, ''), {
    x: 0.7, y: 1.45, w: 8.6, h: 1.8,
    fontFace: 'Cambria', fontSize: 36, bold: true, color: PALETTE.white,
    valign: 'top', isTextBox: true, margin: 0
  });

  if (subtitle) {
    cover.addText(String(subtitle).slice(0, 220), {
      x: 0.7, y: 3.35, w: 8.2, h: 1.0,
      fontFace: 'Calibri', fontSize: 16, color: 'CCFBF1',
      valign: 'top', isTextBox: true, margin: 0
    });
  }

  cover.addText(
    sourceName ? `Source Material: ${sourceName}` : 'Prepared with LearnSpace Curriculum Studio',
    {
      x: 0.7, y: 4.85, w: 8.6, h: 0.35,
      fontFace: 'Calibri', fontSize: 11, color: '99F6E4',
      isTextBox: true, margin: 0
    }
  );
  cover.addNotes(`Introduce the lesson "${title}". Overview key topics covered in this session.`);

  // SLIDE 2: Learning Objectives (2x2 Card Grid Layout)
  if (Array.isArray(learningObjectives) && learningObjectives.length > 0) {
    const objSlide = pres.addSlide();
    objSlide.background = { color: PALETTE.white };

    objSlide.addText('Learning Objectives', {
      x: 0.6, y: 0.45, w: 8.8, h: 0.65,
      fontFace: 'Cambria', fontSize: 28, bold: true, color: PALETTE.ink,
      isTextBox: true, margin: 0
    });

    objSlide.addText('By the end of this lesson, students will be able to:', {
      x: 0.6, y: 1.1, w: 8.8, h: 0.35,
      fontFace: 'Calibri', fontSize: 14, color: PALETTE.slate,
      isTextBox: true, margin: 0
    });

    const items = learningObjectives.slice(0, 4);
    items.forEach((objText, idx) => {
      const col = idx % 2;
      const row = Math.floor(idx / 2);
      const cardX = 0.6 + col * 4.55;
      const cardY = 1.65 + row * 1.65;

      objSlide.addShape(pres.ShapeType.roundRect, {
        x: cardX, y: cardY, w: 4.25, h: 1.4,
        fill: { color: row === 0 ? PALETTE.softTeal : PALETTE.surface },
        line: { color: PALETTE.border, pt: 0.75 },
        rectRadius: 0.1
      });

      objSlide.addShape(pres.ShapeType.ellipse, {
        x: cardX + 0.2, y: cardY + 0.22, w: 0.42, h: 0.42,
        fill: { color: PALETTE.teal }
      });
      objSlide.addText(String(idx + 1), {
        x: cardX + 0.2, y: cardY + 0.22, w: 0.42, h: 0.42,
        fontFace: 'Calibri', fontSize: 13, bold: true, color: PALETTE.white,
        align: 'center', valign: 'middle', isTextBox: true, margin: 0
      });

      objSlide.addText(String(objText).slice(0, 145), {
        x: cardX + 0.78, y: cardY + 0.18, w: 3.3, h: 1.05,
        fontFace: 'Calibri', fontSize: 14, color: PALETTE.ink,
        valign: 'middle', isTextBox: true, margin: 0
      });
    });

    objSlide.addText(`${courseTitle} • Slide 2`, {
      x: 0.6, y: 5.15, w: 8.8, h: 0.25,
      fontFace: 'Calibri', fontSize: 10, color: PALETTE.muted,
      align: 'right', isTextBox: true, margin: 0
    });
    objSlide.addNotes('Walk through each learning objective so students understand expected outcomes.');
  }

  // CONTENT SLIDES (Alternating clean structured layouts)
  const contentSlides = Array.isArray(slides) ? slides : [];
  contentSlides.forEach((sl, idx) => {
    const slide = pres.addSlide();
    slide.background = { color: PALETTE.white };
    const slideNum = idx + (learningObjectives.length > 0 ? 3 : 2);
    const hasTakeaway = Boolean(sl.key_takeaway && sl.key_takeaway.trim());

    // Slide Number Badge + Title (consistent height across all content slides)
    slide.addShape(pres.ShapeType.ellipse, {
      x: 0.6, y: 0.45, w: 0.45, h: 0.45,
      fill: { color: PALETTE.softTeal }
    });
    slide.addText(String(idx + 1).padStart(2, '0'), {
      x: 0.6, y: 0.45, w: 0.45, h: 0.45,
      fontFace: 'Calibri', fontSize: 12, bold: true, color: PALETTE.deepTeal,
      align: 'center', valign: 'middle', isTextBox: true, margin: 0
    });

    slide.addText(String(sl.title || `Topic ${idx + 1}`).replace(/\.$/, '').slice(0, 85), {
      x: 1.2, y: 0.42, w: 8.2, h: 0.6,
      fontFace: 'Cambria', fontSize: 24, bold: true, color: PALETTE.ink,
      valign: 'middle', isTextBox: true, margin: 0
    });

    const bullets = Array.isArray(sl.bullets) && sl.bullets.length > 0
      ? sl.bullets.slice(0, 5)
      : ['Key instructional topic covered in this section.'];

    if (hasTakeaway) {
      // Two-Column Layout: Left structured points, Right Key Takeaway panel
      const bulletRuns = bullets.map((b, bIdx) => ({
        text: String(b).slice(0, 175),
        options: {
          bullet: true,
          breakLine: bIdx < bullets.length - 1,
          paraSpaceAfter: 10,
          fontFace: 'Calibri',
          fontSize: 15,
          color: PALETTE.ink
        }
      }));

      slide.addShape(pres.ShapeType.roundRect, {
        x: 0.6, y: 1.25, w: 5.75, h: 3.65,
        fill: { color: PALETTE.surface },
        line: { color: PALETTE.border, pt: 0.5 },
        rectRadius: 0.1
      });
      slide.addText(bulletRuns, {
        x: 0.85, y: 1.45, w: 5.25, h: 3.25,
        valign: 'top', isTextBox: true, margin: 0
      });

      // Right Takeaway Card
      slide.addShape(pres.ShapeType.roundRect, {
        x: 6.65, y: 1.25, w: 2.75, h: 3.65,
        fill: { color: idx % 2 === 0 ? PALETTE.softTeal : PALETTE.softAmber },
        rectRadius: 0.1
      });
      slide.addText('KEY TAKEAWAY', {
        x: 6.85, y: 1.5, w: 2.35, h: 0.35,
        fontFace: 'Calibri', fontSize: 11, bold: true,
        color: idx % 2 === 0 ? PALETTE.deepTeal : PALETTE.amber,
        isTextBox: true, margin: 0
      });
      slide.addText(String(sl.key_takeaway).slice(0, 230), {
        x: 6.85, y: 1.95, w: 2.35, h: 2.7,
        fontFace: 'Calibri', fontSize: 14, color: PALETTE.ink,
        valign: 'top', isTextBox: true, margin: 0
      });
    } else {
      // Single wide content card
      const bulletRuns = bullets.map((b, bIdx) => ({
        text: String(b).slice(0, 210),
        options: {
          bullet: true,
          breakLine: bIdx < bullets.length - 1,
          paraSpaceAfter: 12,
          fontFace: 'Calibri',
          fontSize: 16,
          color: PALETTE.ink
        }
      }));

      slide.addShape(pres.ShapeType.roundRect, {
        x: 0.6, y: 1.25, w: 8.8, h: 3.65,
        fill: { color: PALETTE.surface },
        line: { color: PALETTE.border, pt: 0.5 },
        rectRadius: 0.1
      });
      slide.addText(bulletRuns, {
        x: 0.9, y: 1.5, w: 8.2, h: 3.2,
        valign: 'top', isTextBox: true, margin: 0
      });
    }

    slide.addText(`${courseTitle} • Slide ${slideNum}`, {
      x: 0.6, y: 5.15, w: 8.8, h: 0.25,
      fontFace: 'Calibri', fontSize: 10, color: PALETTE.muted,
      align: 'right', isTextBox: true, margin: 0
    });

    if (sl.speaker_notes) {
      slide.addNotes(String(sl.speaker_notes));
    }
  });

  // FINAL SLIDE: Dark Summary & Next Steps
  const closing = pres.addSlide();
  closing.background = { color: PALETTE.deepTeal };
  closing.addText('Summary & Next Steps', {
    x: 0.7, y: 0.7, w: 8.6, h: 0.7,
    fontFace: 'Cambria', fontSize: 30, bold: true, color: PALETTE.white,
    isTextBox: true, margin: 0
  });

  const recapItems = contentSlides.slice(0, 4).map((s) => s.title).filter(Boolean);
  const finalPoints = recapItems.length > 0
    ? recapItems.map((t, i) => ({
        text: t,
        options: {
          bullet: true,
          breakLine: i < recapItems.length - 1,
          paraSpaceAfter: 10,
          fontFace: 'Calibri',
          fontSize: 16,
          color: 'CCFBF1'
        }
      }))
    : [{ text: 'Review the full lesson reading and attached course materials in LearnSpace.', options: { fontFace: 'Calibri', fontSize: 16, color: 'CCFBF1' } }];

  closing.addText(finalPoints, {
    x: 0.7, y: 1.65, w: 8.6, h: 2.8,
    valign: 'top', isTextBox: true, margin: 0
  });
  closing.addText('Complete the lesson check and review attached course materials in LearnSpace LMS.', {
    x: 0.7, y: 4.75, w: 8.6, h: 0.4,
    fontFace: 'Calibri', fontSize: 12, color: '99F6E4',
    isTextBox: true, margin: 0
  });
  closing.addNotes('Recap main points covered and remind students to complete upcoming activities or quizzes.');

  const outDir = path.join(UPLOADS_ROOT, 'presentations');
  fs.mkdirSync(outDir, { recursive: true });
  const filename = `${crypto.randomUUID()}.pptx`;
  const absPath = path.join(outDir, filename);
  await pres.writeFile({ fileName: absPath });

  const stats = fs.statSync(absPath);
  const safeBase = String(title || 'lesson-presentation')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 60) || 'lesson-presentation';

  return {
    filename,
    storagePath: `presentations/${filename}`,
    originalFilename: `${safeBase}.pptx`,
    fileSizeKb: Math.max(1, Math.round(stats.size / 1024)),
    slideCount: contentSlides.length + (learningObjectives.length > 0 ? 3 : 2)
  };
}
