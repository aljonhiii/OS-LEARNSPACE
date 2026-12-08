import React, { useState } from 'react';
import {
  Clock, CheckCircle2, Sparkles, Presentation, ChevronLeft, ChevronRight,
  Download, BookOpen
} from 'lucide-react';
import { withAuthToken } from './PdfPreviewModal';

/**
 * Clean, lightweight Markdown block renderer (headings, bullet/numbered lists,
 * fenced code blocks, bold/inline code) without unsafe raw HTML injection.
 */
function renderInlineFormatting(text) {
  const parts = String(text || '').split(/(\*\*[^*]+\*\*|`[^`]+`)/g);
  return parts.map((part, i) => {
    if (part.startsWith('**') && part.endsWith('**')) {
      return <strong key={i} className="font-bold text-slate-900">{part.slice(2, -2)}</strong>;
    }
    if (part.startsWith('`') && part.endsWith('`')) {
      return (
        <code key={i} className="px-1.5 py-0.5 rounded bg-slate-100 text-teal-800 font-mono text-[11px]">
          {part.slice(1, -1)}
        </code>
      );
    }
    return <React.Fragment key={i}>{part}</React.Fragment>;
  });
}

export function FormattedLessonBody({ content }) {
  if (!content) {
    return (
      <p className="text-xs text-slate-400 italic">
        No lesson content written yet.
      </p>
    );
  }

  const blocks = [];
  const lines = String(content).replace(/\r\n/g, '\n').split('\n');
  let i = 0;

  while (i < lines.length) {
    const line = lines[i];

    // Fenced code block
    if (line.trim().startsWith('```')) {
      const lang = line.trim().slice(3).trim();
      const codeLines = [];
      i++;
      while (i < lines.length && !lines[i].trim().startsWith('```')) {
        codeLines.push(lines[i]);
        i++;
      }
      i++; // skip closing ```
      blocks.push(
        <div key={`code-${i}`} className="my-3 rounded-xl overflow-hidden border border-slate-200 bg-slate-900">
          {lang && (
            <div className="px-3 py-1 bg-slate-800 text-[10px] font-mono text-slate-300 uppercase">
              {lang}
            </div>
          )}
          <pre className="p-3.5 text-xs font-mono text-slate-100 overflow-x-auto leading-relaxed">
            <code>{codeLines.join('\n')}</code>
          </pre>
        </div>
      );
      continue;
    }

    // Headings
    const hMatch = line.match(/^(#{1,4})\s+(.+)$/);
    if (hMatch) {
      const level = hMatch[1].length;
      const text = hMatch[2].trim();
      const cls =
        level === 1 ? 'font-heading font-bold text-lg text-slate-900 mt-5 mb-2' :
        level === 2 ? 'font-heading font-bold text-base text-slate-900 mt-5 mb-2' :
        'font-heading font-bold text-sm text-teal-900 mt-4 mb-1.5';
      blocks.push(<h3 key={`h-${i}`} className={cls}>{renderInlineFormatting(text)}</h3>);
      i++;
      continue;
    }

    // Unordered list
    if (/^\s*[-*]\s+/.test(line)) {
      const items = [];
      while (i < lines.length && /^\s*[-*]\s+/.test(lines[i])) {
        items.push(lines[i].replace(/^\s*[-*]\s+/, ''));
        i++;
      }
      blocks.push(
        <ul key={`ul-${i}`} className="list-disc pl-5 space-y-1.5 my-2.5 text-sm text-slate-700 leading-relaxed">
          {items.map((item, idx) => <li key={idx}>{renderInlineFormatting(item)}</li>)}
        </ul>
      );
      continue;
    }

    // Ordered list
    if (/^\s*\d+\.\s+/.test(line)) {
      const items = [];
      while (i < lines.length && /^\s*\d+\.\s+/.test(lines[i])) {
        items.push(lines[i].replace(/^\s*\d+\.\s+/, ''));
        i++;
      }
      blocks.push(
        <ol key={`ol-${i}`} className="list-decimal pl-5 space-y-1.5 my-2.5 text-sm text-slate-700 leading-relaxed">
          {items.map((item, idx) => <li key={idx}>{renderInlineFormatting(item)}</li>)}
        </ol>
      );
      continue;
    }

    // Blank line
    if (!line.trim()) {
      i++;
      continue;
    }

    // Paragraph
    const paraLines = [];
    while (
      i < lines.length &&
      lines[i].trim() &&
      !lines[i].trim().startsWith('#') &&
      !lines[i].trim().startsWith('```') &&
      !/^\s*[-*]\s+/.test(lines[i]) &&
      !/^\s*\d+\.\s+/.test(lines[i])
    ) {
      paraLines.push(lines[i]);
      i++;
    }
    blocks.push(
      <p key={`p-${i}`} className="text-sm text-slate-700 leading-relaxed my-2.5">
        {renderInlineFormatting(paraLines.join(' '))}
      </p>
    );
  }

  return <div>{blocks}</div>;
}

/**
 * Shared Lesson Previewer — renders the exact student lesson experience
 * (header, learning objectives, formatted markdown sections, and interactive PowerPoint slide viewer).
 */
export default function LessonPreviewRenderer({
  courseTitle,
  moduleTitle,
  title,
  description,
  estimatedMinutes = 30,
  learningObjectives = [],
  content = '',
  slides = [],
  pptxDownloadUrl = null,
  status = 'published',
  isTeacherPreview = false,
  aiModel = null
}) {
  const [slideIdx, setSlideIdx] = useState(0);
  const safeSlides = Array.isArray(slides) ? slides : [];
  const activeSlide = safeSlides[Math.min(slideIdx, Math.max(0, safeSlides.length - 1))];

  return (
    <div className="bg-white rounded-2xl border border-slate-200 shadow-xs p-5 sm:p-7 space-y-6">
      {/* Header */}
      <div className="border-b border-slate-100 pb-5 space-y-2.5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2 text-xs font-semibold text-teal-700">
            <BookOpen className="w-3.5 h-3.5" />
            <span>{courseTitle || 'Course'}</span>
            {moduleTitle && (
              <>
                <span className="text-slate-300">/</span>
                <span className="text-slate-600">{moduleTitle}</span>
              </>
            )}
          </div>
          <div className="flex items-center gap-2">
            {status === 'draft' && (
              <span className="px-2.5 py-0.5 rounded-full text-[11px] font-semibold bg-amber-50 text-amber-800 border border-amber-200">
                Draft — Not visible to students
              </span>
            )}
            {aiModel && (
              <span className="px-2.5 py-0.5 rounded-full text-[11px] font-semibold bg-teal-50 text-teal-800 border border-teal-200">
                Local AI ({aiModel})
              </span>
            )}
          </div>
        </div>

        <h2 className="font-heading font-bold text-xl sm:text-2xl text-slate-900 leading-snug">
          {title || 'Untitled Lesson'}
        </h2>

        <div className="flex flex-wrap items-center gap-4 text-xs text-slate-500">
          <span className="flex items-center gap-1.5">
            <Clock className="w-3.5 h-3.5 text-slate-400" />
            <span>{estimatedMinutes || 30} min estimated study</span>
          </span>
          {safeSlides.length > 0 && (
            <span className="flex items-center gap-1.5 text-teal-700 font-medium">
              <Presentation className="w-3.5 h-3.5" />
              <span>{safeSlides.length} Presentation Slides</span>
            </span>
          )}
        </div>
      </div>

      {/* Overview */}
      {description && (
        <p className="text-sm text-slate-700 bg-slate-50 border border-slate-200/80 rounded-xl p-4 leading-relaxed">
          {description}
        </p>
      )}

      {/* Learning Objectives */}
      {Array.isArray(learningObjectives) && learningObjectives.length > 0 && (
        <div className="bg-teal-50/60 border border-teal-200/80 rounded-xl p-4 space-y-2">
          <h4 className="font-heading font-bold text-xs text-teal-900 flex items-center gap-1.5">
            <Sparkles className="w-4 h-4 text-teal-600" />
            <span>Learning Objectives</span>
          </h4>
          <ul className="list-disc pl-5 text-xs text-teal-950 space-y-1">
            {learningObjectives.map((obj, idx) => (
              <li key={idx} className="leading-relaxed">{obj}</li>
            ))}
          </ul>
        </div>
      )}

      {/* Interactive PowerPoint-style Slide Deck Viewer */}
      {safeSlides.length > 0 && activeSlide && (
        <div className="border border-slate-200 rounded-2xl overflow-hidden bg-slate-50">
          <div className="px-4 py-2.5 bg-white border-b border-slate-200 flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2 text-xs font-bold text-slate-800">
              <Presentation className="w-4 h-4 text-teal-600" />
              <span>Lesson Slide Deck</span>
              <span className="text-[11px] font-mono text-slate-500 tabular-nums">
                Slide {slideIdx + 1} / {safeSlides.length}
              </span>
            </div>
            <div className="flex items-center gap-2">
              {pptxDownloadUrl && (
                <a
                  href={withAuthToken(pptxDownloadUrl)}
                  download
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-teal-600 hover:bg-teal-700 text-white text-[11px] font-semibold transition-colors cursor-pointer"
                >
                  <Download className="w-3.5 h-3.5" />
                  <span>Download .pptx</span>
                </a>
              )}
              <div className="flex items-center gap-1">
                <button
                  type="button"
                  onClick={() => setSlideIdx((p) => Math.max(0, p - 1))}
                  disabled={slideIdx === 0}
                  className="p-1.5 rounded-lg border border-slate-200 bg-white hover:bg-slate-100 disabled:opacity-40 cursor-pointer"
                  aria-label="Previous slide"
                >
                  <ChevronLeft className="w-4 h-4 text-slate-700" />
                </button>
                <button
                  type="button"
                  onClick={() => setSlideIdx((p) => Math.min(safeSlides.length - 1, p + 1))}
                  disabled={slideIdx >= safeSlides.length - 1}
                  className="p-1.5 rounded-lg border border-slate-200 bg-white hover:bg-slate-100 disabled:opacity-40 cursor-pointer"
                  aria-label="Next slide"
                >
                  <ChevronRight className="w-4 h-4 text-slate-700" />
                </button>
              </div>
            </div>
          </div>

          {/* 16:9 Slide Frame */}
          <div className="p-4 sm:p-6">
            <div className="bg-white rounded-xl border border-slate-200 shadow-xs p-5 sm:p-7 min-h-[240px] flex flex-col justify-between gap-5">
              <div className="flex items-start gap-3">
                <span className="w-8 h-8 rounded-full bg-teal-50 text-teal-800 font-mono font-bold text-xs flex items-center justify-center shrink-0">
                  {String(slideIdx + 1).padStart(2, '0')}
                </span>
                <h4 className="font-heading font-bold text-lg text-slate-900 leading-snug">
                  {activeSlide.title}
                </h4>
              </div>

              <div className={`grid gap-4 ${activeSlide.key_takeaway ? 'grid-cols-1 md:grid-cols-3' : 'grid-cols-1'}`}>
                <div className={`${activeSlide.key_takeaway ? 'md:col-span-2' : ''} bg-slate-50 rounded-xl p-4 border border-slate-100`}>
                  <ul className="list-disc pl-5 space-y-2 text-xs sm:text-sm text-slate-700 leading-relaxed">
                    {(activeSlide.bullets || []).map((b, bIdx) => (
                      <li key={bIdx}>{b}</li>
                    ))}
                  </ul>
                </div>
                {activeSlide.key_takeaway && (
                  <div className="bg-teal-50/70 rounded-xl p-4 border border-teal-200/70 space-y-1.5">
                    <span className="text-[10px] font-bold uppercase tracking-wider text-teal-800 block">
                      Key Takeaway
                    </span>
                    <p className="text-xs text-slate-800 leading-relaxed">
                      {activeSlide.key_takeaway}
                    </p>
                  </div>
                )}
              </div>

              {isTeacherPreview && activeSlide.speaker_notes && (
                <div className="pt-3 border-t border-slate-100 text-[11px] text-slate-500">
                  <span className="font-semibold text-slate-700">Speaker Notes: </span>
                  {activeSlide.speaker_notes}
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      {/* Structured Lesson Reading Body */}
      <div className="bg-slate-50/60 border border-slate-200/70 rounded-xl p-5 sm:p-6">
        <FormattedLessonBody content={content} />
      </div>

      {/* Simulated Student Footer when Teacher is Previewing */}
      {isTeacherPreview && (
        <div className="pt-4 border-t border-slate-100 flex items-center justify-between gap-3">
          <span className="text-xs text-slate-500">
            Student view preview — completion button activates once published.
          </span>
          <span className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-slate-100 text-slate-600 text-xs font-semibold">
            <CheckCircle2 className="w-4 h-4 text-teal-600" />
            <span>Mark Lesson Complete</span>
          </span>
        </div>
      )}
    </div>
  );
}
