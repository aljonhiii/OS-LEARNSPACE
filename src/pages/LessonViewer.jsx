import React, { useState, useEffect } from 'react';
import {
  ArrowLeft, ArrowRight, CheckCircle2, FileText, Eye, Download, Lock, Presentation
} from 'lucide-react';
import LessonPreviewRenderer from '../components/common/LessonPreviewRenderer';
import PdfPreviewModal, { withAuthToken } from '../components/common/PdfPreviewModal';
import { useRealtime } from '../context/RealtimeContext';

export default function LessonViewer({ lessonId = 1, onBack, onComplete, onOpenLesson }) {
  const { enqueueAchievements } = useRealtime();
  const [lesson, setLesson] = useState(null);
  const [completed, setCompleted] = useState(false);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [previewDoc, setPreviewDoc] = useState(null);

  useEffect(() => {
    let mounted = true;
    async function loadLesson() {
      setLoading(true);
      try {
        const token = localStorage.getItem('learnspace_token');
        const res = await fetch(`/api/lessons/${lessonId}`, {
          headers: { Authorization: `Bearer ${token}` }
        });
        if (res.ok && mounted) {
          const data = await res.json();
          setLesson(data);
          setCompleted(Boolean(data.isCompleted));
        }
      } catch (err) {
        console.error('Failed to load lesson:', err);
      } finally {
        if (mounted) setLoading(false);
      }
    }
    loadLesson();
    return () => { mounted = false; };
  }, [lessonId]);

  const handleMarkComplete = async () => {
    setSaving(true);
    try {
      const token = localStorage.getItem('learnspace_token');
      const res = await fetch(`/api/lessons/${lessonId}/complete`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${token}` }
      });
      if (res.ok) {
        const data = await res.json().catch(() => ({}));
        setCompleted(true);
        if (Array.isArray(data.newlyUnlocked) && data.newlyUnlocked.length > 0) {
          enqueueAchievements(data.newlyUnlocked);
        }
        if (onComplete) onComplete();
      }
    } catch (err) {
      console.error('Error completing lesson:', err);
    } finally {
      setSaving(false);
    }
  };

  if (loading) {
    return (
      <div className="bg-white rounded-2xl p-10 border border-slate-200 text-center text-xs text-slate-400">
        Loading lesson…
      </div>
    );
  }

  if (!lesson) {
    return (
      <div className="bg-white rounded-2xl p-10 border border-slate-200 text-center text-xs text-slate-500">
        Lesson not found or access restricted.{' '}
        <button type="button" onClick={onBack} className="text-blue-600 underline cursor-pointer">
          Return
        </button>
      </div>
    );
  }

  // Find attached PPTX material download URL if present
  const pptxMaterial = (lesson.materials || []).find((m) => String(m.file_type).toLowerCase() === 'pptx');

  return (
    <div className="space-y-6 max-w-4xl mx-auto">
      {/* Top Bar */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <button
          type="button"
          onClick={onBack}
          className="flex items-center gap-1.5 text-xs font-semibold text-slate-600 hover:text-blue-600 cursor-pointer"
        >
          <ArrowLeft className="w-4 h-4" />
          <span>Back to Course</span>
        </button>

        <div className="flex items-center gap-2">
          {completed ? (
            <span className="flex items-center gap-1.5 bg-emerald-50 text-emerald-700 border border-emerald-200 text-xs font-bold px-3.5 py-1.5 rounded-full">
              <CheckCircle2 className="w-4 h-4" />
              <span>Completed</span>
            </span>
          ) : (
            <button
              type="button"
              onClick={handleMarkComplete}
              disabled={saving}
              className="bg-blue-600 hover:bg-blue-700 text-white text-xs font-semibold px-4 py-1.5 rounded-full flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
            >
              <CheckCircle2 className="w-3.5 h-3.5" />
              <span>{saving ? 'Saving…' : 'Mark as completed'}</span>
            </button>
          )}
        </div>
      </div>

      {/* Rendered Lesson Content + Objectives + Interactive Slides */}
      <LessonPreviewRenderer
        courseTitle={lesson.course_title}
        moduleTitle={lesson.module_title}
        title={lesson.title}
        description={lesson.description}
        estimatedMinutes={lesson.estimated_minutes}
        learningObjectives={lesson.learning_objectives || []}
        content={lesson.content}
        slides={lesson.presentation_slides || []}
        pptxDownloadUrl={pptxMaterial?.allow_download ? pptxMaterial.download_url : null}
        status={lesson.status}
        isTeacherPreview={false}
        aiModel={lesson.ai_model}
      />

      {/* Attached Lesson & Module Learning Materials */}
      {((lesson.materials && lesson.materials.length > 0) || lesson.module_document_url) && (
        <div className="bg-white rounded-2xl border border-slate-200 p-5 space-y-3">
          <h3 className="font-heading font-bold text-sm text-slate-900">Lesson Learning Materials</h3>
          <div className="space-y-2">
            {lesson.module_document_url && (
              <div className="p-3 rounded-xl border border-slate-200 bg-slate-50/60 flex items-center justify-between gap-3 text-xs">
                <div className="flex items-center gap-2.5 min-w-0">
                  <FileText className="w-4 h-4 text-rose-600 shrink-0" />
                  <span className="font-semibold text-slate-800 truncate">
                    Module Packet: {lesson.module_document_name || lesson.module_document_title || 'Module PDF'}
                  </span>
                </div>
                <button
                  type="button"
                  onClick={() => setPreviewDoc({
                    title: lesson.module_document_title || lesson.module_title,
                    previewUrl: lesson.module_document_url,
                    downloadUrl: `${lesson.module_document_url}?download=1`,
                    fileType: 'pdf',
                    allowDownload: true
                  })}
                  className="px-3 py-1 rounded-lg bg-white border border-slate-200 hover:border-blue-400 text-blue-700 font-semibold flex items-center gap-1 cursor-pointer shrink-0"
                >
                  <Eye className="w-3.5 h-3.5" />
                  <span>Preview PDF</span>
                </button>
              </div>
            )}

            {(lesson.materials || []).map((mat) => (
              <div key={mat.id} className="p-3 rounded-xl border border-slate-200 flex items-center justify-between gap-3 text-xs">
                <div className="flex items-center gap-2.5 min-w-0">
                  {mat.file_type === 'pptx' ? (
                    <Presentation className="w-4 h-4 text-amber-600 shrink-0" />
                  ) : (
                    <FileText className="w-4 h-4 text-rose-600 shrink-0" />
                  )}
                  <div className="min-w-0">
                    <p className="font-semibold text-slate-900 truncate">{mat.title}</p>
                    <p className="text-[11px] text-slate-400 truncate">{mat.original_filename || mat.file_type}</p>
                  </div>
                </div>
                <div className="flex items-center gap-1.5 shrink-0">
                  <button
                    type="button"
                    onClick={() => setPreviewDoc({
                      title: mat.title,
                      subtitle: mat.original_filename,
                      previewUrl: mat.preview_url,
                      downloadUrl: mat.download_url,
                      fileType: mat.file_type,
                      allowDownload: Boolean(mat.allow_download)
                    })}
                    className="px-3 py-1 rounded-lg bg-blue-50 hover:bg-blue-100 text-blue-700 font-semibold flex items-center gap-1 cursor-pointer"
                  >
                    <Eye className="w-3.5 h-3.5" />
                    <span>Preview</span>
                  </button>
                  {mat.allow_download && mat.download_url ? (
                    <a
                      href={withAuthToken(mat.download_url)}
                      download
                      className="p-1.5 text-slate-500 hover:text-teal-700 hover:bg-teal-50 rounded-lg cursor-pointer"
                      aria-label={`Download ${mat.title}`}
                    >
                      <Download className="w-4 h-4" />
                    </a>
                  ) : (
                    <span className="p-1.5 text-slate-400" title="View only — download disabled">
                      <Lock className="w-3.5 h-3.5" />
                    </span>
                  )}
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Prev / Next Lesson Navigation */}
      <div className="flex items-center justify-between gap-3 pt-2">
        {lesson.prevLesson && onOpenLesson ? (
          <button
            type="button"
            onClick={() => onOpenLesson(lesson.prevLesson.id)}
            className="px-4 py-2 rounded-xl bg-white border border-slate-200 hover:border-blue-400 text-xs font-semibold text-slate-700 flex items-center gap-1.5 cursor-pointer"
          >
            <ArrowLeft className="w-3.5 h-3.5" />
            <span className="truncate max-w-[200px]">{lesson.prevLesson.title}</span>
          </button>
        ) : <div />}

        {lesson.nextLesson && onOpenLesson && (
          <button
            type="button"
            onClick={() => onOpenLesson(lesson.nextLesson.id)}
            className="px-4 py-2 rounded-xl bg-blue-600 hover:bg-blue-700 text-xs font-semibold text-white flex items-center gap-1.5 cursor-pointer"
          >
            <span className="truncate max-w-[200px]">{lesson.nextLesson.title}</span>
            <ArrowRight className="w-3.5 h-3.5" />
          </button>
        )}
      </div>

      <PdfPreviewModal
        isOpen={Boolean(previewDoc)}
        onClose={() => setPreviewDoc(null)}
        title={previewDoc?.title}
        subtitle={previewDoc?.subtitle}
        previewUrl={previewDoc?.previewUrl}
        downloadUrl={previewDoc?.downloadUrl}
        fileType={previewDoc?.fileType}
        allowDownload={previewDoc?.allowDownload ?? true}
      />
    </div>
  );
}
