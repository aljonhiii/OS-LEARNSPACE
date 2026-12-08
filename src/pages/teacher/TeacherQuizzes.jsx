import React, { useState, useEffect, useMemo, useCallback } from 'react';
import {
  Award, Plus, Trash2, Clock, CheckCircle, X, Search, Sparkles, Edit3,
  Upload, ShieldAlert, Cpu, AlertCircle, Send, RefreshCw, ListChecks,
  Layers, BookOpen, FileText
} from 'lucide-react';
import { formatPhDate } from '../../utils/dateUtils';

const QUESTION_TYPE_LABELS = {
  multiple_choice: 'Multiple Choice',
  true_false: 'True / False',
  identification: 'Identification'
};

export default function TeacherQuizzes({ setActivePage }) {
  const [quizzes, setQuizzes] = useState([]);
  const [courses, setCourses] = useState([]);
  const [selectedCourse, setSelectedCourse] = useState('all');
  const [search, setSearch] = useState('');
  const [loading, setLoading] = useState(true);

  // Local Ollama Status
  const [ollamaStatus, setOllamaStatus] = useState({ available: false, models: [], defaultModel: null });
  const [selectedModel, setSelectedModel] = useState('');

  // Create / AI Quiz Studio Modal
  const [studioOpen, setStudioOpen] = useState(false);
  const [studioMode, setStudioMode] = useState('manual'); // 'manual' | 'ai'
  const [targetCourseId, setTargetCourseId] = useState('');
  const [title, setTitle] = useState('');
  const [instructions, setInstructions] = useState('');
  const [timeLimit, setTimeLimit] = useState(20);
  const [passingScore, setPassingScore] = useState(75);
  const [maxAttempts, setMaxAttempts] = useState(3);
  const [monitoringEnabled, setMonitoringEnabled] = useState(true);
  const [maxViolations, setMaxViolations] = useState(3);
  const [violationAction, setViolationAction] = useState('auto_submit'); // 'warn' | 'auto_submit' | 'lock'

  // AI Quiz Generator Inputs + Draft Questions Review
  const [aiSourceMode, setAiSourceMode] = useState('modules'); // 'modules' | 'course' | 'upload'
  const [courseModules, setCourseModules] = useState([]);
  const [loadingCourseModules, setLoadingCourseModules] = useState(false);
  const [selectedModuleIds, setSelectedModuleIds] = useState([]);
  const [aiFile, setAiFile] = useState(null);
  const [aiRawText, setAiRawText] = useState('');
  const [aiNumQuestions, setAiNumQuestions] = useState(5);
  const [aiDifficulty, setAiDifficulty] = useState('intermediate');
  const [aiTypes, setAiTypes] = useState(['multiple_choice', 'true_false', 'identification']);
  const [aiGenerating, setAiGenerating] = useState(false);
  const [aiStageText, setAiStageText] = useState('');
  const [aiProgressPct, setAiProgressPct] = useState(0);
  const [aiDiagnostics, setAiDiagnostics] = useState(null);
  const [aiError, setAiError] = useState('');
  const [aiModelUsed, setAiModelUsed] = useState(null);
  const [draftQuestions, setDraftQuestions] = useState([]);
  const [savingQuiz, setSavingQuiz] = useState(false);

  // Manage Questions Modal for Existing Quiz
  const [manageQuiz, setManageQuiz] = useState(null);
  const [manageQuizQuestions, setManageQuizQuestions] = useState([]);
  const [newQType, setNewQType] = useState('multiple_choice');
  const [newQText, setNewQText] = useState('');
  const [newQPoints, setNewQPoints] = useState(10);
  const [newQExplanation, setNewQExplanation] = useState('');
  const [newQCorrectAnswer, setNewQCorrectAnswer] = useState('');
  const [newQChoices, setNewQChoices] = useState([
    { text: '', isCorrect: true },
    { text: '', isCorrect: false },
    { text: '', isCorrect: false },
    { text: '', isCorrect: false }
  ]);
  const [addingQ, setAddingQ] = useState(false);

  // Monitoring & Attempts Inspector Modal
  const [attemptsModalQuiz, setAttemptsModalQuiz] = useState(null);
  const [attemptsData, setAttemptsData] = useState([]);
  const [loadingAttempts, setLoadingAttempts] = useState(false);

  const [toast, setToast] = useState(null);
  const showToast = (type, text) => {
    setToast({ type, text });
    setTimeout(() => setToast(null), 4000);
  };

  const loadData = useCallback(async () => {
    try {
      const token = localStorage.getItem('learnspace_token');
      const [qRes, cRes, aiRes] = await Promise.all([
        fetch('/api/quizzes', { headers: { Authorization: `Bearer ${token}` } }),
        fetch('/api/courses', { headers: { Authorization: `Bearer ${token}` } }),
        fetch('/api/ai/status', { headers: { Authorization: `Bearer ${token}` } })
      ]);
      if (qRes.ok) setQuizzes(await qRes.json());
      if (cRes.ok) {
        const cData = await cRes.json();
        setCourses(cData);
        if (cData.length > 0) setTargetCourseId((prev) => prev || String(cData[0].id));
      }
      if (aiRes.ok) {
        const statusData = await aiRes.json();
        setOllamaStatus(statusData);
        if (statusData.defaultModel) setSelectedModel((prev) => prev || statusData.defaultModel);
      }
    } catch (err) {
      console.error(err);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadData();
  }, [loadData]);

  // Fetch modules & lessons for the selected target class whenever targetCourseId changes
  useEffect(() => {
    if (!targetCourseId) {
      setCourseModules([]);
      setSelectedModuleIds([]);
      return;
    }
    let active = true;
    async function fetchCourseModules() {
      setLoadingCourseModules(true);
      try {
        const token = localStorage.getItem('learnspace_token');
        const res = await fetch(`/api/courses/${targetCourseId}`, {
          headers: { Authorization: `Bearer ${token}` }
        });
        if (active && res.ok) {
          const data = await res.json();
          const mods = data.modules || [];
          setCourseModules(mods);
          setSelectedModuleIds(mods.length > 0 ? [mods[0].id] : []);
        }
      } catch (err) {
        console.error('Failed to load modules for quiz AI source:', err);
      } finally {
        if (active) setLoadingCourseModules(false);
      }
    }
    fetchCourseModules();
    return () => { active = false; };
  }, [targetCourseId]);

  const toggleSelectedModule = (modId) => {
    setSelectedModuleIds((prev) =>
      prev.includes(modId) ? prev.filter((id) => id !== modId) : [...prev, modId]
    );
  };

  const openQuizStudio = (mode = 'manual') => {
    setStudioMode(mode);
    setTitle('');
    setInstructions('');
    setTimeLimit(20);
    setPassingScore(75);
    setMaxAttempts(3);
    setMonitoringEnabled(true);
    setMaxViolations(3);
    setViolationAction('auto_submit');
    setAiFile(null);
    setAiRawText('');
    setAiError('');
    setAiDiagnostics(null);
    setAiModelUsed(null);
    setDraftQuestions([]);
    setStudioOpen(true);
  };

  const toggleAiType = (type) => {
    setAiTypes((prev) => {
      if (prev.includes(type)) {
        return prev.length > 1 ? prev.filter((t) => t !== type) : prev;
      }
      return [...prev, type];
    });
  };

  // Generate quiz questions via Local Ollama (from Selected Modules, Entire Class/Course, or Uploaded PDF/Text)
  const handleGenerateQuizAI = async (e) => {
    e.preventDefault();
    if (aiSourceMode === 'upload' && !aiFile && aiRawText.trim().length < 30) {
      setAiError('Upload a PDF/TXT/MD file or paste at least 30 characters of source text.');
      return;
    }
    if (aiSourceMode === 'course' && !targetCourseId) {
      setAiError('Select a class/course first.');
      return;
    }
    if (aiSourceMode === 'modules' && selectedModuleIds.length === 0) {
      setAiError('Select at least one module from the class to generate quiz items from.');
      return;
    }

    const requestedItems = Math.min(30, Math.max(1, parseInt(aiNumQuestions, 10) || 5));

    setAiGenerating(true);
    setAiError('');
    setAiDiagnostics(null);
    setAiProgressPct(5);
    setAiStageText(
      aiSourceMode === 'modules'
        ? `Loading ${selectedModuleIds.length} selected module(s) & indexing lessons/PDFs…`
        : aiSourceMode === 'course'
          ? 'Loading all modules, lessons & PDFs from selected class…'
          : 'Extracting PDF structure & indexing source chunks…'
    );
    try {
      const token = localStorage.getItem('learnspace_token');
      const formData = new FormData();
      formData.append('sourceMode', aiSourceMode);
      if (targetCourseId) formData.append('courseId', String(targetCourseId));
      if (aiSourceMode === 'modules') {
        formData.append('moduleIds', JSON.stringify(selectedModuleIds));
      }
      if (aiSourceMode === 'upload') {
        if (aiFile) formData.append('document', aiFile);
        if (aiRawText.trim()) formData.append('rawText', aiRawText.trim());
      }
      if (selectedModel) formData.append('model', selectedModel);
      formData.append('numQuestions', String(requestedItems));
      formData.append('questionTypes', JSON.stringify(aiTypes));
      formData.append('difficulty', aiDifficulty);

      const res = await fetch('/api/ai/generate-quiz?stream=1', {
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
                setAiError(evt.error || 'Failed to generate quiz with local Ollama.');
                return;
              } else if (evt.type === 'complete') {
                data = evt.data;
              }
            } catch {
              // ignore partial line
            }
          }
        }
      } else {
        data = await res.json();
        if (!res.ok) {
          setAiError(data?.error || 'Failed to generate quiz with local Ollama.');
          return;
        }
      }

      if (!data?.quiz) {
        setAiError('Quiz generation did not return structured questions. Please retry.');
        return;
      }

      const generated = data.quiz;
      setTitle(generated.quiz_title || '');
      setInstructions(generated.instructions || '');
      setDraftQuestions(generated.questions || []);
      setAiModelUsed(generated.model);
      setAiDiagnostics({
        extraction: data.extraction || null,
        validation: generated.validation || null
      });
      showToast('success', `Generated ${generated.questions.length} verified, page-cited questions with ${generated.model}. Review and edit before saving.`);
    } catch (err) {
      console.error(err);
      setAiError('Network error while contacting local Ollama AI.');
    } finally {
      setAiGenerating(false);
      setAiStageText('');
      setAiProgressPct(0);
    }
  };

  // Edit generated draft questions before saving
  const updateDraftQuestion = (qIdx, patch) => {
    setDraftQuestions((prev) => prev.map((q, idx) => (idx === qIdx ? { ...q, ...patch } : q)));
  };

  const updateDraftChoice = (qIdx, cIdx, patch) => {
    setDraftQuestions((prev) =>
      prev.map((q, idx) => {
        if (idx !== qIdx) return q;
        const nextChoices = (q.choices || []).map((c, ci) => {
          if (patch.isCorrect === true) {
            return ci === cIdx ? { ...c, ...patch, isCorrect: true } : { ...c, isCorrect: false };
          }
          return ci === cIdx ? { ...c, ...patch } : c;
        });
        const correctChoice = nextChoices.find((c) => c.isCorrect);
        return { ...q, choices: nextChoices, correct_answer: correctChoice ? correctChoice.text : q.correct_answer };
      })
    );
  };

  const addBlankDraftQuestion = (type = 'multiple_choice') => {
    const base =
      type === 'true_false'
        ? {
            question_type: 'true_false',
            question_text: '',
            points: 10,
            correct_answer: 'True',
            explanation: '',
            choices: [
              { text: 'True', isCorrect: true },
              { text: 'False', isCorrect: false }
            ]
          }
        : type === 'identification'
        ? {
            question_type: 'identification',
            question_text: '',
            points: 10,
            correct_answer: '',
            explanation: '',
            choices: []
          }
        : {
            question_type: 'multiple_choice',
            question_text: '',
            points: 10,
            correct_answer: '',
            explanation: '',
            choices: [
              { text: '', isCorrect: true },
              { text: '', isCorrect: false },
              { text: '', isCorrect: false },
              { text: '', isCorrect: false }
            ]
          };
    setDraftQuestions((prev) => [...prev, base]);
  };

  const removeDraftQuestion = (idx) => {
    setDraftQuestions((prev) => prev.filter((_, i) => i !== idx));
  };

  // Save Approved Quiz (Draft or Published)
  const handleSaveQuiz = async (targetStatus = 'published') => {
    if (!title.trim() || !targetCourseId) {
      showToast('error', 'Course and quiz title are required.');
      return;
    }

    setSavingQuiz(true);
    try {
      const token = localStorage.getItem('learnspace_token');
      const res = await fetch('/api/quizzes', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`
        },
        body: JSON.stringify({
          course_id: Number(targetCourseId),
          title: title.trim(),
          instructions: instructions.trim() || 'Answer all questions within the allotted duration.',
          time_limit_minutes: parseInt(timeLimit, 10) || 15,
          max_attempts: parseInt(maxAttempts, 10) || 3,
          passing_score: parseFloat(passingScore) || 70,
          status: targetStatus,
          monitoring_enabled: monitoringEnabled,
          max_violations: parseInt(maxViolations, 10) || 3,
          violation_action: violationAction,
          ai_generated: Boolean(aiModelUsed),
          ai_model: aiModelUsed,
          questions: draftQuestions.filter((q) => q.question_text?.trim())
        })
      });
      const data = await res.json();
      if (res.ok) {
        showToast('success', targetStatus === 'draft' ? 'Quiz saved as draft.' : 'Quiz approved and published.');
        setStudioOpen(false);
        loadData();
      } else {
        showToast('error', data.error || 'Could not save quiz.');
      }
    } catch (err) {
      console.error(err);
      showToast('error', 'Network error while saving quiz.');
    } finally {
      setSavingQuiz(false);
    }
  };

  // Manage existing quiz questions
  const openManageQuestions = async (quiz) => {
    setManageQuiz(quiz);
    try {
      const token = localStorage.getItem('learnspace_token');
      const res = await fetch(`/api/quizzes/${quiz.id}`, {
        headers: { Authorization: `Bearer ${token}` }
      });
      if (res.ok) {
        const data = await res.json();
        setManageQuizQuestions(data.questions || []);
      }
    } catch (err) {
      console.error(err);
    }
  };

  const handleChangeNewQType = (type) => {
    setNewQType(type);
    if (type === 'true_false') {
      setNewQChoices([
        { text: 'True', isCorrect: true },
        { text: 'False', isCorrect: false }
      ]);
      setNewQCorrectAnswer('True');
    } else if (type === 'identification') {
      setNewQChoices([]);
      setNewQCorrectAnswer('');
    } else {
      setNewQChoices([
        { text: '', isCorrect: true },
        { text: '', isCorrect: false },
        { text: '', isCorrect: false },
        { text: '', isCorrect: false }
      ]);
      setNewQCorrectAnswer('');
    }
  };

  const handleAddSingleQuestion = async (e) => {
    e.preventDefault();
    if (!newQText.trim() || !manageQuiz) return;
    if (newQType === 'identification' && !newQCorrectAnswer.trim()) {
      showToast('error', 'Provide the expected answer for identification questions.');
      return;
    }

    setAddingQ(true);
    try {
      const token = localStorage.getItem('learnspace_token');
      const payload = {
        question_type: newQType,
        question_text: newQText.trim(),
        points: parseInt(newQPoints, 10) || 10,
        explanation: newQExplanation.trim(),
        correct_answer:
          newQType === 'identification'
            ? newQCorrectAnswer.trim()
            : (newQChoices.find((c) => c.isCorrect)?.text || ''),
        choices: newQType === 'identification' ? [] : newQChoices
      };

      const res = await fetch(`/api/quizzes/${manageQuiz.id}/questions`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`
        },
        body: JSON.stringify(payload)
      });
      if (res.ok) {
        setNewQText('');
        setNewQExplanation('');
        setNewQCorrectAnswer('');
        handleChangeNewQType(newQType);
        openManageQuestions(manageQuiz);
        loadData();
        showToast('success', 'Question added.');
      }
    } catch (err) {
      console.error(err);
    } finally {
      setAddingQ(false);
    }
  };

  const handleDeleteQuestion = async (questionId) => {
    try {
      const token = localStorage.getItem('learnspace_token');
      const res = await fetch(`/api/quizzes/questions/${questionId}`, {
        method: 'DELETE',
        headers: { Authorization: `Bearer ${token}` }
      });
      if (res.ok) {
        openManageQuestions(manageQuiz);
        loadData();
      }
    } catch (err) {
      console.error(err);
    }
  };

  const handlePublishQuiz = async (quiz) => {
    try {
      const token = localStorage.getItem('learnspace_token');
      const res = await fetch(`/api/quizzes/${quiz.id}`, {
        method: 'PATCH',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`
        },
        body: JSON.stringify({ status: 'published' })
      });
      if (res.ok) {
        showToast('success', `"${quiz.title}" published.`);
        loadData();
      }
    } catch (err) {
      console.error(err);
    }
  };

  const handleDeleteQuiz = async (quiz) => {
    if (!confirm(`Delete quiz "${quiz.title}"?`)) return;
    try {
      const token = localStorage.getItem('learnspace_token');
      const res = await fetch(`/api/quizzes/${quiz.id}`, {
        method: 'DELETE',
        headers: { Authorization: `Bearer ${token}` }
      });
      if (res.ok) {
        showToast('success', 'Quiz deleted.');
        loadData();
      }
    } catch (err) {
      console.error(err);
    }
  };

  const openAttemptsInspector = async (quiz) => {
    setAttemptsModalQuiz(quiz);
    setLoadingAttempts(true);
    try {
      const token = localStorage.getItem('learnspace_token');
      const res = await fetch(`/api/quizzes/${quiz.id}/attempts`, {
        headers: { Authorization: `Bearer ${token}` }
      });
      if (res.ok) {
        const data = await res.json();
        setAttemptsData(data.attempts || []);
      }
    } catch (err) {
      console.error(err);
    } finally {
      setLoadingAttempts(false);
    }
  };

  const filteredQuizzes = useMemo(() => {
    return quizzes.filter((q) => {
      const matchesCourse = selectedCourse === 'all' || String(q.course_id) === String(selectedCourse);
      const query = search.toLowerCase().trim();
      const matchesSearch =
        !query ||
        q.title.toLowerCase().includes(query) ||
        (q.course_title && q.course_title.toLowerCase().includes(query));
      return matchesCourse && matchesSearch;
    });
  }, [quizzes, selectedCourse, search]);

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="bg-white rounded-2xl p-6 border border-slate-200/80 shadow-xs flex flex-col lg:flex-row lg:items-center justify-between gap-4">
        <div>
          <h1 className="font-heading font-bold text-xl text-slate-900">Quiz Management</h1>
          <p className="text-xs text-slate-500 mt-1 max-w-2xl">
            Build multiple-choice, true/false, and identification quizzes manually or from PDFs via local Ollama AI, with configurable attempt monitoring.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5 self-start lg:self-auto">
          <button
            type="button"
            onClick={() => openQuizStudio('ai')}
            className="bg-teal-600 hover:bg-teal-700 text-white text-xs font-semibold px-4 py-2.5 rounded-xl flex items-center gap-1.5 cursor-pointer"
          >
            <Sparkles className="w-4 h-4" />
            <span>Generate quiz from PDF (AI)</span>
          </button>
          <button
            type="button"
            onClick={() => openQuizStudio('manual')}
            className="bg-blue-600 hover:bg-blue-700 text-white text-xs font-semibold px-4 py-2.5 rounded-xl flex items-center gap-1.5 cursor-pointer"
          >
            <Plus className="w-4 h-4" />
            <span>New quiz</span>
          </button>
        </div>
      </div>

      {/* Ollama Status Strip */}
      <div className={`px-4 py-2.5 rounded-xl border text-xs flex flex-wrap items-center justify-between gap-2 ${
        ollamaStatus.available ? 'bg-teal-50/70 border-teal-200 text-teal-900' : 'bg-amber-50 border-amber-200 text-amber-900'
      }`}>
        <div className="flex items-center gap-2">
          <Cpu className="w-4 h-4 shrink-0" />
          {ollamaStatus.available ? (
            <span>
              <strong>Local Ollama Ready</strong> — Model: <code className="font-mono font-bold">{selectedModel || ollamaStatus.defaultModel}</code>
            </span>
          ) : (
            <span><strong>Local Ollama Offline</strong> — Start Ollama locally to enable PDF-to-Quiz generation.</span>
          )}
        </div>
      </div>

      {toast && (
        <div
          role="status"
          aria-live="polite"
          className={`p-3.5 rounded-xl text-xs flex items-center justify-between border ${
            toast.type === 'error' ? 'bg-rose-50 border-rose-200 text-rose-800' : 'bg-emerald-50 border-emerald-200 text-emerald-800'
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

      {/* Search & Course Filter */}
      <div className="bg-white rounded-2xl p-4 border border-slate-200/80 shadow-xs flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div className="relative flex-1 max-w-md">
          <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            placeholder="Search quizzes…"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            className="w-full pl-9 pr-3 py-2 text-xs bg-slate-50 border border-slate-200 rounded-xl"
          />
        </div>
        <select
          value={selectedCourse}
          onChange={(e) => setSelectedCourse(e.target.value)}
          className="text-xs bg-slate-50 border border-slate-200 rounded-xl px-3 py-2 font-semibold text-slate-800 cursor-pointer"
        >
          <option value="all">All Courses</option>
          {courses.map((c) => (
            <option key={c.id} value={c.id}>{c.course_code} — {c.title}</option>
          ))}
        </select>
      </div>

      {/* Quizzes Grid */}
      {loading ? (
        <div className="bg-white rounded-2xl p-12 text-center text-xs text-slate-400 border border-slate-200/80">
          <div className="w-6 h-6 border-2 border-blue-600 border-t-transparent rounded-full animate-spin mx-auto mb-2" />
          Loading quizzes…
        </div>
      ) : filteredQuizzes.length === 0 ? (
        <div className="bg-white rounded-2xl p-12 text-center text-slate-500 border border-slate-200/80 space-y-2">
          <Award className="w-8 h-8 text-slate-300 mx-auto" />
          <p className="text-sm font-semibold text-slate-800">No quizzes found</p>
          <p className="text-xs text-slate-500">Create a quiz manually or upload a PDF to generate questions with local Ollama AI.</p>
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
          {filteredQuizzes.map((q) => (
            <div key={q.id} className="bg-white rounded-2xl border border-slate-200/80 shadow-xs p-5 flex flex-col justify-between gap-4">
              <div className="space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-1.5">
                    <span className="text-[10px] font-mono font-bold text-blue-700 bg-blue-50 px-2 py-0.5 rounded">
                      {q.course_code}
                    </span>
                    <span className={`text-[10px] font-semibold px-2 py-0.5 rounded-full border ${
                      q.status === 'draft'
                        ? 'bg-amber-50 text-amber-800 border-amber-200'
                        : 'bg-emerald-50 text-emerald-700 border-emerald-200'
                    }`}>
                      {q.status === 'draft' ? 'Draft' : 'Published'}
                    </span>
                    {q.ai_generated ? (
                      <span className="text-[10px] font-semibold px-2 py-0.5 rounded-full bg-teal-50 text-teal-800 border border-teal-200">
                        AI ({q.ai_model || 'Ollama'})
                      </span>
                    ) : null}
                  </div>
                  <span className="text-xs text-slate-500 flex items-center gap-1">
                    <Clock className="w-3.5 h-3.5 text-blue-600" />
                    {q.time_limit_minutes}m
                  </span>
                </div>

                <div>
                  <h3 className="font-heading font-bold text-base text-slate-900">{q.title}</h3>
                  <p className="text-xs text-slate-500 mt-1 line-clamp-2">{q.instructions}</p>
                </div>

                {/* Monitoring Policy Pill */}
                <div className="flex flex-wrap items-center gap-2 text-[11px] bg-slate-50 border border-slate-200/80 rounded-xl px-3 py-2 text-slate-600">
                  <ShieldAlert className={`w-3.5 h-3.5 ${q.monitoring_enabled ? 'text-teal-600' : 'text-slate-400'}`} />
                  {q.monitoring_enabled ? (
                    <span>
                      Monitoring ON • Max <strong>{q.max_violations || 3}</strong> violations → <strong className="uppercase">{String(q.violation_action || 'auto_submit').replace('_', ' ')}</strong>
                    </span>
                  ) : (
                    <span>Attempt monitoring disabled</span>
                  )}
                </div>

                <div className="grid grid-cols-3 gap-2 p-2.5 bg-slate-50 rounded-xl border border-slate-100 text-center tabular-nums">
                  <div>
                    <span className="text-[10px] text-slate-500 block">Questions</span>
                    <span className="font-bold text-sm text-slate-900">{q.question_count || 0}</span>
                  </div>
                  <div>
                    <span className="text-[10px] text-slate-500 block">Passing</span>
                    <span className="font-bold text-sm text-emerald-700">{q.passing_score}%</span>
                  </div>
                  <div>
                    <span className="text-[10px] text-slate-500 block">Attempts</span>
                    <span className="font-bold text-sm text-slate-900">{q.attempt_count || 0}</span>
                  </div>
                </div>
              </div>

              <div className="pt-3 border-t border-slate-100 flex flex-wrap items-center justify-between gap-2">
                <div className="flex flex-wrap items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() => openManageQuestions(q)}
                    className="bg-blue-50 hover:bg-blue-100 text-blue-700 text-xs font-semibold px-3 py-1.5 rounded-lg flex items-center gap-1 cursor-pointer"
                  >
                    <ListChecks className="w-3.5 h-3.5" />
                    <span>Questions ({q.question_count || 0})</span>
                  </button>

                  <button
                    type="button"
                    onClick={() => openAttemptsInspector(q)}
                    className="bg-slate-50 hover:bg-slate-100 text-slate-700 border border-slate-200 text-xs font-semibold px-3 py-1.5 rounded-lg flex items-center gap-1 cursor-pointer"
                  >
                    <ShieldAlert className="w-3.5 h-3.5 text-amber-600" />
                    <span>Monitoring ({q.attempt_count || 0})</span>
                  </button>

                  {q.status === 'draft' && (
                    <button
                      type="button"
                      onClick={() => handlePublishQuiz(q)}
                      className="bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-semibold px-3 py-1.5 rounded-lg flex items-center gap-1 cursor-pointer"
                    >
                      <Send className="w-3 h-3" />
                      <span>Publish</span>
                    </button>
                  )}
                </div>

                <div className="flex items-center gap-1">
                  {setActivePage && (
                    <button
                      type="button"
                      onClick={() => setActivePage('teacher-gradebook')}
                      className="p-1.5 text-slate-400 hover:text-amber-600 hover:bg-amber-50 rounded-lg cursor-pointer"
                      title="Open Gradebook"
                      aria-label="Open Gradebook"
                    >
                      <Award className="w-4 h-4" />
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => handleDeleteQuiz(q)}
                    className="p-1.5 text-slate-400 hover:text-rose-600 hover:bg-rose-50 rounded-lg cursor-pointer"
                    title="Delete quiz"
                    aria-label={`Delete ${q.title}`}
                  >
                    <Trash2 className="w-4 h-4" />
                  </button>
                </div>
              </div>
            </div>
          ))}
        </div>
      )}

      {/* =====================================================================
          CREATE QUIZ + LOCAL OLLAMA AI PDF-TO-QUIZ STUDIO MODAL
      ===================================================================== */}
      {studioOpen && (
        <div className="fixed inset-0 bg-slate-900/60 backdrop-blur-xs flex items-center justify-center p-3 sm:p-5 z-50" role="dialog" aria-modal="true">
          <div className="bg-white rounded-2xl w-full max-w-4xl shadow-2xl border border-slate-200 flex flex-col max-h-[92vh] overflow-hidden">
            <div className="px-6 py-4 border-b border-slate-200 bg-slate-50 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div>
                <h3 className="font-heading font-bold text-base text-slate-900">
                  {studioMode === 'ai' ? 'AI Quiz Generator (Local Ollama)' : 'Create New Quiz'}
                </h3>
                <p className="text-[11px] text-slate-500">
                  Configure duration, passing threshold, attempt monitoring rules, and review questions before publishing.
                </p>
              </div>
              <div className="flex items-center gap-2 self-end sm:self-auto">
                <div className="flex items-center p-1 bg-slate-200/70 rounded-xl text-xs font-semibold">
                  <button
                    type="button"
                    onClick={() => setStudioMode('ai')}
                    className={`px-3 py-1 rounded-lg flex items-center gap-1 cursor-pointer ${studioMode === 'ai' ? 'bg-white text-teal-700 font-bold shadow-xs' : 'text-slate-600'}`}
                  >
                    <Sparkles className="w-3.5 h-3.5" />
                    <span>PDF AI Generator</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setStudioMode('manual')}
                    className={`px-3 py-1 rounded-lg flex items-center gap-1 cursor-pointer ${studioMode === 'manual' ? 'bg-white text-blue-700 font-bold shadow-xs' : 'text-slate-600'}`}
                  >
                    <Edit3 className="w-3.5 h-3.5" />
                    <span>Quiz & Questions ({draftQuestions.length})</span>
                  </button>
                </div>
                <button type="button" onClick={() => setStudioOpen(false)} className="p-1.5 text-slate-400 hover:text-slate-700 rounded-lg cursor-pointer" aria-label="Close">
                  <X className="w-5 h-5" />
                </button>
              </div>
            </div>

            <div className="flex-1 overflow-y-auto p-6 space-y-5 text-xs">
              {/* AI PDF Upload & Generation Controls */}
              {studioMode === 'ai' && (
                <form onSubmit={handleGenerateQuizAI} className="space-y-4 border-b border-slate-200 pb-5">
                  {aiError && (
                    <div className="p-3 rounded-xl bg-rose-50 border border-rose-200 text-rose-800 flex items-center gap-2">
                      <AlertCircle className="w-4 h-4 shrink-0" />
                      <span>{aiError}</span>
                    </div>
                  )}

                  {/* Source Mode Selector: Selected Modules | Entire Class | Upload PDF/Text */}
                  <div className="space-y-2">
                    <span className="block font-semibold text-slate-700">Generate Quiz Based On</span>
                    <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                      {[
                        {
                          id: 'modules',
                          label: 'Selected Module(s)',
                          desc: 'Pick specific modules & PDFs',
                          icon: Layers
                        },
                        {
                          id: 'course',
                          label: 'Entire Class / Course',
                          desc: 'All modules, lessons & materials',
                          icon: BookOpen
                        },
                        {
                          id: 'upload',
                          label: 'Upload PDF / Text',
                          desc: 'Standalone document or notes',
                          icon: Upload
                        }
                      ].map((opt) => {
                        const Icon = opt.icon;
                        const active = aiSourceMode === opt.id;
                        return (
                          <button
                            key={opt.id}
                            type="button"
                            onClick={() => {
                              setAiSourceMode(opt.id);
                              setAiError('');
                            }}
                            className={`text-left p-3 rounded-xl border transition-all cursor-pointer flex items-start gap-2.5 ${
                              active
                                ? 'bg-teal-50 border-teal-500 ring-1 ring-teal-500/30 text-teal-950'
                                : 'bg-slate-50 border-slate-200 text-slate-700 hover:bg-white hover:border-slate-300'
                            }`}
                          >
                            <div className={`p-1.5 rounded-lg shrink-0 ${active ? 'bg-teal-600 text-white' : 'bg-white text-slate-500 border border-slate-200'}`}>
                              <Icon className="w-3.5 h-3.5" />
                            </div>
                            <div className="min-w-0">
                              <span className="font-bold text-xs block">{opt.label}</span>
                              <span className="text-[11px] text-slate-500 block leading-snug">{opt.desc}</span>
                            </div>
                          </button>
                        );
                      })}
                    </div>
                  </div>

                  {/* Class / Course Selector + Module Picker when generating from Class or Selected Modules */}
                  {(aiSourceMode === 'modules' || aiSourceMode === 'course') && (
                    <div className="p-4 rounded-xl bg-slate-50 border border-slate-200 space-y-3">
                      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                        <div className="flex-1">
                          <label className="block text-[11px] font-bold text-slate-700 mb-1">
                            Select Class / Course *
                          </label>
                          <select
                            value={targetCourseId}
                            onChange={(e) => setTargetCourseId(e.target.value)}
                            className="w-full px-3 py-2 bg-white border border-slate-200 rounded-xl font-semibold text-xs text-slate-800"
                          >
                            {courses.map((c) => (
                              <option key={c.id} value={c.id}>
                                {c.course_code} — {c.title}{c.section_name ? ` (${c.section_name})` : ''}
                              </option>
                            ))}
                          </select>
                        </div>

                        {aiSourceMode === 'modules' && courseModules.length > 0 && (
                          <div className="flex items-center gap-2 sm:pt-5 shrink-0">
                            <button
                              type="button"
                              onClick={() => setSelectedModuleIds(courseModules.map((m) => m.id))}
                              className="px-2.5 py-1.5 rounded-lg bg-white border border-slate-200 hover:bg-slate-100 text-[11px] font-semibold text-slate-700 cursor-pointer"
                            >
                              Select All ({courseModules.length})
                            </button>
                            <button
                              type="button"
                              onClick={() => setSelectedModuleIds([])}
                              className="px-2.5 py-1.5 rounded-lg bg-white border border-slate-200 hover:bg-slate-100 text-[11px] font-semibold text-slate-500 cursor-pointer"
                            >
                              Clear
                            </button>
                          </div>
                        )}
                      </div>

                      {loadingCourseModules ? (
                        <p className="text-[11px] text-slate-500 flex items-center gap-2">
                          <RefreshCw className="w-3.5 h-3.5 animate-spin text-teal-600" />
                          Loading modules and lessons for this class…
                        </p>
                      ) : aiSourceMode === 'course' ? (
                        <div className="p-3 rounded-lg bg-white border border-slate-200 flex flex-wrap items-center gap-2 text-[11px] text-slate-600">
                          <BookOpen className="w-4 h-4 text-teal-600 shrink-0" />
                          <span>
                            Will generate quiz items across <strong className="text-slate-900">{courseModules.length} module(s)</strong>,{' '}
                            <strong className="text-slate-900">
                              {courseModules.reduce((sum, m) => sum + (m.lessons?.length || 0), 0)} lesson(s)
                            </strong>
                            , and all attached PDFs/materials in this class.
                          </span>
                        </div>
                      ) : courseModules.length === 0 ? (
                        <div className="p-3 rounded-lg bg-amber-50 border border-amber-200 text-amber-800 text-[11px]">
                          This class has no modules yet. Add modules first or switch to <strong>Upload PDF / Text</strong>.
                        </div>
                      ) : (
                        <div className="space-y-1.5">
                          <span className="block text-[11px] font-semibold text-slate-600">
                            Choose Module(s) to Include ({selectedModuleIds.length} selected)
                          </span>
                          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 max-h-44 overflow-y-auto pr-1">
                            {courseModules.map((mod, idx) => {
                              const checked = selectedModuleIds.includes(mod.id);
                              const lessonCount = mod.lessons?.length || 0;
                              const hasPdf = Boolean(mod.document_path || mod.document_url);
                              return (
                                <label
                                  key={mod.id}
                                  className={`flex items-start gap-2.5 p-2.5 rounded-xl border cursor-pointer transition-colors ${
                                    checked
                                      ? 'bg-teal-50/70 border-teal-400 text-teal-950'
                                      : 'bg-white border-slate-200 text-slate-700 hover:border-slate-300'
                                  }`}
                                >
                                  <input
                                    type="checkbox"
                                    checked={checked}
                                    onChange={() => toggleSelectedModule(mod.id)}
                                    className="mt-0.5 accent-teal-600 cursor-pointer"
                                  />
                                  <div className="min-w-0 flex-1">
                                    <span className="font-semibold text-xs block truncate">
                                      {idx + 1}. {mod.title}
                                    </span>
                                    <span className="text-[10px] text-slate-500 flex items-center gap-2 mt-0.5">
                                      <span>{lessonCount} {lessonCount === 1 ? 'lesson' : 'lessons'}</span>
                                      {hasPdf && (
                                        <span className="inline-flex items-center gap-0.5 text-rose-700 font-semibold">
                                          <FileText className="w-3 h-3" />
                                          PDF attached
                                        </span>
                                      )}
                                    </span>
                                  </div>
                                </label>
                              );
                            })}
                          </div>
                        </div>
                      )}
                    </div>
                  )}

                  {/* Model, Number of Quiz Items (with quick presets!), & Difficulty */}
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                    <div>
                      <label className="block font-semibold text-slate-700 mb-1">Ollama Model</label>
                      <select
                        value={selectedModel}
                        onChange={(e) => setSelectedModel(e.target.value)}
                        className="w-full px-3 py-2 bg-slate-50 border border-slate-200 rounded-xl font-mono font-semibold"
                      >
                        {ollamaStatus.models.length === 0 ? (
                          <option value="">No local models detected</option>
                        ) : (
                          ollamaStatus.models.map((m) => (
                            <option key={m.name} value={m.name}>{m.name}</option>
                          ))
                        )}
                      </select>
                    </div>
                    <div>
                      <label className="block font-semibold text-slate-700 mb-1">Number of Quiz Items (1–30)</label>
                      <div className="flex items-center gap-1.5">
                        {[5, 10, 15, 20].map((preset) => (
                          <button
                            key={preset}
                            type="button"
                            onClick={() => setAiNumQuestions(preset)}
                            className={`px-2 py-2 rounded-lg font-mono text-[11px] font-bold transition-colors cursor-pointer ${
                              Number(aiNumQuestions) === preset
                                ? 'bg-teal-600 text-white'
                                : 'bg-slate-100 hover:bg-slate-200 text-slate-700'
                            }`}
                          >
                            {preset}
                          </button>
                        ))}
                        <input
                          type="number"
                          min={1}
                          max={30}
                          value={aiNumQuestions}
                          onChange={(e) => setAiNumQuestions(e.target.value)}
                          aria-label="Custom number of quiz items"
                          className="w-16 px-2 py-2 bg-slate-50 border border-slate-200 rounded-xl font-mono font-bold text-center"
                        />
                      </div>
                    </div>
                    <div>
                      <label className="block font-semibold text-slate-700 mb-1">Difficulty</label>
                      <select
                        value={aiDifficulty}
                        onChange={(e) => setAiDifficulty(e.target.value)}
                        className="w-full px-3 py-2 bg-slate-50 border border-slate-200 rounded-xl font-semibold"
                      >
                        <option value="foundational">Foundational</option>
                        <option value="intermediate">Intermediate</option>
                        <option value="advanced">Advanced</option>
                      </select>
                    </div>
                  </div>

                  {/* Supported Question Types */}
                  <div>
                    <span className="block font-semibold text-slate-700 mb-1.5">Question Types to Generate</span>
                    <div className="flex flex-wrap gap-2">
                      {['multiple_choice', 'true_false', 'identification'].map((type) => (
                        <label
                          key={type}
                          className={`flex items-center gap-2 px-3 py-2 rounded-xl border cursor-pointer font-semibold ${
                            aiTypes.includes(type)
                              ? 'bg-teal-50 border-teal-400 text-teal-900'
                              : 'bg-slate-50 border-slate-200 text-slate-600'
                          }`}
                        >
                          <input
                            type="checkbox"
                            checked={aiTypes.includes(type)}
                            onChange={() => toggleAiType(type)}
                            className="accent-teal-600"
                          />
                          <span>{QUESTION_TYPE_LABELS[type]}</span>
                        </label>
                      ))}
                    </div>
                  </div>

                  {aiSourceMode === 'upload' && (
                    <>
                      <div>
                        <label className="block font-semibold text-slate-700 mb-1">Upload PDF / Text Document</label>
                        <label className="flex flex-col items-center justify-center gap-1 p-4 border-2 border-dashed border-slate-300 hover:border-teal-400 bg-slate-50 rounded-xl cursor-pointer text-center">
                          <Upload className="w-5 h-5 text-teal-600" />
                          <span className="font-semibold text-slate-800">
                            {aiFile ? `Selected: ${aiFile.name}` : 'Click to upload PDF, TXT, or MD material'}
                          </span>
                          <input
                            type="file"
                            accept=".pdf,.txt,.md,application/pdf,text/plain"
                            onChange={(e) => setAiFile(e.target.files?.[0] || null)}
                            className="hidden"
                          />
                        </label>
                      </div>

                      <div>
                        <label className="block font-semibold text-slate-700 mb-1">Or Paste Source Material</label>
                        <textarea
                          rows={3}
                          value={aiRawText}
                          onChange={(e) => setAiRawText(e.target.value)}
                          placeholder="Paste lesson reading or notes to generate grounded questions…"
                          className="w-full px-3 py-2 bg-slate-50 border border-slate-200 rounded-xl"
                        />
                      </div>
                    </>
                  )}

                  {aiGenerating && (
                    <div className="p-3.5 rounded-xl bg-teal-50/70 border border-teal-200 space-y-2">
                      <div className="flex items-center justify-between text-teal-900 font-semibold text-xs">
                        <span className="flex items-center gap-2">
                          <div className="w-3.5 h-3.5 border-2 border-teal-600 border-t-transparent rounded-full animate-spin shrink-0" />
                          <span>{aiStageText || 'Analyzing document & generating…'}</span>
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
                      <span className="font-bold text-slate-800">Extraction &amp; Verification:</span>
                      <span className="px-2 py-0.5 bg-white border border-slate-200 rounded font-mono">{aiDiagnostics.extraction.extractionRoute}</span>
                      <span>{aiDiagnostics.extraction.pageCount} page(s)</span>
                      <span>• {aiDiagnostics.extraction.chunksCount} chunk(s)</span>
                      {aiDiagnostics.extraction.ocrPages > 0 && <span className="text-amber-700 font-semibold">• {aiDiagnostics.extraction.ocrPages} OCR</span>}
                      {aiDiagnostics.validation?.avgGroundingScore > 0 && (
                        <span className="text-emerald-700 font-semibold">• {aiDiagnostics.validation.avgGroundingScore}% grounded</span>
                      )}
                      {aiDiagnostics.validation?.duplicatesRemoved > 0 && (
                        <span>• {aiDiagnostics.validation.duplicatesRemoved} duplicate(s) filtered</span>
                      )}
                    </div>
                  )}

                  <div className="flex items-center justify-between">
                    <span className="text-[11px] text-slate-500">
                      Questions will appear below for full review and editing before publishing.
                    </span>
                    <button
                      type="submit"
                      disabled={aiGenerating || !ollamaStatus.available}
                      className="bg-teal-600 hover:bg-teal-700 disabled:opacity-50 text-white font-semibold px-5 py-2 rounded-xl flex items-center gap-2 cursor-pointer"
                    >
                      {aiGenerating ? <RefreshCw className="w-4 h-4 animate-spin" /> : <Sparkles className="w-4 h-4" />}
                      <span>{aiGenerating ? 'Analyzing document & generating…' : 'Generate questions'}</span>
                    </button>
                  </div>
                </form>
              )}

              {/* Quiz Configuration Section (Always visible so teacher can review settings + generated questions) */}
              <div className="space-y-4">
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                  <div>
                    <label className="block font-semibold text-slate-700 mb-1">Target Course *</label>
                    <select
                      value={targetCourseId}
                      onChange={(e) => setTargetCourseId(e.target.value)}
                      className="w-full px-3 py-2 bg-slate-50 border border-slate-200 rounded-xl font-semibold"
                    >
                      {courses.map((c) => (
                        <option key={c.id} value={c.id}>{c.course_code} — {c.title}</option>
                      ))}
                    </select>
                  </div>
                  <div className="sm:col-span-2">
                    <label className="block font-semibold text-slate-700 mb-1">Quiz Title *</label>
                    <input
                      type="text"
                      required
                      value={title}
                      onChange={(e) => setTitle(e.target.value)}
                      placeholder="e.g. Module 2 Assessment: Relational Database Normalization"
                      className="w-full px-3 py-2 bg-slate-50 border border-slate-200 rounded-xl font-semibold"
                    />
                  </div>
                </div>

                <div>
                  <label className="block font-semibold text-slate-700 mb-1">Instructions</label>
                  <textarea
                    rows={2}
                    value={instructions}
                    onChange={(e) => setInstructions(e.target.value)}
                    placeholder="Instructions shown to students before starting the quiz…"
                    className="w-full px-3 py-2 bg-slate-50 border border-slate-200 rounded-xl"
                  />
                </div>

                <div className="grid grid-cols-3 gap-3">
                  <div>
                    <label className="block font-semibold text-slate-700 mb-1">Duration (mins)</label>
                    <input type="number" min={1} max={180} value={timeLimit} onChange={(e) => setTimeLimit(e.target.value)} className="w-full px-3 py-2 bg-slate-50 border border-slate-200 rounded-xl font-mono font-bold" />
                  </div>
                  <div>
                    <label className="block font-semibold text-slate-700 mb-1">Passing Score (%)</label>
                    <input type="number" min={1} max={100} value={passingScore} onChange={(e) => setPassingScore(e.target.value)} className="w-full px-3 py-2 bg-slate-50 border border-slate-200 rounded-xl font-mono font-bold" />
                  </div>
                  <div>
                    <label className="block font-semibold text-slate-700 mb-1">Max Attempts</label>
                    <input type="number" min={1} max={10} value={maxAttempts} onChange={(e) => setMaxAttempts(e.target.value)} className="w-full px-3 py-2 bg-slate-50 border border-slate-200 rounded-xl font-mono font-bold" />
                  </div>
                </div>

                {/* Attempt Monitoring & Violation Restrictions Config */}
                <div className="p-4 rounded-xl bg-slate-50 border border-slate-200 space-y-3">
                  {aiGenerating && (
                    <div className="p-3.5 rounded-xl bg-teal-50/70 border border-teal-200 space-y-2">
                      <div className="flex items-center justify-between text-teal-900 font-semibold text-xs">
                        <span className="flex items-center gap-2">
                          <div className="w-3.5 h-3.5 border-2 border-teal-600 border-t-transparent rounded-full animate-spin shrink-0" />
                          <span>{aiStageText || 'Analyzing document & generating…'}</span>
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
                      <span className="font-bold text-slate-800">Extraction &amp; Verification:</span>
                      <span className="px-2 py-0.5 bg-white border border-slate-200 rounded font-mono">{aiDiagnostics.extraction.extractionRoute}</span>
                      <span>{aiDiagnostics.extraction.pageCount} page(s)</span>
                      <span>• {aiDiagnostics.extraction.chunksCount} chunk(s)</span>
                      {aiDiagnostics.extraction.ocrPages > 0 && <span className="text-amber-700 font-semibold">• {aiDiagnostics.extraction.ocrPages} OCR</span>}
                      {aiDiagnostics.validation?.avgGroundingScore > 0 && (
                        <span className="text-emerald-700 font-semibold">• {aiDiagnostics.validation.avgGroundingScore}% grounded</span>
                      )}
                      {aiDiagnostics.validation?.duplicatesRemoved > 0 && (
                        <span>• {aiDiagnostics.validation.duplicatesRemoved} duplicate(s) filtered</span>
                      )}
                    </div>
                  )}

                  <div className="flex items-center justify-between">
                    <div className="flex items-center gap-2">
                      <ShieldAlert className="w-4 h-4 text-teal-600" />
                      <span className="font-bold text-slate-800">Attempt Monitoring & Focus Restrictions</span>
                    </div>
                    <label className="flex items-center gap-2 cursor-pointer font-semibold text-slate-700">
                      <input
                        type="checkbox"
                        checked={monitoringEnabled}
                        onChange={(e) => setMonitoringEnabled(e.target.checked)}
                        className="w-4 h-4 accent-teal-600"
                      />
                      <span>Enable monitoring</span>
                    </label>
                  </div>

                  {monitoringEnabled && (
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-1">
                      <div>
                        <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                          Maximum Permitted Violations (Tab switches / focus loss)
                        </label>
                        <input
                          type="number"
                          min={1}
                          max={20}
                          value={maxViolations}
                          onChange={(e) => setMaxViolations(e.target.value)}
                          className="w-full px-3 py-1.5 bg-white border border-slate-200 rounded-lg font-mono font-bold"
                        />
                      </div>
                      <div>
                        <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                          Action When Limit Reached
                        </label>
                        <select
                          value={violationAction}
                          onChange={(e) => setViolationAction(e.target.value)}
                          className="w-full px-3 py-1.5 bg-white border border-slate-200 rounded-lg font-semibold"
                        >
                          <option value="auto_submit">Automatically submit quiz</option>
                          <option value="lock">Lock quiz attempt for teacher review</option>
                          <option value="warn">Record warning & allow completion</option>
                        </select>
                      </div>
                    </div>
                  )}
                </div>

                {/* Editable Draft Questions Pool */}
                <div className="space-y-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <h4 className="font-heading font-bold text-sm text-slate-900">
                      Questions Review ({draftQuestions.length})
                    </h4>
                    <div className="flex items-center gap-1.5">
                      <button type="button" onClick={() => addBlankDraftQuestion('multiple_choice')} className="px-2.5 py-1 rounded-lg bg-slate-100 hover:bg-slate-200 font-semibold text-slate-700 cursor-pointer">
                        + Multiple Choice
                      </button>
                      <button type="button" onClick={() => addBlankDraftQuestion('true_false')} className="px-2.5 py-1 rounded-lg bg-slate-100 hover:bg-slate-200 font-semibold text-slate-700 cursor-pointer">
                        + True/False
                      </button>
                      <button type="button" onClick={() => addBlankDraftQuestion('identification')} className="px-2.5 py-1 rounded-lg bg-slate-100 hover:bg-slate-200 font-semibold text-slate-700 cursor-pointer">
                        + Identification
                      </button>
                    </div>
                  </div>

                  {draftQuestions.map((dq, qIdx) => (
                    <div key={qIdx} className="p-4 rounded-xl border border-slate-200 bg-white space-y-2.5">
                      <div className="flex items-center justify-between gap-2">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="font-mono font-bold text-[11px] text-blue-700 bg-blue-50 px-2 py-0.5 rounded">
                            Q{qIdx + 1}
                          </span>
                          <span className="text-[10px] font-semibold uppercase text-slate-600 bg-slate-100 px-2 py-0.5 rounded">
                            {QUESTION_TYPE_LABELS[dq.question_type] || dq.question_type}
                          </span>
                          {dq.source_page && (
                            <span className="text-[10px] font-mono font-semibold text-indigo-700 bg-indigo-50 border border-indigo-200/70 px-2 py-0.5 rounded">
                              Source: Page {dq.source_page}
                            </span>
                          )}
                          {dq.answer_verified !== undefined && (
                            <span className={`text-[10px] font-semibold px-2 py-0.5 rounded ${
                              dq.answer_verified
                                ? 'bg-emerald-50 text-emerald-700 border border-emerald-200/70'
                                : 'bg-amber-50 text-amber-800 border border-amber-200/70'
                            }`}>
                              {dq.answer_verified ? `Verified (${dq.grounding_score ?? 100}%)` : 'Review answer'}
                            </span>
                          )}
                        </div>
                        <div className="flex items-center gap-2">
                          <input
                            type="number"
                            min={1}
                            max={100}
                            value={dq.points}
                            onChange={(e) => updateDraftQuestion(qIdx, { points: parseInt(e.target.value, 10) || 10 })}
                            className="w-16 px-2 py-1 bg-slate-50 border border-slate-200 rounded text-center font-mono font-bold"
                            aria-label="Question points"
                          />
                          <span className="text-[11px] text-slate-400">pts</span>
                          <button type="button" onClick={() => removeDraftQuestion(qIdx)} className="text-slate-400 hover:text-rose-600 cursor-pointer" aria-label="Remove question">
                            <Trash2 className="w-4 h-4" />
                          </button>
                        </div>
                      </div>

                      <input
                        type="text"
                        value={dq.question_text}
                        onChange={(e) => updateDraftQuestion(qIdx, { question_text: e.target.value })}
                        placeholder="Question prompt…"
                        className="w-full px-3 py-2 bg-slate-50 border border-slate-200 rounded-lg font-semibold"
                      />

                      {dq.question_type === 'identification' ? (
                        <div>
                          <label className="block text-[11px] font-semibold text-emerald-700 mb-1">Expected Correct Answer</label>
                          <input
                            type="text"
                            value={dq.correct_answer || ''}
                            onChange={(e) => updateDraftQuestion(qIdx, { correct_answer: e.target.value })}
                            placeholder="Exact term or concept…"
                            className="w-full px-3 py-1.5 bg-emerald-50/60 border border-emerald-200 rounded-lg font-semibold text-emerald-900"
                          />
                        </div>
                      ) : (
                        <div className="space-y-1.5">
                          {(dq.choices || []).map((ch, cIdx) => (
                            <div key={cIdx} className="flex items-center gap-2">
                              <input
                                type="radio"
                                name={`draft-correct-${qIdx}`}
                                checked={Boolean(ch.isCorrect)}
                                onChange={() => updateDraftChoice(qIdx, cIdx, { isCorrect: true })}
                                className="accent-emerald-600 cursor-pointer"
                              />
                              <input
                                type="text"
                                value={ch.text}
                                onChange={(e) => updateDraftChoice(qIdx, cIdx, { text: e.target.value })}
                                placeholder={`Choice ${cIdx + 1}`}
                                className={`flex-1 px-2.5 py-1.5 rounded-lg border text-xs ${
                                  ch.isCorrect ? 'bg-emerald-50/70 border-emerald-300 font-semibold text-emerald-900' : 'bg-slate-50 border-slate-200'
                                }`}
                              />
                            </div>
                          ))}
                        </div>
                      )}

                      <input
                        type="text"
                        value={dq.explanation || ''}
                        onChange={(e) => updateDraftQuestion(qIdx, { explanation: e.target.value })}
                        placeholder="Answer explanation (shown after submission)…"
                        className="w-full px-3 py-1.5 bg-slate-50 border border-slate-200 rounded-lg text-[11px] text-slate-600"
                      />
                      {dq.source_excerpt && (
                        <p className="text-[11px] text-slate-500 bg-slate-50 border border-slate-200/70 rounded-lg px-3 py-1.5">
                          <span className="font-semibold text-slate-700">Supporting Source (p. {dq.source_page || 1}):</span> &ldquo;{dq.source_excerpt}&rdquo;
                        </p>
                      )}
                    </div>
                  ))}
                </div>
              </div>
            </div>

            <div className="px-6 py-3.5 border-t border-slate-200 bg-white flex items-center justify-between gap-2">
              <button type="button" onClick={() => setStudioOpen(false)} className="px-4 py-2 text-slate-600 font-semibold hover:bg-slate-100 rounded-xl text-xs cursor-pointer">
                Cancel
              </button>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => handleSaveQuiz('draft')}
                  disabled={savingQuiz || !title.trim()}
                  className="px-4 py-2 border border-slate-300 text-slate-700 hover:bg-slate-50 disabled:opacity-50 font-semibold rounded-xl text-xs cursor-pointer"
                >
                  Save draft
                </button>
                <button
                  type="button"
                  onClick={() => handleSaveQuiz('published')}
                  disabled={savingQuiz || !title.trim()}
                  className="bg-blue-600 hover:bg-blue-700 disabled:opacity-50 text-white font-semibold px-5 py-2 rounded-xl text-xs flex items-center gap-1.5 cursor-pointer"
                >
                  <Send className="w-3.5 h-3.5" />
                  <span>{savingQuiz ? 'Saving…' : 'Approve & Publish Quiz'}</span>
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Manage Questions Modal (Multiple Choice, True/False, Identification) */}
      {manageQuiz && (
        <div className="fixed inset-0 bg-slate-900/60 backdrop-blur-xs flex items-center justify-center p-4 z-50" role="dialog" aria-modal="true">
          <div className="bg-white rounded-2xl w-full max-w-3xl shadow-2xl border border-slate-200 flex flex-col max-h-[90vh] overflow-hidden">
            <div className="px-6 py-4 border-b border-slate-200 flex items-center justify-between">
              <div>
                <h3 className="font-heading font-bold text-base text-slate-900">
                  Question Pool — {manageQuiz.title}
                </h3>
                <p className="text-[11px] text-slate-500">{manageQuizQuestions.length} questions configured</p>
              </div>
              <button type="button" onClick={() => setManageQuiz(null)} className="p-1.5 text-slate-400 hover:text-slate-700 rounded-lg cursor-pointer" aria-label="Close">
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="flex-1 overflow-y-auto p-6 space-y-5 text-xs">
              {/* Existing Questions */}
              <div className="space-y-2.5">
                {manageQuizQuestions.map((q, idx) => (
                  <div key={q.id} className="p-3.5 rounded-xl border border-slate-200 bg-slate-50/70 space-y-1.5">
                    <div className="flex items-start justify-between gap-2">
                      <div>
                        <span className="text-[10px] font-bold uppercase text-blue-700 bg-blue-50 px-2 py-0.5 rounded mr-2">
                          {QUESTION_TYPE_LABELS[q.question_type] || q.question_type}
                        </span>
                        <span className="font-semibold text-slate-900">{idx + 1}. {q.question_text}</span>
                      </div>
                      <button type="button" onClick={() => handleDeleteQuestion(q.id)} className="text-slate-400 hover:text-rose-600 cursor-pointer shrink-0" aria-label="Delete question">
                        <Trash2 className="w-4 h-4" />
                      </button>
                    </div>
                    {q.question_type === 'identification' ? (
                      <p className="text-[11px] text-emerald-700 font-semibold">Answer: {q.correct_answer}</p>
                    ) : (
                      <div className="flex flex-wrap gap-1.5 pt-1">
                        {(q.choices || []).map((c) => (
                          <span key={c.id} className={`px-2 py-0.5 rounded text-[11px] ${c.is_correct ? 'bg-emerald-100 text-emerald-800 font-bold' : 'bg-white border border-slate-200 text-slate-600'}`}>
                            {c.choice_text}
                          </span>
                        ))}
                      </div>
                    )}
                  </div>
                ))}
              </div>

              {/* Add Question Form */}
              <form onSubmit={handleAddSingleQuestion} className="p-4 rounded-xl border border-slate-200 bg-white space-y-3">
                <h4 className="font-heading font-bold text-sm text-slate-900">Add Question</h4>
                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label className="block font-semibold text-slate-700 mb-1">Question Type</label>
                    <select
                      value={newQType}
                      onChange={(e) => handleChangeNewQType(e.target.value)}
                      className="w-full px-3 py-2 bg-slate-50 border border-slate-200 rounded-xl font-semibold"
                    >
                      <option value="multiple_choice">Multiple Choice</option>
                      <option value="true_false">True / False</option>
                      <option value="identification">Identification</option>
                    </select>
                  </div>
                  <div>
                    <label className="block font-semibold text-slate-700 mb-1">Points</label>
                    <input type="number" min={1} max={100} value={newQPoints} onChange={(e) => setNewQPoints(e.target.value)} className="w-full px-3 py-2 bg-slate-50 border border-slate-200 rounded-xl font-mono font-bold" />
                  </div>
                </div>

                <input
                  type="text"
                  required
                  value={newQText}
                  onChange={(e) => setNewQText(e.target.value)}
                  placeholder="Enter question text…"
                  className="w-full px-3 py-2 bg-slate-50 border border-slate-200 rounded-xl"
                />

                {newQType === 'identification' ? (
                  <input
                    type="text"
                    required
                    value={newQCorrectAnswer}
                    onChange={(e) => setNewQCorrectAnswer(e.target.value)}
                    placeholder="Expected exact answer (case-insensitive matching)…"
                    className="w-full px-3 py-2 bg-emerald-50 border border-emerald-200 rounded-xl font-semibold text-emerald-900"
                  />
                ) : (
                  <div className="space-y-1.5">
                    {newQChoices.map((ch, idx) => (
                      <div key={idx} className="flex items-center gap-2">
                        <input
                          type="radio"
                          name="newq-correct"
                          checked={ch.isCorrect}
                          onChange={() => setNewQChoices((prev) => prev.map((c, i) => ({ ...c, isCorrect: i === idx })))}
                          className="accent-emerald-600 cursor-pointer"
                        />
                        <input
                          type="text"
                          required
                          value={ch.text}
                          readOnly={newQType === 'true_false'}
                          onChange={(e) => setNewQChoices((prev) => prev.map((c, i) => (i === idx ? { ...c, text: e.target.value } : c)))}
                          placeholder={`Option ${idx + 1}`}
                          className="flex-1 px-3 py-1.5 bg-slate-50 border border-slate-200 rounded-lg"
                        />
                      </div>
                    ))}
                  </div>
                )}

                <input
                  type="text"
                  value={newQExplanation}
                  onChange={(e) => setNewQExplanation(e.target.value)}
                  placeholder="Explanation (optional)…"
                  className="w-full px-3 py-2 bg-slate-50 border border-slate-200 rounded-xl"
                />

                <div className="flex justify-end">
                  <button type="submit" disabled={addingQ} className="bg-blue-600 hover:bg-blue-700 text-white font-semibold px-4 py-2 rounded-xl cursor-pointer">
                    {addingQ ? 'Adding…' : 'Add question'}
                  </button>
                </div>
              </form>
            </div>
          </div>
        </div>
      )}

      {/* Attempt Monitoring & Violations Inspector Modal */}
      {attemptsModalQuiz && (
        <div className="fixed inset-0 bg-slate-900/60 backdrop-blur-xs flex items-center justify-center p-4 z-50" role="dialog" aria-modal="true">
          <div className="bg-white rounded-2xl w-full max-w-3xl shadow-2xl border border-slate-200 flex flex-col max-h-[88vh] overflow-hidden">
            <div className="px-6 py-4 border-b border-slate-200 flex items-center justify-between">
              <div>
                <h3 className="font-heading font-bold text-base text-slate-900 flex items-center gap-2">
                  <ShieldAlert className="w-4 h-4 text-amber-600" />
                  <span>Attempt Monitoring Log — {attemptsModalQuiz.title}</span>
                </h3>
                <p className="text-[11px] text-slate-500">
                  Review scores, tab-switch / focus-loss violations, and separate telemetry events (page refreshes or network interruptions).
                </p>
              </div>
              <button type="button" onClick={() => setAttemptsModalQuiz(null)} className="p-1.5 text-slate-400 hover:text-slate-700 rounded-lg cursor-pointer" aria-label="Close">
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="flex-1 overflow-y-auto p-6 space-y-4 text-xs">
              {loadingAttempts ? (
                <div className="py-10 text-center text-slate-400">Loading attempt logs…</div>
              ) : attemptsData.length === 0 ? (
                <div className="py-10 text-center text-slate-500 border border-dashed border-slate-200 rounded-xl">
                  No student attempts recorded for this quiz yet.
                </div>
              ) : (
                attemptsData.map((att) => (
                  <div key={att.id} className="p-4 rounded-xl border border-slate-200 bg-slate-50/70 space-y-3">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div>
                        <p className="font-bold text-slate-900">{att.student_name} <span className="font-normal text-slate-500">({att.student_email})</span></p>
                        <p className="text-[11px] text-slate-500">
                          Attempt #{att.attempt_number} • Started {formatPhDate(att.started_at, true)}
                        </p>
                      </div>
                      <div className="flex items-center gap-2">
                        <span className="px-2.5 py-1 rounded-lg bg-white border border-slate-200 font-mono font-bold text-slate-800">
                          {att.score ?? 0} / {att.max_score ?? 0}
                        </span>
                        <span className={`px-2.5 py-1 rounded-lg font-bold text-[11px] ${
                          att.violation_count > 0 ? 'bg-rose-50 text-rose-700 border border-rose-200' : 'bg-emerald-50 text-emerald-700 border border-emerald-200'
                        }`}>
                          {att.violation_count || 0} / {attemptsModalQuiz.max_violations || 3} violations
                        </span>
                        <span className="px-2 py-1 rounded-lg bg-slate-200 text-slate-700 text-[10px] font-bold uppercase">
                          {String(att.status).replace('_', ' ')}
                        </span>
                      </div>
                    </div>

                    {att.locked_reason && (
                      <p className="text-[11px] text-rose-700 bg-rose-50 px-3 py-1.5 rounded-lg border border-rose-200">
                        {att.locked_reason}
                      </p>
                    )}

                    {att.events && att.events.length > 0 && (
                      <div className="bg-white border border-slate-200 rounded-lg divide-y divide-slate-100">
                        {att.events.map((ev) => (
                          <div key={ev.id} className="px-3 py-2 flex items-center justify-between gap-2 text-[11px]">
                            <div className="flex items-center gap-2">
                              <span className={`px-1.5 py-0.5 rounded font-semibold uppercase text-[10px] ${
                                ev.is_violation ? 'bg-rose-100 text-rose-800' : 'bg-slate-100 text-slate-600'
                              }`}>
                                {ev.is_violation ? 'Violation' : 'Telemetry'}
                              </span>
                              <span className="font-mono font-semibold text-slate-800">{ev.event_type}</span>
                              {ev.details && <span className="text-slate-500">— {ev.details}</span>}
                            </div>
                            <span className="font-mono text-slate-400 shrink-0">
                              {new Date(ev.occurred_at).toLocaleTimeString()}
                            </span>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                ))
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
