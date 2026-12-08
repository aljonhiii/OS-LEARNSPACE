import React, { useState, useEffect, useCallback, useRef } from 'react';
import {
  X, Download, ExternalLink, FileText, Presentation, Lock,
  ChevronLeft, ChevronRight, Maximize2, Minimize2, StickyNote,
  Loader2, AlertCircle, Image as ImageIcon, Layers
} from 'lucide-react';

/**
 * Builds an authenticated preview/download URL for internal `/api/files/...` endpoints
 * so browser `<iframe>`, `<img>`, and `<a download>` work cleanly with JWT auth.
 */
export function withAuthToken(url) {
  if (!url) return '';
  if (url.startsWith('blob:') || url.startsWith('data:')) return url;
  if (!url.startsWith('/api/files/')) return url;
  const token = localStorage.getItem('learnspace_token');
  if (!token) return url;
  const sep = url.includes('?') ? '&' : '?';
  return `${url}${sep}token=${encodeURIComponent(token)}`;
}

/**
 * Maps an internal `/api/files/...` URL to its matching OOXML slide parser endpoint.
 */
function resolvePptxSlidesEndpoint(previewUrl) {
  if (!previewUrl || typeof previewUrl !== 'string') return null;
  const clean = previewUrl.split('?')[0];
  if (clean.startsWith('/api/files/pptx-slides/')) return previewUrl;
  const match = clean.match(/^\/api\/files\/(material|presentation|assignment|submission)\/(.+)$/);
  if (!match) return null;
  return `/api/files/pptx-slides/${match[1]}/${match[2]}`;
}

export default function PdfPreviewModal({
  isOpen,
  onClose,
  title,
  subtitle,
  previewUrl,
  downloadUrl,
  fileType = 'pdf',
  allowDownload = true,
  initialSlides = null
}) {
  const [slides, setSlides] = useState([]);
  const [deckTitle, setDeckTitle] = useState('');
  const [currentSlideIdx, setCurrentSlideIdx] = useState(0);
  const [pptxLoading, setPptxLoading] = useState(false);
  const [pptxError, setPptxError] = useState(null);
  const [showNotes, setShowNotes] = useState(false);
  const [isFullscreen, setIsFullscreen] = useState(false);
  const stageContainerRef = useRef(null);

  const lowerType = String(fileType || '').toLowerCase();
  const lowerUrl = String(previewUrl || '').toLowerCase();
  const lowerTitle = String(title || '').toLowerCase();

  const isPptx =
    Boolean(initialSlides?.length) ||
    lowerType === 'pptx' ||
    lowerType === 'ppt' ||
    lowerUrl.includes('.pptx') ||
    lowerTitle.endsWith('.pptx');

  const isImage =
    !isPptx &&
    (['png', 'jpg', 'jpeg', 'webp', 'gif', 'image'].includes(lowerType) ||
      /\.(png|jpe?g|webp|gif)(\?|$)/i.test(lowerUrl) ||
      /\.(png|jpe?g|webp|gif)$/i.test(lowerTitle));

  const isPdf =
    !isPptx &&
    !isImage &&
    (lowerType === 'pdf' ||
      lowerUrl.includes('.pdf') ||
      lowerUrl.startsWith('blob:'));

  const resolvedPreview = withAuthToken(previewUrl);
  const resolvedDownload = downloadUrl ? withAuthToken(downloadUrl) : null;

  // Load slides for PPTX preview
  useEffect(() => {
    if (!isOpen || !isPptx) return;
    let cancelled = false;
    setCurrentSlideIdx(0);
    setPptxError(null);
    setShowNotes(false);

    if (Array.isArray(initialSlides) && initialSlides.length > 0) {
      setSlides(
        initialSlides.map((s, idx) => ({
          slideNumber: s.slideNumber || idx + 1,
          isTitleSlide: Boolean(s.isTitleSlide),
          title: s.title || `Slide ${idx + 1}`,
          subtitle: s.subtitle || '',
          bullets: (s.bullets || []).map((b) =>
            typeof b === 'string' ? { text: b, level: 0, isBullet: true } : b
          ),
          takeaway: s.takeaway || s.key_takeaway || '',
          tables: s.tables || [],
          images: s.images || [],
          notes: s.notes || s.speaker_notes || ''
        }))
      );
      setDeckTitle(title || 'Presentation Preview');
      setPptxLoading(false);
      return;
    }

    const endpoint = resolvePptxSlidesEndpoint(previewUrl);
    if (!endpoint) {
      setSlides([]);
      setPptxError('Inline preview is available for uploaded or generated .pptx files.');
      return;
    }

    async function loadSlides() {
      setPptxLoading(true);
      try {
        const token = localStorage.getItem('learnspace_token');
        const res = await fetch(endpoint, {
          headers: token ? { Authorization: `Bearer ${token}` } : {}
        });
        const data = await res.json().catch(() => ({}));
        if (cancelled) return;
        if (!res.ok) {
          setPptxError(data.error || 'Could not parse slides from this presentation.');
          setSlides([]);
        } else {
          setSlides(Array.isArray(data.slides) ? data.slides : []);
          setDeckTitle(data.deckTitle || title || 'Presentation');
        }
      } catch (err) {
        if (!cancelled) {
          console.error('PPTX preview fetch failed:', err);
          setPptxError('Network error while loading presentation slides.');
        }
      } finally {
        if (!cancelled) setPptxLoading(false);
      }
    }

    loadSlides();
    return () => {
      cancelled = true;
    };
  }, [isOpen, isPptx, previewUrl, initialSlides, title]);

  const goPrev = useCallback(() => {
    setCurrentSlideIdx((i) => Math.max(0, i - 1));
  }, []);

  const goNext = useCallback(() => {
    setCurrentSlideIdx((i) => Math.min(Math.max(0, slides.length - 1), i + 1));
  }, [slides.length]);

  // Keyboard navigation for modal & slide deck
  useEffect(() => {
    if (!isOpen) return;
    const onKeyDown = (e) => {
      if (e.key === 'Escape') {
        if (document.fullscreenElement) {
          document.exitFullscreen().catch(() => {});
        } else {
          onClose();
        }
      } else if (isPptx && slides.length > 0) {
        if (e.key === 'ArrowRight' || e.key === 'PageDown' || e.key === ' ') {
          e.preventDefault();
          goNext();
        } else if (e.key === 'ArrowLeft' || e.key === 'PageUp') {
          e.preventDefault();
          goPrev();
        }
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [isOpen, isPptx, slides.length, goNext, goPrev, onClose]);

  useEffect(() => {
    const onFsChange = () => setIsFullscreen(Boolean(document.fullscreenElement));
    document.addEventListener('fullscreenchange', onFsChange);
    return () => document.removeEventListener('fullscreenchange', onFsChange);
  }, []);

  const toggleFullscreen = async () => {
    try {
      if (!document.fullscreenElement && stageContainerRef.current) {
        await stageContainerRef.current.requestFullscreen();
      } else if (document.fullscreenElement) {
        await document.exitFullscreen();
      }
    } catch {
      // Fallback gracefully if browser blocks fullscreen
    }
  };

  if (!isOpen) return null;

  const activeSlide = slides[currentSlideIdx] || null;

  return (
    <div
      className="fixed inset-0 bg-slate-900/65 backdrop-blur-xs flex items-center justify-center p-2 sm:p-5 z-50"
      role="dialog"
      aria-modal="true"
      aria-label={`Preview ${title || 'Document'}`}
    >
      <div
        ref={stageContainerRef}
        className={`bg-white shadow-2xl border border-slate-200 flex flex-col overflow-hidden ${
          isFullscreen ? 'w-screen h-screen rounded-none' : 'rounded-2xl w-full max-w-6xl h-[90vh]'
        }`}
      >
        {/* Top Bar */}
        <div className="px-4 sm:px-5 py-3 border-b border-slate-200 bg-slate-50 flex items-center justify-between gap-3 shrink-0">
          <div className="flex items-center gap-3 min-w-0">
            <div
              className={`p-2 rounded-xl shrink-0 ${
                isPptx
                  ? 'bg-amber-50 text-amber-700'
                  : isImage
                  ? 'bg-blue-50 text-blue-600'
                  : 'bg-rose-50 text-rose-600'
              }`}
            >
              {isPptx ? (
                <Presentation className="w-5 h-5" />
              ) : isImage ? (
                <ImageIcon className="w-5 h-5" />
              ) : (
                <FileText className="w-5 h-5" />
              )}
            </div>
            <div className="min-w-0">
              <div className="flex items-center gap-2">
                <h3 className="font-heading font-bold text-sm sm:text-base text-slate-900 truncate">
                  {title || deckTitle || 'Document Preview'}
                </h3>
                {isPptx && slides.length > 0 && (
                  <span className="hidden sm:inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-amber-100 text-amber-800 text-[10px] font-bold shrink-0">
                    <Layers className="w-3 h-3" />
                    {slides.length} {slides.length === 1 ? 'Slide' : 'Slides'}
                  </span>
                )}
              </div>
              {subtitle && (
                <p className="text-[11px] text-slate-500 truncate mt-0.5">{subtitle}</p>
              )}
            </div>
          </div>

          <div className="flex items-center gap-1.5 sm:gap-2 shrink-0">
            {isPptx && slides.length > 0 && (
              <>
                <button
                  type="button"
                  onClick={() => setShowNotes((v) => !v)}
                  className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-xs font-semibold transition-colors cursor-pointer ${
                    showNotes
                      ? 'bg-amber-100 text-amber-900 border border-amber-200'
                      : 'bg-white border border-slate-200 text-slate-600 hover:bg-slate-100'
                  }`}
                  title="Toggle speaker notes"
                >
                  <StickyNote className="w-3.5 h-3.5" />
                  <span className="hidden md:inline">Notes</span>
                </button>
                <button
                  type="button"
                  onClick={toggleFullscreen}
                  className="p-2 text-slate-500 hover:text-slate-900 hover:bg-slate-200/70 rounded-lg transition-colors cursor-pointer"
                  aria-label={isFullscreen ? 'Exit fullscreen' : 'Present fullscreen'}
                  title={isFullscreen ? 'Exit fullscreen' : 'Present fullscreen'}
                >
                  {isFullscreen ? <Minimize2 className="w-4 h-4" /> : <Maximize2 className="w-4 h-4" />}
                </button>
              </>
            )}

            {allowDownload && resolvedDownload ? (
              <a
                href={resolvedDownload}
                download
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-blue-600 hover:bg-blue-700 text-white text-xs font-semibold transition-colors cursor-pointer"
              >
                <Download className="w-3.5 h-3.5" />
                <span className="hidden sm:inline">Download</span>
              </a>
            ) : !allowDownload ? (
              <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-slate-100 text-slate-600 text-[11px] font-semibold">
                <Lock className="w-3 h-3" />
                <span>View only</span>
              </span>
            ) : null}

            {resolvedPreview && isPdf && allowDownload && (
              <a
                href={resolvedPreview}
                target="_blank"
                rel="noreferrer"
                className="p-2 text-slate-500 hover:text-blue-600 hover:bg-slate-200/70 rounded-lg transition-colors cursor-pointer"
                aria-label="Open in new tab"
                title="Open in new tab"
              >
                <ExternalLink className="w-4 h-4" />
              </a>
            )}

            <button
              type="button"
              onClick={onClose}
              className="p-2 text-slate-500 hover:text-slate-900 hover:bg-slate-200/70 rounded-lg transition-colors cursor-pointer"
              aria-label="Close document preview"
            >
              <X className="w-5 h-5" />
            </button>
          </div>
        </div>

        {/* Viewer Body */}
        <div className="flex-1 bg-slate-100 overflow-hidden flex flex-col">
          {isPptx ? (
            pptxLoading ? (
              <div className="flex-1 flex flex-col items-center justify-center gap-3 text-slate-500">
                <Loader2 className="w-8 h-8 text-amber-600 animate-spin" />
                <p className="text-xs font-semibold">Parsing PowerPoint slides for inline preview...</p>
              </div>
            ) : pptxError || slides.length === 0 ? (
              <div className="flex-1 flex items-center justify-center p-8">
                <div className="bg-white rounded-2xl border border-slate-200 p-8 max-w-md w-full text-center space-y-4">
                  <div className="w-14 h-14 rounded-2xl bg-amber-50 text-amber-600 flex items-center justify-center mx-auto">
                    <AlertCircle className="w-7 h-7" />
                  </div>
                  <div>
                    <h4 className="font-heading font-bold text-base text-slate-900">{title}</h4>
                    <p className="text-xs text-slate-500 mt-1.5 leading-relaxed">
                      {pptxError || 'No readable text slides were found in this presentation.'}
                    </p>
                  </div>
                  {allowDownload && (resolvedDownload || resolvedPreview) && (
                    <a
                      href={resolvedDownload || resolvedPreview}
                      download
                      className="inline-flex items-center gap-2 px-4 py-2.5 bg-blue-600 hover:bg-blue-700 text-white text-xs font-semibold rounded-xl transition-colors cursor-pointer"
                    >
                      <Download className="w-4 h-4" />
                      <span>Download Presentation</span>
                    </a>
                  )}
                </div>
              </div>
            ) : (
              <div className="flex-1 flex min-h-0 overflow-hidden">
                {/* Left Slide Thumbnail Rail */}
                <aside className="hidden sm:flex w-48 lg:w-56 bg-slate-50 border-r border-slate-200 flex-col overflow-y-auto p-3 space-y-2.5 shrink-0">
                  {slides.map((sl, idx) => {
                    const active = idx === currentSlideIdx;
                    return (
                      <button
                        key={sl.slideNumber}
                        type="button"
                        onClick={() => setCurrentSlideIdx(idx)}
                        className={`w-full text-left rounded-xl p-2 transition-all cursor-pointer border ${
                          active
                            ? 'bg-blue-50/80 border-blue-500 ring-2 ring-blue-500/20 shadow-xs'
                            : 'bg-white border-slate-200 hover:border-slate-300'
                        }`}
                      >
                        <div className="flex items-center justify-between mb-1.5">
                          <span
                            className={`text-[10px] font-mono font-bold px-1.5 py-0.5 rounded ${
                              active ? 'bg-blue-600 text-white' : 'bg-slate-100 text-slate-500'
                            }`}
                          >
                            {String(sl.slideNumber).padStart(2, '0')}
                          </span>
                          {sl.notes && (
                            <StickyNote className="w-3 h-3 text-amber-500" title="Has speaker notes" />
                          )}
                        </div>
                        <div
                          className={`aspect-video rounded-lg p-2 flex flex-col justify-center overflow-hidden ${
                            sl.isTitleSlide
                              ? 'bg-gradient-to-br from-slate-900 to-blue-900 text-white'
                              : 'bg-white border border-slate-100 text-slate-800'
                          }`}
                        >
                          <p className="text-[10px] font-bold leading-tight line-clamp-2">
                            {sl.title}
                          </p>
                          {!sl.isTitleSlide && sl.bullets?.length > 0 && (
                            <p className="text-[8px] text-slate-400 mt-1 line-clamp-2">
                              • {sl.bullets[0].text}
                            </p>
                          )}
                        </div>
                      </button>
                    );
                  })}
                </aside>

                {/* Center 16:9 Stage + Controls */}
                <div className="flex-1 flex flex-col min-w-0 min-h-0 bg-slate-200/70">
                  <div className="flex-1 flex items-center justify-center p-3 sm:p-6 overflow-auto min-h-0">
                    {activeSlide && (
                      <div
                        className={`w-full max-w-4xl aspect-video rounded-2xl shadow-xl overflow-hidden flex flex-col transition-all border ${
                          activeSlide.isTitleSlide
                            ? 'bg-gradient-to-br from-slate-900 via-blue-950 to-indigo-950 text-white border-slate-800'
                            : 'bg-white text-slate-900 border-slate-200'
                        }`}
                      >
                        {activeSlide.isTitleSlide ? (
                          /* Hero Title Slide Layout */
                          <div className="flex-1 flex flex-col justify-between p-8 sm:p-12 relative">
                            <div className="flex items-center justify-between">
                              <span className="text-[11px] font-bold uppercase tracking-widest text-blue-300 bg-white/10 px-3 py-1 rounded-full">
                                LearnSpace Presentation Deck
                              </span>
                              <span className="text-xs font-mono text-slate-400">
                                Slide 1 / {slides.length}
                              </span>
                            </div>

                            <div className="space-y-4 my-auto">
                              <div className="w-14 h-1.5 rounded-full bg-amber-400" />
                              <h2 className="font-heading font-bold text-2xl sm:text-4xl leading-tight tracking-tight">
                                {activeSlide.title}
                              </h2>
                              {activeSlide.subtitle && (
                                <p className="text-sm sm:text-lg text-blue-100/90 max-w-2xl leading-relaxed">
                                  {activeSlide.subtitle}
                                </p>
                              )}
                              {activeSlide.bullets?.length > 0 && (
                                <div className="space-y-1.5 pt-2">
                                  {activeSlide.bullets.map((b, i) => (
                                    <p key={i} className="text-xs sm:text-sm text-blue-100/80">
                                      {b.text}
                                    </p>
                                  ))}
                                </div>
                              )}
                            </div>

                            <div className="flex items-center justify-between text-[11px] text-slate-400 border-t border-white/10 pt-3">
                              <span className="truncate">{deckTitle || title}</span>
                              <span>Use ← / → keys to navigate</span>
                            </div>
                          </div>
                        ) : (
                          /* Standard Content Slide Layout */
                          <div className="flex-1 flex flex-col min-h-0">
                            {/* Slide Top Accent Strip */}
                            <div className="h-1.5 bg-gradient-to-r from-blue-600 via-indigo-600 to-amber-500 shrink-0" />

                            {/* Slide Header */}
                            <div className="px-7 sm:px-10 pt-6 pb-3 border-b border-slate-100 flex items-start justify-between gap-4 shrink-0">
                              <div className="min-w-0">
                                <h2 className="font-heading font-bold text-lg sm:text-2xl text-slate-900 leading-snug">
                                  {activeSlide.title}
                                </h2>
                                {activeSlide.subtitle && (
                                  <p className="text-xs sm:text-sm text-slate-500 mt-1">
                                    {activeSlide.subtitle}
                                  </p>
                                )}
                              </div>
                              <span className="text-[11px] font-mono font-bold text-blue-700 bg-blue-50 border border-blue-100 px-2.5 py-1 rounded-lg shrink-0">
                                {activeSlide.slideNumber} / {slides.length}
                              </span>
                            </div>

                            {/* Slide Body Content */}
                            <div className="flex-1 px-7 sm:px-10 py-5 overflow-y-auto space-y-4">
                              {activeSlide.bullets?.length > 0 && (
                                <ul className="space-y-2.5">
                                  {activeSlide.bullets.map((b, i) => (
                                    <li
                                      key={i}
                                      style={{ paddingLeft: `${Math.min(b.level || 0, 3) * 18}px` }}
                                      className="flex items-start gap-3 text-xs sm:text-[15px] text-slate-700 leading-relaxed"
                                    >
                                      <span
                                        className={`mt-2 rounded-full shrink-0 ${
                                          (b.level || 0) > 0
                                            ? 'w-1.5 h-1.5 bg-slate-400'
                                            : 'w-2 h-2 bg-blue-600'
                                        }`}
                                      />
                                      <span>{b.text}</span>
                                    </li>
                                  ))}
                                </ul>
                              )}

                              {/* Tables rendered cleanly */}
                              {activeSlide.tables?.map((tbl, tIdx) => (
                                <div key={tIdx} className="overflow-x-auto rounded-xl border border-slate-200">
                                  <table className="w-full text-left border-collapse text-xs">
                                    <tbody>
                                      {tbl.map((row, rIdx) => (
                                        <tr
                                          key={rIdx}
                                          className={
                                            rIdx === 0
                                              ? 'bg-slate-900 text-white font-semibold'
                                              : rIdx % 2 === 0
                                              ? 'bg-slate-50'
                                              : 'bg-white'
                                          }
                                        >
                                          {row.map((cell, cIdx) => (
                                            <td
                                              key={cIdx}
                                              className="px-3 py-2 border-b border-slate-200/70"
                                            >
                                              {cell}
                                            </td>
                                          ))}
                                        </tr>
                                      ))}
                                    </tbody>
                                  </table>
                                </div>
                              ))}

                              {/* Embedded Slide Images */}
                              {activeSlide.images?.length > 0 && (
                                <div className="flex flex-wrap items-center justify-center gap-3 pt-1">
                                  {activeSlide.images.map((img, iIdx) => (
                                    <img
                                      key={iIdx}
                                      src={img.dataUrl}
                                      alt={img.name || `Slide graphic ${iIdx + 1}`}
                                      className="max-h-48 sm:max-h-56 rounded-xl border border-slate-200 object-contain bg-slate-50"
                                    />
                                  ))}
                                </div>
                              )}
                            </div>

                            {/* Key Takeaway Callout & Footer */}
                            <div className="px-7 sm:px-10 pb-4 pt-2 shrink-0 space-y-2.5">
                              {activeSlide.takeaway && (
                                <div className="px-4 py-2.5 rounded-xl bg-amber-50 border border-amber-200/80 text-xs text-amber-950">
                                  <span className="font-bold uppercase tracking-wider text-[10px] text-amber-700 mr-2">
                                    Key Takeaway:
                                  </span>
                                  <span>{activeSlide.takeaway}</span>
                                </div>
                              )}
                              <div className="flex items-center justify-between text-[10px] text-slate-400 border-t border-slate-100 pt-2">
                                <span className="truncate font-medium">{deckTitle || title}</span>
                                <span className="font-mono">
                                  Slide {activeSlide.slideNumber} of {slides.length}
                                </span>
                              </div>
                            </div>
                          </div>
                        )}
                      </div>
                    )}
                  </div>

                  {/* Collapsible Speaker Notes Drawer */}
                  {showNotes && (
                    <div className="bg-amber-50/95 border-t border-amber-200 px-5 py-3 shrink-0 max-h-32 overflow-y-auto">
                      <div className="flex items-center justify-between mb-1">
                        <span className="text-[10px] font-bold uppercase tracking-wider text-amber-800 flex items-center gap-1.5">
                          <StickyNote className="w-3.5 h-3.5" />
                          Speaker Notes — Slide {currentSlideIdx + 1}
                        </span>
                        <button
                          type="button"
                          onClick={() => setShowNotes(false)}
                          className="text-amber-700 hover:text-amber-950 text-[11px] font-semibold cursor-pointer"
                        >
                          Hide
                        </button>
                      </div>
                      <p className="text-xs text-amber-950 leading-relaxed whitespace-pre-wrap">
                        {activeSlide?.notes || 'No speaker notes attached to this slide.'}
                      </p>
                    </div>
                  )}

                  {/* Bottom Slide Navigation Bar */}
                  <div className="bg-white border-t border-slate-200 px-4 py-2.5 flex items-center justify-between gap-3 shrink-0">
                    <button
                      type="button"
                      onClick={goPrev}
                      disabled={currentSlideIdx === 0}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-slate-100 hover:bg-slate-200 disabled:opacity-40 text-slate-700 text-xs font-semibold transition-colors cursor-pointer disabled:cursor-not-allowed"
                    >
                      <ChevronLeft className="w-4 h-4" />
                      <span>Previous</span>
                    </button>

                    <div className="flex items-center gap-2">
                      <span className="text-xs font-mono font-bold text-slate-700">
                        Slide {currentSlideIdx + 1} / {slides.length}
                      </span>
                      <div className="hidden md:flex items-center gap-1 ml-2">
                        {slides.slice(0, 15).map((sl, idx) => (
                          <button
                            key={sl.slideNumber}
                            type="button"
                            onClick={() => setCurrentSlideIdx(idx)}
                            aria-label={`Go to slide ${idx + 1}`}
                            className={`h-1.5 rounded-full transition-all cursor-pointer ${
                              idx === currentSlideIdx
                                ? 'w-5 bg-blue-600'
                                : 'w-1.5 bg-slate-300 hover:bg-slate-400'
                            }`}
                          />
                        ))}
                      </div>
                    </div>

                    <button
                      type="button"
                      onClick={goNext}
                      disabled={currentSlideIdx >= slides.length - 1}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-blue-600 hover:bg-blue-700 disabled:opacity-40 text-white text-xs font-semibold transition-colors cursor-pointer disabled:cursor-not-allowed"
                    >
                      <span>Next</span>
                      <ChevronRight className="w-4 h-4" />
                    </button>
                  </div>
                </div>
              </div>
            )
          ) : isImage && resolvedPreview ? (
            <div className="flex-1 flex items-center justify-center p-6 overflow-auto bg-slate-900/5">
              <img
                src={resolvedPreview}
                alt={title || 'Image preview'}
                className="max-w-full max-h-full object-contain rounded-xl shadow-lg bg-white"
              />
            </div>
          ) : isPdf && resolvedPreview ? (
            <iframe
              src={`${resolvedPreview}${allowDownload ? '' : '#toolbar=0&navpanes=0'}`}
              title={title || 'PDF Preview'}
              className="w-full h-full border-0 bg-white"
            />
          ) : (
            <div className="flex-1 flex items-center justify-center p-8">
              <div className="bg-white rounded-2xl border border-slate-200 p-8 max-w-md w-full text-center space-y-4">
                <div className="w-14 h-14 rounded-2xl bg-amber-50 text-amber-600 flex items-center justify-center mx-auto">
                  <FileText className="w-7 h-7" />
                </div>
                <div>
                  <h4 className="font-heading font-bold text-base text-slate-900">{title}</h4>
                  <p className="text-xs text-slate-500 mt-1.5 leading-relaxed">
                    This file format cannot be rendered inline in the browser. Use the button below to open or download it.
                  </p>
                </div>
                {allowDownload && (resolvedDownload || resolvedPreview) && (
                  <a
                    href={resolvedDownload || resolvedPreview}
                    target="_blank"
                    rel="noreferrer"
                    className="inline-flex items-center gap-2 px-4 py-2.5 bg-blue-600 hover:bg-blue-700 text-white text-xs font-semibold rounded-xl transition-colors cursor-pointer"
                  >
                    <Download className="w-4 h-4" />
                    <span>Download File</span>
                  </a>
                )}
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
