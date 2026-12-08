import React, { useState, useEffect, useMemo, useCallback } from 'react';
import {
  BookOpen, Plus, Clock, Trash2, CheckCircle, X, ExternalLink, Layers,
  Sparkles, Eye, Edit3, Upload, Presentation, Download, RefreshCw,
  AlertCircle, Cpu, FileText, Send
} from 'lucide-react';
import LessonPreviewRenderer from '../../components/common/LessonPreviewRenderer';
import PdfPreviewModal, { withAuthToken } from '../../components/common/PdfPreviewModal';

const DURATION_PRESETS = [15, 20, 30, 45, 60];

export default function TeacherLessons({ onOpenLesson }) {
  const [courses, setCourses] = useState([]);
  const [selectedCourseId, setSelectedCourseId] = useState('');
  const [modules, setModules] = useState([]);
  const [selectedModuleId, setSelectedModuleId] = useState('');
  const [loading, setLoading] = useState(true);

  // Local Ollama AI status
  const [ollamaStatus, setOllamaStatus] = useState({ available: false, models: [], defaultModel: null, checked: false });
  const [selectedModel, setSelectedModel] = useState('');

  // Lesson Studio Modal State (supports Create, Edit, Preview, and Local Ollama AI Generator!)
  const [modalOpen, setModalOpen] = useState(false);
  const [editingLesson, setEditingLesson] = useState(null);
  const [modalTab, setModalTab] = useState('builder'); // 'ai' | 'builder' | 'slides' | 'preview'

  // Lesson Fields
  const [title, setTitle] = useState('');
  const [description, setDescription] = useState('');
  const [content, setContent] = useState('');
  const [estimatedMinutes, setEstimatedMinutes] = useState(30);
  const [objectivesText, setObjectivesText] = useState('');
  const [slides, setSlides] = useState([]);
  const [generatedPptx, setGeneratedPptx] = useState(null);
  const [pptxPreviewOpen, setPptxPreviewOpen] = useState(false);
  const [attachPptxOnSave, setAttachPptxOnSave] = useState(true);
  const [aiMeta, setAiMeta] = useState({ aiGenerated: false, aiModel: null, sourceName: null, presentationReason: '' });

  // AI Generator Inputs
  const [aiFile, setAiFile] = useState(null);
  const [aiRawText, setAiRawText] = useState('');
  const [aiIncludeSlides, setAiIncludeSlides] = useState(true);
  const [aiGuidance, setAiGuidance] = useState('');
  const [aiGenerating, setAiGenerating] = useState(false);
  const [aiStageText, setAiStageText] = useState('');
  const [aiProgressPct, setAiProgressPct] = useState(0);
  const [aiDiagnostics, setAiDiagnostics] = useState(null);
  const [aiError, setAiError] = useState('');
  const [rebuildingPptx, setRebuildingPptx] = useState(false);

  // Quick Standalone Student Preview Modal for existing lessons
  const [quickPreviewLesson, setQuickPreviewLesson] = useState(null);

  const [submitting, setSubmitting] = useState(false);
  const [toast, setToast] = useState(null);

  const showToast = (type, text) => {
    setToast({ type, text });
    setTimeout(() => setToast(null), 4000);
  };

  const lessons = useMemo(() => {
    if (!selectedModuleId || modules.length === 0) return [];
    const found = modules.find((m) => String(m.id) === String(selectedModuleId));
    return found?.lessons || [];
  }, [modules, selectedModuleId]);

  const currentCourse = useMemo(
    () => courses.find((c) => String(c.id) === String(selectedCourseId)) || courses[0],
    [courses, selectedCourseId]
  );

  const currentModule = useMemo(
    () => modules.find((m) => String(m.id) === String(selectedModuleId)) || modules[0],
    [modules, selectedModuleId]
  );

  const parsedObjectives = useMemo(
    () => objectivesText.split('\n').map((l) => l.trim()).filter(Boolean),
    [objectivesText]
  );

  // Load courses & inspect local Ollama models in parallel
  useEffect(() => {
    let isMounted = true;
    async function init() {
      try {
        const token = localStorage.getItem('learnspace_token');
        const [cRes, aiRes] = await Promise.all([
          fetch('/api/courses', { headers: { Authorization: `Bearer ${token}` } }),
          fetch('/api/ai/status', { headers: { Authorization: `Bearer ${token}` } })
        ]);
        if (!isMounted) return;
        if (cRes.ok) {
          const data = await cRes.json();
          setCourses(data);
          if (data.length > 0) setSelectedCourseId(String(data[0].id));
        }
        if (aiRes.ok) {
          const statusData = await aiRes.json();
          setOllamaStatus({ ...statusData, checked: true });
          if (statusData.defaultModel) setSelectedModel(statusData.defaultModel);
        }
      } catch (err) {
        console.error(err);
      } finally {
        if (isMounted) setLoading(false);
      }
    }
    init();
    return () => { isMounted = false; };
  }, []);

  const reloadCourseData = useCallback(async (courseId, keepModule = true) => {
    if (!courseId) return;
    try {
      const token = localStorage.getItem('learnspace_token');
      const res = await fetch(`/api/courses/${courseId}`, {
        headers: { Authorization: `Bearer ${token}` }
      });
      if (res.ok) {
        const data = await res.json();
        const mods = data.modules || [];
        setModules(mods);
        if (!keepModule) {
          setSelectedModuleId(mods.length > 0 ? String(mods[0].id) : '');
        }
      }
    } catch (err) {
      console.error(err);
    }
  }, []);

  useEffect(() => {
    if (selectedCourseId) reloadCourseData(selectedCourseId, false);
  }, [selectedCourseId, reloadCourseData]);

  const resetStudio = (initialTab = 'builder') => {
    setEditingLesson(null);
    setModalTab(initialTab);
    setTitle('');
    setDescription('');
    setContent('');
    setEstimatedMinutes(30);
    setObjectivesText('');
    setSlides([]);
    setGeneratedPptx(null);
    setAttachPptxOnSave(true);
    setAiMeta({ aiGenerated: false, aiModel: null, sourceName: null, presentationReason: '' });
    setAiFile(null);
    setAiRawText('');
    setAiGuidance('');
    setAiError('');
  };

  const openNewLessonStudio = (initialTab = 'builder') => {
    resetStudio(initialTab);
    setModalOpen(true);
  };

  const openEditLesson = (les) => {
    setEditingLesson(les);
    setModalTab('builder');
    setTitle(les.title || '');
    setDescription(les.description || '');
    setContent(les.content || '');
    setEstimatedMinutes(les.estimated_minutes || 30);
    setObjectivesText(Array.isArray(les.learning_objectives) ? les.learning_objectives.join('\n') : '');
    setSlides(Array.isArray(les.presentation_slides) ? les.presentation_slides : []);
    setGeneratedPptx(null);
    setAiMeta({
      aiGenerated: Boolean(les.ai_generated),
      aiModel: les.ai_model || null,
      sourceName: les.source_document_name || null,
      presentationReason: ''
    });
    setAiError('');
    setModalOpen(true);
  };

  // Run Local Ollama Lesson + Slide Generation (produces editable draft — NEVER auto-published!)
  const handleGenerateWithOllama = async (e) => {
    if (e) e.preventDefault();
    if (!aiFile && aiRawText.trim().length < 30) {
      setAiError('Upload a PDF/TXT/MD file or paste at least 30 characters of source text.');
      return;
    }

    setAiGenerating(true);
    setAiError('');
    setAiDiagnostics(null);
    setAiProgressPct(5);
    setAiStageText('Uploading document and initializing local extraction pipeline…');

    try {
      const token = localStorage.getItem('learnspace_token');
      const formData = new FormData();
      if (aiFile) formData.append('document', aiFile);
      if (aiRawText.trim()) formData.append('rawText', aiRawText.trim());
      if (selectedModel) formData.append('model', selectedModel);
      formData.append('includeSlides', String(aiIncludeSlides));
      formData.append('courseTitle', currentCourse?.title || 'LearnSpace LMS');
      if (aiGuidance.trim()) formData.append('customInstructions', aiGuidance.trim());

      const res = await fetch('/api/ai/generate-lesson?stream=1', {
        method: 'POST',
        headers: { Authorization: `Bearer ${token}` },
        body: formData
      });

      const contentType = res.headers.get('content-type') || '';
      let data = null;

      if (contentType.includes('application/x-ndjson') && res.body) {
        const reader = res.body.getReader();
        const decoder = new TextDecoder();
        let buffer = '';
        while (true) {
          const { value, done } = await reader.read();
          if (done) break;
          buffer += decoder.decode(value, { stream: true });
          const lines = buffer.split('\n');
          buffer = lines.pop() || '';
          for (const line of lines) {
            if (!line.trim()) continue;
            try {
              const evt = JSON.parse(line);
              if (evt.type === 'progress') {
                if (evt.message) setAiStageText(evt.message);
                if (typeof evt.percent === 'number') setAiProgressPct(evt.percent);
              } else if (evt.type === 'error') {
                setAiError(evt.error || 'Local Ollama generation failed.');
                return;
              } else if (evt.type === 'complete') {
                data = evt.data;
              }
            } catch {
              // ignore partial frame
            }
          }
        }
      } else {
        data = await res.json();
        if (!res.ok) {
          setAiError(data?.error || 'Local Ollama generation failed.');
          return;
        }
      }

      if (!data?.lesson) {
        setAiError('Generation ended without returning a lesson draft. Please retry.');
        return;
      }

      const gen = data.lesson;
      setTitle(gen.title || '');
      setDescription(gen.description || '');
      setContent(gen.content || '');
      setEstimatedMinutes(gen.estimated_minutes || 30);
      setObjectivesText((gen.learning_objectives || []).join('\n'));
      setSlides(gen.slides || []);
      setGeneratedPptx(data.presentation || null);
      setAttachPptxOnSave(Boolean(data.presentation));
      setAiDiagnostics({
        extraction: data.extraction || null,
        grounding: gen.grounding || null,
        telemetry: gen.telemetry || null
      });
      setAiMeta({
        aiGenerated: true,
        aiModel: gen.model,
        sourceName: data.sourceName,
        presentationReason: gen.presentation_reason || ''
      });

      showToast(
        'success',
        `Draft lesson generated with ${gen.model}${data.presentation ? ` (+ ${data.presentation.slideCount}-slide .pptx deck)` : ''}. Review and approve before publishing.`
      );
      setModalTab('preview');
    } catch (err) {
      console.error(err);
      setAiError('Network error while contacting local Ollama service. Ensure the backend and Ollama are running.');
    } finally {
      setAiGenerating(false);
      setAiStageText('');
      setAiProgressPct(0);
    }
  };

  // Rebuild .pptx file after teacher edits slides
  const handleRebuildPptx = async () => {
    if (slides.length === 0) return;
    setRebuildingPptx(true);
    try {
      const token = localStorage.getItem('learnspace_token');
      const res = await fetch('/api/ai/generate-pptx', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`
        },
        body: JSON.stringify({
          title: title || 'Lesson Presentation',
          description,
          courseTitle: currentCourse?.title || 'LearnSpace LMS',
          learning_objectives: parsedObjectives,
          slides,
          sourceName: aiMeta.sourceName || ''
        })
      });
      const data = await res.json();
      if (res.ok && data.presentation) {
        setGeneratedPptx(data.presentation);
        showToast('success', 'PowerPoint presentation (.pptx) rebuilt from your edited slides.');
      } else {
        showToast('error', data.error || 'Could not rebuild presentation.');
      }
    } catch (err) {
      console.error(err);
    } finally {
      setRebuildingPptx(false);
    }
  };

  // Save as Draft OR Approve & Publish Lesson
  const handleSaveLesson = async (targetStatus = 'published') => {
    if (!title.trim() || !selectedModuleId) {
      showToast('error', 'Target module and lesson title are required.');
      return;
    }
    setSubmitting(true);
    try {
      const token = localStorage.getItem('learnspace_token');
      const payload = {
        title: title.trim(),
        description: description.trim(),
        content: content.trim(),
        estimated_minutes: parseInt(estimatedMinutes, 10) || 30,
        status: targetStatus,
        learning_objectives: parsedObjectives,
        presentation_slides: slides,
        ai_generated: aiMeta.aiGenerated,
        ai_model: aiMeta.aiModel,
        source_document_name: aiMeta.sourceName,
        attachPresentation: !editingLesson && attachPptxOnSave && generatedPptx ? generatedPptx : null
      };

      const url = editingLesson
        ? `/api/courses/lessons/${editingLesson.id}`
        : `/api/courses/modules/${selectedModuleId}/lessons`;
      const method = editingLesson ? 'PATCH' : 'POST';

      const res = await fetch(url, {
        method,
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`
        },
        body: JSON.stringify(payload)
      });
      const data = await res.json();

      if (res.ok) {
        showToast(
          'success',
          targetStatus === 'draft'
            ? 'Lesson saved as draft (not yet visible to students).'
            : (editingLesson ? 'Lesson updated and published.' : 'Lesson approved and published.')
        );
        setModalOpen(false);
        reloadCourseData(selectedCourseId, true);
      } else {
        showToast('error', data.error || 'Could not save lesson.');
      }
    } catch (err) {
      console.error(err);
      showToast('error', 'Network error while saving lesson.');
    } finally {
      setSubmitting(false);
    }
  };

  const handlePublishDraft = async (les) => {
    try {
      const token = localStorage.getItem('learnspace_token');
      const res = await fetch(`/api/courses/lessons/${les.id}`, {
        method: 'PATCH',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`
        },
        body: JSON.stringify({ status: 'published' })
      });
      if (res.ok) {
        showToast('success', `"${les.title}" published to students.`);
        reloadCourseData(selectedCourseId, true);
      }
    } catch (err) {
      console.error(err);
    }
  };

  const handleDeleteLesson = async (les) => {
    if (!confirm(`Delete lesson "${les.title}"?`)) return;
    try {
      const token = localStorage.getItem('learnspace_token');
      const res = await fetch(`/api/courses/lessons/${les.id}`, {
        method: 'DELETE',
        headers: { Authorization: `Bearer ${token}` }
      });
      if (res.ok) {
        showToast('success', 'Lesson deleted.');
        reloadCourseData(selectedCourseId, true);
      }
    } catch (err) {
      console.error(err);
    }
  };

  const updateSlideField = (idx, field, value) => {
    setSlides((prev) => prev.map((sl, i) => (i === idx ? { ...sl, [field]: value } : sl)));
  };

  const removeSlide = (idx) => {
    setSlides((prev) => prev.filter((_, i) => i !== idx));
  };

  const addBlankSlide = () => {
    setSlides((prev) => [
      ...prev,
      { title: `New Topic Slide ${prev.length + 1}`, bullets: ['Key point 1', 'Key point 2'], key_takeaway: '', speaker_notes: '' }
    ]);
  };

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="bg-white rounded-2xl p-6 border border-slate-200/80 shadow-xs flex flex-col lg:flex-row lg:items-center justify-between gap-4">
        <div>
          <h1 className="font-heading font-bold text-xl text-slate-900">Lesson Management</h1>
          <p className="text-xs text-slate-500 mt-1 max-w-2xl">
            Author lessons, preview the exact student view before publishing, or upload PDF/text notes to generate structured lessons and PowerPoint slides using your local Ollama AI.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5 self-start lg:self-auto">
          <button
            type="button"
            onClick={() => openNewLessonStudio('ai')}
            disabled={modules.length === 0}
            className="bg-teal-600 hover:bg-teal-700 disabled:opacity-50 text-white text-xs font-semibold px-4 py-2.5 rounded-xl transition-colors flex items-center gap-1.5 cursor-pointer"
          >
            <Sparkles className="w-4 h-4" />
            <span>Generate with Local AI</span>
          </button>
          <button
            type="button"
            onClick={() => openNewLessonStudio('builder')}
            disabled={modules.length === 0}
            className="bg-blue-600 hover:bg-blue-700 disabled:opacity-50 text-white text-xs font-semibold px-4 py-2.5 rounded-xl transition-colors flex items-center gap-1.5 cursor-pointer"
          >
            <Plus className="w-4 h-4" />
            <span>New lesson</span>
          </button>
        </div>
      </div>

      {/* Ollama Status Strip */}
      <div className={`px-4 py-2.5 rounded-xl border text-xs flex flex-wrap items-center justify-between gap-2 ${
        ollamaStatus.available
          ? 'bg-teal-50/70 border-teal-200 text-teal-900'
          : 'bg-amber-50 border-amber-200 text-amber-900'
      }`}>
        <div className="flex items-center gap-2">
          <Cpu className="w-4 h-4 shrink-0" />
          {ollamaStatus.available ? (
            <span>
              <strong>Local Ollama Connected</strong> — Active model: <code className="font-mono font-bold">{selectedModel || ollamaStatus.defaultModel}</code> ({ollamaStatus.models.length} local model{ollamaStatus.models.length === 1 ? '' : 's'} detected)
            </span>
          ) : (
            <span>
              <strong>Local Ollama Offline</strong> — Start Ollama locally to enable AI lesson & PowerPoint generation. Manual lesson authoring remains fully available.
            </span>
          )}
        </div>
        {ollamaStatus.available && ollamaStatus.models.length > 1 && (
          <select
            value={selectedModel}
            onChange={(e) => setSelectedModel(e.target.value)}
            className="text-xs bg-white border border-teal-300 rounded-lg px-2 py-1 font-mono font-semibold text-teal-900"
            aria-label="Select Ollama model"
          >
            {ollamaStatus.models.map((m) => (
              <option key={m.name} value={m.name}>{m.name} {m.parameterSize ? `(${m.parameterSize})` : ''}</option>
            ))}
          </select>
        )}
      </div>

      {toast && (
        <div
          role="status"
          aria-live="polite"
          className={`p-3.5 rounded-xl text-xs flex items-center justify-between border ${
            toast.type === 'error'
              ? 'bg-rose-50 border-rose-200 text-rose-800'
              : 'bg-emerald-50 border-emerald-200 text-emerald-800'
          }`}
        >
          <div className="flex items-center gap-2">
            {toast.type === 'error' ? <AlertCircle className="w-4 h-4 shrink-0" /> : <CheckCircle className="w-4 h-4 shrink-0" />}
            <span className="font-medium">{toast.text}</span>
          </div>
          <button type="button" onClick={() => setToast(null)} className="cursor-pointer" aria-label="Dismiss">
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {/* Course & Module Filters */}
      <div className="bg-white rounded-2xl p-4 border border-slate-200/80 shadow-xs flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-3">
          <div className="flex items-center gap-2">
            <BookOpen className="w-4 h-4 text-blue-600 shrink-0" />
            <span className="text-xs font-semibold text-slate-500">Course:</span>
            <select
              value={selectedCourseId}
              onChange={(e) => setSelectedCourseId(e.target.value)}
              className="text-xs bg-slate-50 border border-slate-200 rounded-xl px-3 py-2 text-slate-800 font-semibold cursor-pointer"
            >
              {courses.map((c) => (
                <option key={c.id} value={c.id}>{c.course_code} — {c.title}</option>
              ))}
            </select>
          </div>

          <div className="flex items-center gap-2">
            <Layers className="w-4 h-4 text-slate-400 shrink-0" />
            <span className="text-xs font-semibold text-slate-500">Module:</span>
            <select
              value={selectedModuleId}
              onChange={(e) => setSelectedModuleId(e.target.value)}
              disabled={modules.length === 0}
              className="text-xs bg-slate-50 border border-slate-200 rounded-xl px-3 py-2 text-slate-800 font-semibold disabled:opacity-50 cursor-pointer"
            >
              {modules.length === 0 ? (
                <option value="">No modules in course</option>
              ) : (
                modules.map((m, idx) => (
                  <option key={m.id} value={m.id}>Module {idx + 1}: {m.title}</option>
                ))
              )}
            </select>
          </div>
        </div>

        <span className="text-xs font-semibold text-slate-500 tabular-nums">
          {lessons.length} lesson{lessons.length === 1 ? '' : 's'}
        </span>
      </div>

      {/* Lessons List */}
      <div className="space-y-3">
        {loading ? (
          <div className="bg-white rounded-2xl p-12 text-center text-xs text-slate-400 border border-slate-200/80">
            <div className="w-6 h-6 border-2 border-blue-600 border-t-transparent rounded-full animate-spin mx-auto mb-2" />
            Loading module lessons…
          </div>
        ) : lessons.length === 0 ? (
          <div className="bg-white rounded-2xl p-12 text-center text-slate-500 border border-slate-200/80 space-y-2">
            <BookOpen className="w-8 h-8 text-slate-300 mx-auto" />
            <p className="text-sm font-semibold text-slate-800">No lessons in this module yet</p>
            <p className="text-xs text-slate-500">Create a lesson manually or generate one from a PDF using local Ollama AI.</p>
          </div>
        ) : (
          lessons.map((les, idx) => (
            <div
              key={les.id}
              className="bg-white rounded-2xl p-5 border border-slate-200/80 shadow-xs flex flex-col lg:flex-row lg:items-center justify-between gap-4 hover:border-slate-300 transition-colors"
            >
              <div className="flex items-start gap-4 min-w-0">
                <div className="w-9 h-9 rounded-xl bg-blue-50 text-blue-700 font-mono font-bold text-xs flex items-center justify-center shrink-0">
                  {idx + 1}
                </div>
                <div className="min-w-0 space-y-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <h3 className="font-heading font-bold text-sm text-slate-900 truncate">
                      {les.title}
                    </h3>
                    <span className={`text-[10px] font-semibold px-2 py-0.5 rounded-full border ${
                      les.status === 'draft'
                        ? 'bg-amber-50 text-amber-800 border-amber-200'
                        : 'bg-emerald-50 text-emerald-700 border-emerald-200'
                    }`}>
                      {les.status === 'draft' ? 'Draft' : 'Published'}
                    </span>
                    {les.ai_generated ? (
                      <span className="text-[10px] font-semibold px-2 py-0.5 rounded-full bg-teal-50 text-teal-800 border border-teal-200">
                        AI-Assisted ({les.ai_model || 'Ollama'})
                      </span>
                    ) : null}
                    {Array.isArray(les.presentation_slides) && les.presentation_slides.length > 0 && (
                      <span className="text-[10px] font-semibold px-2 py-0.5 rounded-full bg-slate-100 text-slate-700 flex items-center gap-1">
                        <Presentation className="w-3 h-3 text-teal-600" />
                        {les.presentation_slides.length} slides
                      </span>
                    )}
                  </div>
                  <p className="text-xs text-slate-500 line-clamp-1">{les.description || 'No overview summary.'}</p>
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-2 shrink-0 self-end lg:self-center">
                <span className="flex items-center gap-1 text-xs text-slate-500 mr-1">
                  <Clock className="w-3.5 h-3.5" />
                  {les.estimated_minutes || 30}m
                </span>

                {les.status === 'draft' && (
                  <button
                    type="button"
                    onClick={() => handlePublishDraft(les)}
                    className="bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-semibold px-3 py-1.5 rounded-lg flex items-center gap-1 cursor-pointer"
                  >
                    <Send className="w-3 h-3" />
                    <span>Publish</span>
                  </button>
                )}

                <button
                  type="button"
                  onClick={() => setQuickPreviewLesson(les)}
                  className="bg-slate-50 hover:bg-slate-100 text-slate-700 border border-slate-200 text-xs font-semibold px-3 py-1.5 rounded-lg flex items-center gap-1 cursor-pointer"
                >
                  <Eye className="w-3.5 h-3.5 text-teal-600" />
                  <span>Preview</span>
                </button>

                <button
                  type="button"
                  onClick={() => openEditLesson(les)}
                  className="bg-blue-50 hover:bg-blue-100 text-blue-700 text-xs font-semibold px-3 py-1.5 rounded-lg flex items-center gap-1 cursor-pointer"
                >
                  <Edit3 className="w-3.5 h-3.5" />
                  <span>Edit</span>
                </button>

                {onOpenLesson && (
                  <button
                    type="button"
                    onClick={() => onOpenLesson(les.id)}
                    className="p-1.5 text-slate-500 hover:text-blue-600 hover:bg-blue-50 rounded-lg cursor-pointer"
                    title="Open full lesson viewer"
                    aria-label="Open full lesson viewer"
                  >
                    <ExternalLink className="w-4 h-4" />
                  </button>
                )}

                <button
                  type="button"
                  onClick={() => handleDeleteLesson(les)}
                  className="p-1.5 text-slate-400 hover:text-rose-600 hover:bg-rose-50 rounded-lg cursor-pointer"
                  title="Delete lesson"
                  aria-label={`Delete ${les.title}`}
                >
                  <Trash2 className="w-4 h-4" />
                </button>
              </div>
            </div>
          ))
        )}
      </div>

      {/* =====================================================================
          LESSON STUDIO MODAL (Local Ollama AI + Builder + Slide Editor + Live Student Preview)
      ===================================================================== */}
      {modalOpen && (
        <div className="fixed inset-0 bg-slate-900/60 backdrop-blur-xs flex items-center justify-center p-3 sm:p-5 z-50" role="dialog" aria-modal="true">
          <div className="bg-white rounded-2xl w-full max-w-4xl shadow-2xl border border-slate-200 flex flex-col max-h-[92vh] overflow-hidden">
            {/* Modal Top Bar */}
            <div className="px-5 py-4 border-b border-slate-200 bg-slate-50 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div>
                <h3 className="font-heading font-bold text-base text-slate-900">
                  {editingLesson ? `Edit Lesson: ${editingLesson.title}` : 'Lesson Authoring Studio'}
                </h3>
                <p className="text-[11px] text-slate-500">
                  {currentCourse?.title} / {currentModule?.title}
                </p>
              </div>

              <div className="flex items-center gap-2 self-end sm:self-auto">
                <div className="flex items-center p-1 bg-slate-200/70 rounded-xl text-xs font-semibold">
                  {!editingLesson && (
                    <button
                      type="button"
                      onClick={() => setModalTab('ai')}
                      className={`flex items-center gap-1 px-2.5 py-1.5 rounded-lg cursor-pointer transition-colors ${
                        modalTab === 'ai' ? 'bg-white text-teal-700 shadow-xs font-bold' : 'text-slate-600 hover:text-slate-900'
                      }`}
                    >
                      <Sparkles className="w-3.5 h-3.5" />
                      <span>Local AI</span>
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => setModalTab('builder')}
                    className={`flex items-center gap-1 px-2.5 py-1.5 rounded-lg cursor-pointer transition-colors ${
                      modalTab === 'builder' ? 'bg-white text-blue-700 shadow-xs font-bold' : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    <Edit3 className="w-3.5 h-3.5" />
                    <span>Editor</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setModalTab('slides')}
                    className={`flex items-center gap-1 px-2.5 py-1.5 rounded-lg cursor-pointer transition-colors ${
                      modalTab === 'slides' ? 'bg-white text-blue-700 shadow-xs font-bold' : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    <Presentation className="w-3.5 h-3.5" />
                    <span>Slides ({slides.length})</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setModalTab('preview')}
                    className={`flex items-center gap-1 px-2.5 py-1.5 rounded-lg cursor-pointer transition-colors ${
                      modalTab === 'preview' ? 'bg-white text-blue-700 shadow-xs font-bold' : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    <Eye className="w-3.5 h-3.5" />
                    <span>Student Preview</span>
                  </button>
                </div>

                <button
                  type="button"
                  onClick={() => setModalOpen(false)}
                  className="p-1.5 text-slate-400 hover:text-slate-700 rounded-lg cursor-pointer"
                  aria-label="Close studio"
                >
                  <X className="w-5 h-5" />
                </button>
              </div>
            </div>

            {/* Modal Body */}
            <div className="flex-1 overflow-y-auto p-5 sm:p-6 space-y-5 text-xs">
              {/* TAB 1: LOCAL OLLAMA AI GENERATOR */}
              {modalTab === 'ai' && (
                <form onSubmit={handleGenerateWithOllama} className="space-y-4">
                  <div className="p-4 rounded-xl bg-teal-50/70 border border-teal-200 space-y-1.5">
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-bold text-teal-900 flex items-center gap-1.5">
                        <Cpu className="w-4 h-4 text-teal-700" />
                        Local Ollama Document-to-Lesson Generator
                      </span>
                      <span className="font-mono text-[11px] text-teal-800">
                        Model: {selectedModel || ollamaStatus.defaultModel || 'Not detected'}
                      </span>
                    </div>
                    <p className="text-[11px] text-teal-900/80 leading-relaxed">
                      Upload a PDF, TXT, or Markdown reading. Local Ollama extracts text, identifies key topics and concepts while preserving original meaning, builds structured lesson sections, and optionally generates a downloadable PowerPoint (.pptx) presentation. Generated lessons are loaded as drafts for your review and are never auto-published.
                    </p>
                  </div>

                  {aiError && (
                    <div className="p-3.5 rounded-xl bg-rose-50 border border-rose-200 text-rose-800 flex items-start gap-2">
                      <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
                      <span>{aiError}</span>
                    </div>
                  )}

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                    <div>
                      <label className="block font-semibold text-slate-700 mb-1">Ollama Model</label>
                      <select
                        value={selectedModel}
                        onChange={(e) => setSelectedModel(e.target.value)}
                        disabled={!ollamaStatus.available}
                        className="w-full px-3 py-2 bg-slate-50 border border-slate-200 rounded-xl font-mono font-semibold"
                      >
                        {ollamaStatus.models.length === 0 ? (
                          <option value="">No local Ollama models detected</option>
                        ) : (
                          ollamaStatus.models.map((m) => (
                            <option key={m.name} value={m.name}>{m.name} {m.parameterSize ? `(${m.parameterSize})` : ''}</option>
                          ))
                        )}
                      </select>
                    </div>

                    <div className="flex items-end">
                      <label className="w-full flex items-center justify-between px-3.5 py-2 bg-slate-50 border border-slate-200 rounded-xl cursor-pointer">
                        <span className="font-semibold text-slate-700">Generate PowerPoint Slides (.pptx)</span>
                        <input
                          type="checkbox"
                          checked={aiIncludeSlides}
                          onChange={(e) => setAiIncludeSlides(e.target.checked)}
                          className="w-4 h-4 accent-teal-600 cursor-pointer"
                        />
                      </label>
                    </div>
                  </div>

                  <div>
                    <label className="block font-semibold text-slate-700 mb-1">Upload Source Document (.pdf, .txt, .md)</label>
                    <label className="flex flex-col items-center justify-center gap-1.5 p-5 border-2 border-dashed border-slate-300 hover:border-teal-400 bg-slate-50 hover:bg-teal-50/30 rounded-xl cursor-pointer transition-colors text-center">
                      <Upload className="w-5 h-5 text-teal-600" />
                      <span className="font-semibold text-slate-800">
                        {aiFile ? `Selected: ${aiFile.name}` : 'Click to choose PDF, TXT, or Markdown document'}
                      </span>
                      <span className="text-[11px] text-slate-400">Text is extracted locally on your machine — zero external API calls</span>
                      <input
                        type="file"
                        accept=".pdf,.txt,.md,application/pdf,text/plain,text/markdown"
                        onChange={(e) => {
                          const f = e.target.files?.[0];
                          if (f) setAiFile(f);
                        }}
                        className="hidden"
                      />
                    </label>
                    {aiFile && (
                      <button
                        type="button"
                        onClick={() => setAiFile(null)}
                        className="mt-1.5 text-[11px] font-semibold text-rose-600 hover:underline cursor-pointer"
                      >
                        Remove selected file
                      </button>
                    )}
                  </div>

                  <div>
                    <label className="block font-semibold text-slate-700 mb-1">Or Paste Source Lecture Text</label>
                    <textarea
                      rows={5}
                      value={aiRawText}
                      onChange={(e) => setAiRawText(e.target.value)}
                      placeholder="Paste syllabus text, lecture notes, or article content here if not uploading a file…"
                      className="w-full px-3.5 py-2.5 bg-slate-50 border border-slate-200 rounded-xl leading-relaxed"
                    />
                  </div>

                  <div>
                    <label className="block font-semibold text-slate-700 mb-1">Optional Instructor Focus / Guidance</label>
                    <input
                      type="text"
                      value={aiGuidance}
                      onChange={(e) => setAiGuidance(e.target.value)}
                      placeholder="e.g. Emphasize key definitions and real-world examples for undergraduate students…"
                      className="w-full px-3.5 py-2 bg-slate-50 border border-slate-200 rounded-xl"
                    />
                  </div>

                  {aiGenerating && (
                    <div className="p-3.5 rounded-xl bg-teal-50/70 border border-teal-200 space-y-2">
                      <div className="flex items-center justify-between text-teal-900 font-semibold text-xs">
                        <span className="flex items-center gap-2">
                          <div className="w-3.5 h-3.5 border-2 border-teal-600 border-t-transparent rounded-full animate-spin shrink-0" />
                          <span>{aiStageText || 'Generating structured lesson with local Ollama…'}</span>
                        </span>
                        <span className="font-mono tabular-nums">{aiProgressPct}%</span>
                      </div>
                      <div className="w-full h-1.5 bg-teal-100 rounded-full overflow-hidden">
                        <div className="h-full bg-teal-600 rounded-full transition-all duration-300" style={{ width: `${Math.max(6, aiProgressPct)}%` }} />
                      </div>
                    </div>
                  )}

                  {aiDiagnostics?.extraction && !aiGenerating && (
                    <div className="p-3 rounded-xl bg-slate-50 border border-slate-200 flex flex-wrap items-center gap-2 text-[11px] text-slate-600">
                      <span className="font-bold text-slate-800">Pipeline Report:</span>
                      <span className="px-2 py-0.5 bg-white border border-slate-200 rounded font-mono">{aiDiagnostics.extraction.extractionRoute}</span>
                      <span>{aiDiagnostics.extraction.pageCount} page(s)</span>
                      <span>• {aiDiagnostics.extraction.chunksCount} chunk(s)</span>
                      {aiDiagnostics.extraction.tablesDetected > 0 && <span>• {aiDiagnostics.extraction.tablesDetected} table(s)</span>}
                      {aiDiagnostics.extraction.ocrPages > 0 && <span className="text-amber-700 font-semibold">• {aiDiagnostics.extraction.ocrPages} OCR page(s)</span>}
                      {aiDiagnostics.grounding?.avgGroundingScore > 0 && (
                        <span className="text-emerald-700 font-semibold">• {aiDiagnostics.grounding.avgGroundingScore}% source-grounded</span>
                      )}
                    </div>
                  )}

                  <div className="flex items-center justify-between pt-2">
                    <span className="text-[11px] text-slate-500">
                      You can edit, regenerate, and preview the lesson before publishing.
                    </span>

                    <button
                      type="submit"
                      disabled={aiGenerating || !ollamaStatus.available}
                      className="bg-teal-600 hover:bg-teal-700 disabled:opacity-50 text-white font-semibold px-5 py-2.5 rounded-xl flex items-center gap-2 cursor-pointer shrink-0"
                    >
                      {aiGenerating ? <RefreshCw className="w-4 h-4 animate-spin" /> : <Sparkles className="w-4 h-4" />}
                      <span>{aiGenerating ? 'Generating draft…' : (aiMeta.aiGenerated ? 'Regenerate draft' : 'Generate lesson draft')}</span>
                    </button>
                  </div>
                </form>
              )}

              {/* TAB 2: LESSON CONTENT EDITOR */}
              {modalTab === 'builder' && (
                <div className="space-y-4">
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                    <div>
                      <label className="block font-semibold text-slate-700 mb-1">Target Module *</label>
                      <select
                        value={selectedModuleId}
                        disabled={Boolean(editingLesson)}
                        onChange={(e) => setSelectedModuleId(e.target.value)}
                        className="w-full px-3 py-2 bg-slate-50 border border-slate-200 rounded-xl font-semibold disabled:opacity-60"
                      >
                        {modules.map((m, i) => (
                          <option key={m.id} value={m.id}>{i + 1}. {m.title}</option>
                        ))}
                      </select>
                    </div>
                    <div className="sm:col-span-2">
                      <label className="block font-semibold text-slate-700 mb-1">Lesson Title *</label>
                      <input
                        type="text"
                        required
                        value={title}
                        onChange={(e) => setTitle(e.target.value)}
                        placeholder="e.g. Introduction to Normalization & Foreign Keys"
                        className="w-full px-3.5 py-2 bg-slate-50 border border-slate-200 rounded-xl font-semibold"
                      />
                    </div>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                    <div className="sm:col-span-2">
                      <label className="block font-semibold text-slate-700 mb-1">Short Overview</label>
                      <input
                        type="text"
                        value={description}
                        onChange={(e) => setDescription(e.target.value)}
                        placeholder="Summary of what students will learn in this lesson…"
                        className="w-full px-3.5 py-2 bg-slate-50 border border-slate-200 rounded-xl"
                      />
                    </div>
                    <div>
                      <label className="block font-semibold text-slate-700 mb-1">Study Duration (mins)</label>
                      <div className="flex items-center gap-1.5">
                        {DURATION_PRESETS.slice(0, 3).map((m) => (
                          <button
                            key={m}
                            type="button"
                            onClick={() => setEstimatedMinutes(m)}
                            className={`px-2 py-2 rounded-lg font-mono text-[11px] font-bold cursor-pointer ${
                              Number(estimatedMinutes) === m ? 'bg-blue-600 text-white' : 'bg-slate-100 text-slate-600'
                            }`}
                          >
                            {m}m
                          </button>
                        ))}
                        <input
                          type="number"
                          min={5}
                          max={240}
                          value={estimatedMinutes}
                          onChange={(e) => setEstimatedMinutes(e.target.value)}
                          className="w-16 px-2 py-2 bg-slate-50 border border-slate-200 rounded-lg font-mono text-center"
                        />
                      </div>
                    </div>
                  </div>

                  <div>
                    <label className="block font-semibold text-slate-700 mb-1">
                      Learning Objectives (one per line)
                    </label>
                    <textarea
                      rows={3}
                      value={objectivesText}
                      onChange={(e) => setObjectivesText(e.target.value)}
                      placeholder="Explain core terminology from the topic&#10;Apply principles to a practical example"
                      className="w-full px-3.5 py-2 bg-slate-50 border border-slate-200 rounded-xl leading-relaxed"
                    />
                  </div>

                  <div>
                    <label className="block font-semibold text-slate-700 mb-1">
                      Structured Lesson Content (Markdown headings `###`, bullet lists `-`, bold `**text**`, code blocks)
                    </label>
                    <textarea
                      rows={10}
                      value={content}
                      onChange={(e) => setContent(e.target.value)}
                      placeholder="### 1. Core Concept&#10;Write clear explanations and structured takeaways…"
                      className="w-full px-3.5 py-2.5 bg-slate-50 border border-slate-200 rounded-xl font-mono text-[11px] leading-relaxed"
                    />
                  </div>
                </div>
              )}

              {/* TAB 3: POWERPOINT SLIDES EDITOR */}
              {modalTab === 'slides' && (
                <div className="space-y-4">
                  <div className="flex flex-wrap items-center justify-between gap-3 bg-slate-50 p-4 rounded-xl border border-slate-200">
                    <div>
                      <h4 className="font-heading font-bold text-sm text-slate-900 flex items-center gap-1.5">
                        <Presentation className="w-4 h-4 text-teal-600" />
                        <span>PowerPoint Presentation Slides ({slides.length})</span>
                      </h4>
                      <p className="text-[11px] text-slate-500 mt-0.5">
                        {aiMeta.presentationReason || 'Edit slide titles, bullet points, takeaways, and speaker notes, then rebuild the downloadable .pptx file.'}
                      </p>
                    </div>
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        onClick={addBlankSlide}
                        className="px-3 py-1.5 rounded-lg bg-white border border-slate-200 hover:border-blue-400 text-slate-700 font-semibold flex items-center gap-1 cursor-pointer"
                      >
                        <Plus className="w-3.5 h-3.5" />
                        <span>Add slide</span>
                      </button>
                      <button
                        type="button"
                        onClick={handleRebuildPptx}
                        disabled={rebuildingPptx || slides.length === 0}
                        className="px-3 py-1.5 rounded-lg bg-teal-600 hover:bg-teal-700 disabled:opacity-50 text-white font-semibold flex items-center gap-1 cursor-pointer"
                      >
                        <RefreshCw className={`w-3.5 h-3.5 ${rebuildingPptx ? 'animate-spin' : ''}`} />
                        <span>{rebuildingPptx ? 'Building .pptx…' : 'Build .pptx'}</span>
                      </button>
                      {slides.length > 0 && (
                        <button
                          type="button"
                          onClick={() => setPptxPreviewOpen(true)}
                          className="px-3 py-1.5 rounded-lg bg-amber-50 border border-amber-200 hover:bg-amber-100 text-amber-800 font-semibold flex items-center gap-1 cursor-pointer"
                        >
                          <Eye className="w-3.5 h-3.5" />
                          <span>Preview Deck</span>
                        </button>
                      )}
                      {generatedPptx?.downloadUrl && (
                        <a
                          href={withAuthToken(generatedPptx.downloadUrl)}
                          download
                          className="px-3 py-1.5 rounded-lg bg-blue-600 hover:bg-blue-700 text-white font-semibold flex items-center gap-1 cursor-pointer"
                        >
                          <Download className="w-3.5 h-3.5" />
                          <span>Download .pptx</span>
                        </a>
                      )}
                    </div>
                  </div>

                  {generatedPptx && !editingLesson && (
                    <label className="flex items-center gap-2 px-3.5 py-2.5 bg-teal-50 border border-teal-200 rounded-xl text-teal-900 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={attachPptxOnSave}
                        onChange={(e) => setAttachPptxOnSave(e.target.checked)}
                        className="w-4 h-4 accent-teal-600"
                      />
                      <span className="font-medium">
                        Attach generated <strong>{generatedPptx.originalFilename}</strong> to this lesson's Learning Materials folder automatically
                      </span>
                    </label>
                  )}

                  {slides.length === 0 ? (
                    <div className="p-8 text-center border border-dashed border-slate-300 rounded-xl text-slate-500">
                      <Presentation className="w-8 h-8 text-slate-300 mx-auto mb-2" />
                      <p className="font-semibold text-slate-700">No slides yet</p>
                      <p className="text-[11px] mt-1">Generate slides from a document in the Local AI tab, or click "Add slide" above.</p>
                    </div>
                  ) : (
                    <div className="space-y-3">
                      {slides.map((sl, sIdx) => (
                        <div key={sIdx} className="p-4 rounded-xl border border-slate-200 bg-white space-y-3">
                          <div className="flex items-center justify-between gap-2">
                            <span className="font-mono font-bold text-[11px] text-teal-700 bg-teal-50 px-2 py-0.5 rounded">
                              Slide {sIdx + 1}
                            </span>
                            <button
                              type="button"
                              onClick={() => removeSlide(sIdx)}
                              className="text-slate-400 hover:text-rose-600 cursor-pointer"
                              aria-label={`Remove slide ${sIdx + 1}`}
                            >
                              <Trash2 className="w-4 h-4" />
                            </button>
                          </div>

                          <input
                            type="text"
                            value={sl.title}
                            onChange={(e) => updateSlideField(sIdx, 'title', e.target.value)}
                            placeholder="Slide title"
                            className="w-full px-3 py-2 bg-slate-50 border border-slate-200 rounded-lg font-semibold"
                          />

                          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                            <div>
                              <label className="block text-[11px] font-semibold text-slate-600 mb-1">Bullet Points (one per line)</label>
                              <textarea
                                rows={3}
                                value={(sl.bullets || []).join('\n')}
                                onChange={(e) => updateSlideField(sIdx, 'bullets', e.target.value.split('\n'))}
                                className="w-full px-3 py-2 bg-slate-50 border border-slate-200 rounded-lg"
                              />
                            </div>
                            <div className="space-y-2">
                              <div>
                                <label className="block text-[11px] font-semibold text-slate-600 mb-1">Key Takeaway Callout</label>
                                <input
                                  type="text"
                                  value={sl.key_takeaway || ''}
                                  onChange={(e) => updateSlideField(sIdx, 'key_takeaway', e.target.value)}
                                  className="w-full px-3 py-1.5 bg-slate-50 border border-slate-200 rounded-lg"
                                />
                              </div>
                              <div>
                                <label className="block text-[11px] font-semibold text-slate-600 mb-1">Speaker Notes</label>
                                <input
                                  type="text"
                                  value={sl.speaker_notes || ''}
                                  onChange={(e) => updateSlideField(sIdx, 'speaker_notes', e.target.value)}
                                  className="w-full px-3 py-1.5 bg-slate-50 border border-slate-200 rounded-lg"
                                />
                              </div>
                            </div>
                          </div>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              )}

              {/* TAB 4: LIVE STUDENT LESSON PREVIEWER */}
              {modalTab === 'preview' && (
                <div className="space-y-3">
                  <div className="px-4 py-2.5 bg-blue-50 border border-blue-200 rounded-xl flex flex-wrap items-center justify-between gap-2 text-blue-900">
                    <span className="font-semibold flex items-center gap-1.5">
                      <Eye className="w-4 h-4 text-blue-600" />
                      Student View Preview — Inspect how students will read this lesson before publishing
                    </span>
                    {!editingLesson && aiMeta.aiGenerated && (
                      <button
                        type="button"
                        onClick={() => setModalTab('ai')}
                        className="text-xs font-semibold text-teal-700 hover:underline flex items-center gap-1 cursor-pointer"
                      >
                        <RefreshCw className="w-3.5 h-3.5" />
                        <span>Regenerate with AI</span>
                      </button>
                    )}
                  </div>

                  <LessonPreviewRenderer
                    courseTitle={currentCourse?.title}
                    moduleTitle={currentModule?.title}
                    title={title}
                    description={description}
                    estimatedMinutes={estimatedMinutes}
                    learningObjectives={parsedObjectives}
                    content={content}
                    slides={slides}
                    pptxDownloadUrl={generatedPptx?.downloadUrl || null}
                    status={editingLesson?.status || 'draft'}
                    isTeacherPreview={true}
                    aiModel={aiMeta.aiModel}
                  />
                </div>
              )}
            </div>

            {/* Modal Footer */}
            <div className="px-5 py-3.5 border-t border-slate-200 bg-white flex flex-wrap items-center justify-between gap-3">
              <button
                type="button"
                onClick={() => setModalOpen(false)}
                className="px-4 py-2 text-slate-600 font-semibold hover:bg-slate-100 rounded-xl text-xs cursor-pointer"
              >
                Cancel
              </button>

              <div className="flex flex-wrap items-center gap-2">
                {modalTab !== 'preview' && (
                  <button
                    type="button"
                    onClick={() => setModalTab('preview')}
                    className="px-3.5 py-2 border border-slate-200 text-slate-700 hover:bg-slate-50 font-semibold rounded-xl text-xs flex items-center gap-1.5 cursor-pointer"
                  >
                    <Eye className="w-3.5 h-3.5 text-teal-600" />
                    <span>Preview</span>
                  </button>
                )}

                <button
                  type="button"
                  onClick={() => handleSaveLesson('draft')}
                  disabled={submitting || !title.trim()}
                  className="px-4 py-2 border border-slate-300 text-slate-700 hover:bg-slate-50 disabled:opacity-50 font-semibold rounded-xl text-xs flex items-center gap-1.5 cursor-pointer"
                >
                  <FileText className="w-3.5 h-3.5" />
                  <span>Save draft</span>
                </button>

                <button
                  type="button"
                  onClick={() => handleSaveLesson('published')}
                  disabled={submitting || !title.trim()}
                  className="bg-blue-600 hover:bg-blue-700 disabled:opacity-50 text-white font-semibold px-5 py-2 rounded-xl text-xs flex items-center gap-1.5 cursor-pointer"
                >
                  <Send className="w-3.5 h-3.5" />
                  <span>{submitting ? 'Saving…' : (editingLesson ? 'Save & Publish' : 'Approve & Publish')}</span>
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Quick Standalone Lesson Preview Modal */}
      {quickPreviewLesson && (
        <div className="fixed inset-0 bg-slate-900/60 backdrop-blur-xs flex items-center justify-center p-3 sm:p-5 z-50" role="dialog" aria-modal="true">
          <div className="bg-slate-50 rounded-2xl w-full max-w-4xl max-h-[90vh] flex flex-col overflow-hidden shadow-2xl border border-slate-200">
            <div className="px-5 py-3.5 bg-white border-b border-slate-200 flex items-center justify-between">
              <span className="font-heading font-bold text-sm text-slate-900 flex items-center gap-2">
                <Eye className="w-4 h-4 text-teal-600" />
                Student Lesson Preview
              </span>
              <button
                type="button"
                onClick={() => setQuickPreviewLesson(null)}
                className="p-1.5 text-slate-400 hover:text-slate-800 rounded-lg cursor-pointer"
                aria-label="Close preview"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
            <div className="p-5 overflow-y-auto">
              <LessonPreviewRenderer
                courseTitle={currentCourse?.title}
                moduleTitle={currentModule?.title}
                title={quickPreviewLesson.title}
                description={quickPreviewLesson.description}
                estimatedMinutes={quickPreviewLesson.estimated_minutes}
                learningObjectives={quickPreviewLesson.learning_objectives || []}
                content={quickPreviewLesson.content}
                slides={quickPreviewLesson.presentation_slides || []}
                status={quickPreviewLesson.status}
                isTeacherPreview={true}
                aiModel={quickPreviewLesson.ai_model}
              />
            </div>
          </div>
        </div>
      )}
      <PdfPreviewModal
        isOpen={pptxPreviewOpen}
        onClose={() => setPptxPreviewOpen(false)}
        title={title || generatedPptx?.originalFilename || 'Lesson Presentation'}
        subtitle={`${slides.length} slide(s) • Interactive PowerPoint Preview`}
        fileType="pptx"
        previewUrl={generatedPptx?.downloadUrl || ''}
        downloadUrl={generatedPptx?.downloadUrl || ''}
        initialSlides={
          generatedPptx?.downloadUrl
            ? null
            : [
                {
                  slideNumber: 1,
                  isTitleSlide: true,
                  title: title || 'Lesson Presentation',
                  subtitle: description || `${currentCourse?.title || 'LearnSpace'} • ${currentModule?.title || ''}`,
                  bullets: []
                },
                ...slides.map((s, idx) => ({
                  slideNumber: idx + 2,
                  title: s.title,
                  bullets: s.bullets || [],
                  takeaway: s.key_takeaway || '',
                  notes: s.speaker_notes || ''
                }))
              ]
        }
        allowDownload={Boolean(generatedPptx?.downloadUrl)}
      />
    </div>
  );
}
