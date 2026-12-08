import React, { useState, useEffect, useRef, useCallback } from 'react';
import {
  Award, Clock, CheckCircle, XCircle, ArrowRight, ArrowLeft,
  AlertTriangle, HelpCircle, ShieldAlert, ShieldCheck, Lock,
  WifiOff, RefreshCw, Info, X, Play, Flag, Sparkles
} from 'lucide-react';

function getSessionKey(quizId) {
  return `learnspace_quiz_session_${quizId}`;
}

function getDraftAnswersKey(attemptId) {
  return `learnspace_quiz_answers_${attemptId}`;
}

function formatTimer(seconds) {
  const safe = Math.max(0, Number(seconds) || 0);
  const mins = Math.floor(safe / 60);
  const secs = safe % 60;
  return `${mins.toString().padStart(2, '0')}:${secs.toString().padStart(2, '0')}`;
}

function formatActionLabel(action) {
  if (action === 'lock') return 'lock the attempt immediately';
  if (action === 'warn') return 'log warnings for instructor review';
  return 'automatically submit your current answers';
}

const OPTION_LETTERS = ['A', 'B', 'C', 'D', 'E', 'F'];

export default function StudentQuizzes({ onAchievementsUnlocked }) {
  const [quizzes, setQuizzes] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  // Pre-quiz confirmation & disclosure modal
  const [pendingStartQuiz, setPendingStartQuiz] = useState(null);
  const [startingAttempt, setStartingAttempt] = useState(false);

  // Active Runner Modal State
  const [activeQuiz, setActiveQuiz] = useState(null);
  const [activeQuizData, setActiveQuizData] = useState(null);
  const [attemptMeta, setAttemptMeta] = useState(null);
  const [currentQuestionIdx, setCurrentQuestionIdx] = useState(0);
  const [selectedAnswers, setSelectedAnswers] = useState({});
  const [flaggedQuestions, setFlaggedQuestions] = useState({});
  const [timeLeft, setTimeLeft] = useState(600);
  const [submitting, setSubmitting] = useState(false);
  const [confirmExitOpen, setConfirmExitOpen] = useState(false);
  const [confirmSubmitOpen, setConfirmSubmitOpen] = useState(false);
  const [result, setResult] = useState(null);
  const [lockedNotice, setLockedNotice] = useState(null);

  // Monitoring UI feedback state
  const [violationCount, setViolationCount] = useState(0);
  const [warningToast, setWarningToast] = useState(null);
  const [isOffline, setIsOffline] = useState(typeof navigator !== 'undefined' ? !navigator.onLine : false);
  const [resumedBanner, setResumedBanner] = useState(false);

  // Refs isolated from React re-renders so ordinary interactions NEVER falsely trigger monitoring
  const answersRef = useRef({});
  const activeQuizDataRef = useRef(null);
  const attemptMetaRef = useRef(null);
  const submittingRef = useRef(false);
  const isTerminalRef = useRef(false);
  const submitQuizRef = useRef(null);

  useEffect(() => {
    answersRef.current = selectedAnswers;
    if (attemptMeta?.attemptId && !result && !lockedNotice) {
      try {
        sessionStorage.setItem(getDraftAnswersKey(attemptMeta.attemptId), JSON.stringify(selectedAnswers));
      } catch {
        // Ignore storage quota errors
      }
    }
  }, [selectedAnswers, attemptMeta?.attemptId, result, lockedNotice]);

  useEffect(() => {
    activeQuizDataRef.current = activeQuizData;
  }, [activeQuizData]);

  useEffect(() => {
    attemptMetaRef.current = attemptMeta;
  }, [attemptMeta]);

  useEffect(() => {
    isTerminalRef.current = Boolean(result || lockedNotice);
  }, [result, lockedNotice]);

  // Lock background body scroll while any quiz modal is open
  const isModalOpen = Boolean(pendingStartQuiz || activeQuizData || lockedNotice || result);
  useEffect(() => {
    if (!isModalOpen) return undefined;
    const prev = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      document.body.style.overflow = prev;
    };
  }, [isModalOpen]);

  const loadQuizzes = useCallback(async () => {
    try {
      const token = localStorage.getItem('learnspace_token');
      const res = await fetch('/api/quizzes', {
        headers: { Authorization: `Bearer ${token}` }
      });
      if (res.ok) {
        setQuizzes(await res.json());
      } else {
        setError('Could not load quizzes.');
      }
    } catch (err) {
      console.error(err);
      setError('Network error while loading quizzes.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadQuizzes();
  }, [loadQuizzes]);

  const submitQuiz = useCallback(async ({ autoSubmitted = false, reason = null } = {}) => {
    const quizData = activeQuizDataRef.current;
    const meta = attemptMetaRef.current;
    if (!quizData || submittingRef.current || isTerminalRef.current) return;

    submittingRef.current = true;
    setSubmitting(true);
    setConfirmSubmitOpen(false);
    setConfirmExitOpen(false);
    try {
      const token = localStorage.getItem('learnspace_token');
      const currentAnswers = answersRef.current || {};
      const answersPayload = (quizData.questions || []).map((q) => {
        const ans = currentAnswers[q.id];
        if (q.question_type === 'identification' || q.question_type === 'short_answer') {
          return {
            question_id: q.id,
            selected_choice_id: null,
            answer_text: typeof ans?.text === 'string' ? ans.text : ''
          };
        }
        return {
          question_id: q.id,
          selected_choice_id: ans?.choiceId || null,
          answer_text: null
        };
      });

      const res = await fetch(`/api/quizzes/${quizData.id}/submit`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`
        },
        body: JSON.stringify({
          answers: answersPayload,
          attemptId: meta?.attemptId || null,
          autoSubmitted,
          reason
        })
      });

      const resData = await res.json();
      if (res.ok) {
        try {
          sessionStorage.removeItem(getSessionKey(quizData.id));
          if (meta?.attemptId) sessionStorage.removeItem(getDraftAnswersKey(meta.attemptId));
        } catch {
          // ignore
        }
        setResult({ ...resData, autoSubmitted, reason });
        setWarningToast(null);
        await loadQuizzes();
        if (Array.isArray(resData.newlyUnlocked) && resData.newlyUnlocked.length > 0) {
          onAchievementsUnlocked?.(resData.newlyUnlocked);
        }
      } else {
        setError(resData.error || 'Could not submit quiz answers.');
      }
    } catch (err) {
      console.error('Quiz submit error:', err);
      setError('Network error while submitting quiz. Please retry.');
    } finally {
      submittingRef.current = false;
      setSubmitting(false);
    }
  }, [loadQuizzes, onAchievementsUnlocked]);

  useEffect(() => {
    submitQuizRef.current = submitQuiz;
  }, [submitQuiz]);

  // Countdown Timer Effect (stable — never resets when answers change)
  const activeAttemptId = attemptMeta?.attemptId || null;
  const isTerminal = Boolean(result || lockedNotice);

  useEffect(() => {
    if (!activeAttemptId || isTerminal) return undefined;
    const interval = setInterval(() => {
      setTimeLeft((prev) => {
        if (prev <= 1) {
          clearInterval(interval);
          if (submitQuizRef.current) {
            submitQuizRef.current({
              autoSubmitted: true,
              reason: 'Quiz time limit expired.'
            });
          }
          return 0;
        }
        return prev - 1;
      });
    }, 1000);
    return () => clearInterval(interval);
  }, [activeAttemptId, isTerminal]);

  // Attempt Monitoring Effect — mounted ONCE per activeAttemptId
  const monitoringEnabled = Boolean(attemptMeta?.monitoringEnabled);

  useEffect(() => {
    if (!activeAttemptId || isTerminal) return undefined;

    const mountTime = Date.now();
    const STARTUP_GRACE_MS = 1200;
    const DEDUPE_WINDOW_MS = 2500;
    let lastViolationTs = 0;
    let leftAtTs = null;
    let blurConfirmTimer = null;

    const postEvent = async (eventType, details = null, durationMs = null) => {
      if (isTerminalRef.current || submittingRef.current) return null;
      try {
        const token = localStorage.getItem('learnspace_token');
        const res = await fetch(`/api/quizzes/attempts/${activeAttemptId}/events`, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${token}`
          },
          body: JSON.stringify({
            event_type: eventType,
            duration_ms: durationMs,
            details
          })
        });
        if (!res.ok) return null;
        return await res.json();
      } catch {
        return null;
      }
    };

    const recordViolation = async (eventType, humanReason) => {
      if (!monitoringEnabled || isTerminalRef.current || submittingRef.current) return;
      const now = Date.now();
      if (now - mountTime < STARTUP_GRACE_MS) return;
      if (now - lastViolationTs < DEDUPE_WINDOW_MS) return;
      lastViolationTs = now;
      leftAtTs = now;

      const data = await postEvent(eventType, humanReason);
      if (!data) return;

      const count = data.violationCount ?? 0;
      const max = data.maxViolations ?? attemptMetaRef.current?.maxViolations ?? 3;
      setViolationCount(count);

      const timeStr = new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' });
      setWarningToast({ time: timeStr, count, max, reason: humanReason });

      if (data.limitReached) {
        if (data.action === 'lock' || data.status === 'locked') {
          try {
            if (activeQuizDataRef.current?.id) {
              sessionStorage.removeItem(getSessionKey(activeQuizDataRef.current.id));
            }
            sessionStorage.removeItem(getDraftAnswersKey(activeAttemptId));
          } catch {
            // ignore
          }
          setLockedNotice({
            violationCount: count,
            maxViolations: max,
            message: `This quiz attempt was locked after ${count} of ${max} permitted focus-change events were recorded.`
          });
          loadQuizzes();
        } else if (data.action === 'auto_submit') {
          if (submitQuizRef.current) {
            submitQuizRef.current({
              autoSubmitted: true,
              reason: `Automatically submitted after reaching ${count}/${max} monitoring events.`
            });
          }
        }
      }
    };

    const handleVisibilityChange = () => {
      if (document.visibilityState === 'hidden') {
        if (blurConfirmTimer) {
          clearTimeout(blurConfirmTimer);
          blurConfirmTimer = null;
        }
        recordViolation('tab_switch', 'Switched browser tab or minimized window during quiz.');
      } else if (document.visibilityState === 'visible' && leftAtTs) {
        const awayMs = Date.now() - leftAtTs;
        leftAtTs = null;
        postEvent('window_focus', 'Returned to quiz tab.', awayMs);
      }
    };

    const handleWindowBlur = () => {
      if (!monitoringEnabled || document.visibilityState === 'hidden') return;
      if (blurConfirmTimer) clearTimeout(blurConfirmTimer);
      blurConfirmTimer = setTimeout(() => {
        blurConfirmTimer = null;
        if (!document.hasFocus() && document.visibilityState === 'visible') {
          recordViolation('window_blur', 'Browser window lost focus during quiz.');
        }
      }, 250);
    };

    const handleWindowFocus = () => {
      if (blurConfirmTimer) {
        clearTimeout(blurConfirmTimer);
        blurConfirmTimer = null;
      }
      if (leftAtTs) {
        const awayMs = Date.now() - leftAtTs;
        leftAtTs = null;
        postEvent('window_focus', 'Browser window regained focus.', awayMs);
      }
    };

    const handleOffline = () => {
      setIsOffline(true);
      postEvent('network_offline', 'Device lost internet connectivity (not counted as a violation).');
    };

    const handleOnline = () => {
      setIsOffline(false);
      postEvent('network_online', 'Device reconnected to internet (not counted as a violation).');
    };

    document.addEventListener('visibilitychange', handleVisibilityChange);
    window.addEventListener('blur', handleWindowBlur);
    window.addEventListener('focus', handleWindowFocus);
    window.addEventListener('offline', handleOffline);
    window.addEventListener('online', handleOnline);

    return () => {
      if (blurConfirmTimer) clearTimeout(blurConfirmTimer);
      document.removeEventListener('visibilitychange', handleVisibilityChange);
      window.removeEventListener('blur', handleWindowBlur);
      window.removeEventListener('focus', handleWindowFocus);
      window.removeEventListener('offline', handleOffline);
      window.removeEventListener('online', handleOnline);
    };
  }, [activeAttemptId, monitoringEnabled, isTerminal, loadQuizzes]);

  const beginQuizAttempt = async (quiz) => {
    setStartingAttempt(true);
    setError('');
    try {
      const token = localStorage.getItem('learnspace_token');
      const existingSessionToken = sessionStorage.getItem(getSessionKey(quiz.id)) || undefined;

      const startRes = await fetch(`/api/quizzes/${quiz.id}/attempts/start`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`
        },
        body: JSON.stringify({ existingSessionToken })
      });
      const startData = await startRes.json();
      if (!startRes.ok) {
        setError(startData.error || 'Unable to start quiz attempt.');
        setPendingStartQuiz(null);
        return;
      }

      const quizRes = await fetch(`/api/quizzes/${quiz.id}`, {
        headers: { Authorization: `Bearer ${token}` }
      });
      const fullQuiz = await quizRes.json();
      if (!quizRes.ok) {
        setError(fullQuiz.error || 'Unable to load quiz questions.');
        setPendingStartQuiz(null);
        return;
      }

      try {
        sessionStorage.setItem(getSessionKey(quiz.id), startData.sessionToken);
      } catch {
        // ignore
      }

      let restoredAnswers = {};
      if (startData.resumed && startData.attemptId) {
        try {
          const cached = sessionStorage.getItem(getDraftAnswersKey(startData.attemptId));
          if (cached) restoredAnswers = JSON.parse(cached);
        } catch {
          restoredAnswers = {};
        }
      }

      setPendingStartQuiz(null);
      setActiveQuiz(quiz);
      setActiveQuizData(fullQuiz);
      setAttemptMeta(startData);
      setViolationCount(startData.violationCount || 0);
      setResumedBanner(Boolean(startData.resumed));
      setWarningToast(null);
      setLockedNotice(null);
      setResult(null);
      setFlaggedQuestions({});
      setConfirmExitOpen(false);
      setConfirmSubmitOpen(false);
      setCurrentQuestionIdx(0);
      setSelectedAnswers(restoredAnswers);
      setTimeLeft(startData.remainingSeconds ?? (quiz.time_limit_minutes || 15) * 60);
    } catch (err) {
      console.error(err);
      setError('Network error while starting quiz.');
    } finally {
      setStartingAttempt(false);
    }
  };

  const handleSelectChoice = (questionId, choiceId) => {
    setSelectedAnswers((prev) => ({
      ...prev,
      [questionId]: { choiceId }
    }));
  };

  const handleTextAnswer = (questionId, text) => {
    setSelectedAnswers((prev) => ({
      ...prev,
      [questionId]: { text }
    }));
  };

  const toggleFlagQuestion = (questionId) => {
    setFlaggedQuestions((prev) => ({
      ...prev,
      [questionId]: !prev[questionId]
    }));
  };

  const resetRunnerToList = () => {
    setActiveQuiz(null);
    setActiveQuizData(null);
    setAttemptMeta(null);
    setResult(null);
    setLockedNotice(null);
    setWarningToast(null);
    setResumedBanner(false);
    setConfirmExitOpen(false);
    setConfirmSubmitOpen(false);
    setSelectedAnswers({});
    setFlaggedQuestions({});
    setCurrentQuestionIdx(0);
  };

  const questions = activeQuizData?.questions || [];
  const currentQ = questions[currentQuestionIdx] || null;
  const answeredCount = questions.filter((q) => {
    const a = selectedAnswers[q.id];
    if (!a) return false;
    if (q.question_type === 'identification' || q.question_type === 'short_answer') {
      return Boolean(a.text && a.text.trim());
    }
    return Boolean(a.choiceId);
  }).length;
  const unansweredCount = Math.max(0, questions.length - answeredCount);
  const progressPct = questions.length > 0 ? Math.round((answeredCount / questions.length) * 100) : 0;

  return (
    <div className="space-y-6">
      {error && (
        <div className="p-3.5 bg-rose-50 border border-rose-200 text-rose-800 rounded-xl text-xs flex items-center justify-between gap-3">
          <span className="font-medium">{error}</span>
          <button type="button" onClick={() => setError('')} className="text-rose-500 hover:text-rose-800 cursor-pointer">
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {/* =====================================================================
          1. QUIZ HUB (ALWAYS RENDERED SO ATTEMPT POP-UP FLOATS CLEANLY OVER IT)
      ===================================================================== */}
      <div className="bg-white rounded-2xl p-6 border border-slate-200/80 shadow-xs flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <span className="text-[10px] uppercase font-bold tracking-wider text-blue-700 bg-blue-50 px-2.5 py-1 rounded-md">
            Mastery Assessments
          </span>
          <h1 className="font-heading font-bold text-xl text-slate-900 mt-2">
            Online Quizzes &amp; Exams
          </h1>
          <p className="text-xs text-slate-500 mt-0.5">
            Launch focused modal quizzes with live countdown, transparent focus monitoring, instant auto-grading, and unlockable certificates.
          </p>
        </div>
        <div className="text-xs font-semibold text-slate-600 bg-slate-50 px-3 py-2 rounded-xl border border-slate-200 tabular-nums self-start sm:self-auto">
          {quizzes.length} Quizzes Available
        </div>
      </div>

      {loading ? (
        <div className="bg-white rounded-2xl p-12 text-center text-xs text-slate-400 border border-slate-200/80">
          <div className="w-6 h-6 border-2 border-blue-600 border-t-transparent rounded-full animate-spin mx-auto mb-2" />
          Loading quizzes...
        </div>
      ) : quizzes.length === 0 ? (
        <div className="bg-white rounded-2xl p-12 text-center border border-slate-200/80">
          <Award className="w-8 h-8 text-slate-300 mx-auto mb-2" />
          <p className="text-sm font-semibold text-slate-700">No published quizzes yet</p>
          <p className="text-xs text-slate-500 mt-1">Quizzes published in your enrolled courses will appear here.</p>
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-5">
          {quizzes.map((q) => {
            const passed = Boolean(q.hasPassed);
            const completedCount = q.completedAttemptsCount ?? (q.myAttempts?.filter((a) => a.status !== 'in_progress').length || 0);
            const hasInProgress = Boolean(q.inProgressAttempt);
            const maxAttempts = q.max_attempts || 3;
            const exhausted = !hasInProgress && completedCount >= maxAttempts;

            return (
              <div
                key={q.id}
                className="bg-white rounded-2xl border border-slate-200/80 shadow-xs p-5 flex flex-col justify-between hover:border-blue-300 hover:shadow-md transition-all"
              >
                <div className="space-y-3">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-[10px] font-mono font-bold text-blue-700 bg-blue-50 px-2 py-0.5 rounded-md">
                      {q.course_code || 'CRS'}
                    </span>
                    {passed ? (
                      <span className="inline-flex items-center gap-1 text-[10px] font-bold text-emerald-800 bg-emerald-50 border border-emerald-200/70 px-2 py-0.5 rounded-full">
                        <CheckCircle className="w-3 h-3" />
                        Passed
                      </span>
                    ) : (
                      <span className="text-[10px] font-mono font-semibold text-slate-600 bg-slate-100 px-2 py-0.5 rounded-full tabular-nums">
                        Pass: {q.passing_score}%
                      </span>
                    )}
                  </div>

                  <div>
                    <h3 className="font-heading font-bold text-base text-slate-900 line-clamp-1">{q.title}</h3>
                    <p className="text-xs text-slate-500 mt-1 line-clamp-2 leading-relaxed">
                      {q.instructions || 'Timed knowledge assessment for this course.'}
                    </p>
                  </div>

                  <div className="flex flex-wrap items-center gap-3 pt-2 text-xs text-slate-500 border-t border-slate-100 tabular-nums">
                    <span className="flex items-center gap-1">
                      <Clock className="w-3.5 h-3.5 text-blue-600" />
                      {q.time_limit_minutes || 15} mins
                    </span>
                    <span className="flex items-center gap-1">
                      <HelpCircle className="w-3.5 h-3.5 text-indigo-600" />
                      {q.question_count || 0} Qs
                    </span>
                    <span className="text-[11px] text-slate-400">
                      Attempts: {completedCount}/{maxAttempts}
                    </span>
                  </div>

                  {Boolean(q.monitoring_enabled) && (
                    <div className="flex items-center gap-1.5 text-[11px] text-amber-800 bg-amber-50/80 border border-amber-200/70 px-2.5 py-1.5 rounded-lg">
                      <ShieldAlert className="w-3.5 h-3.5 shrink-0 text-amber-600" />
                      <span>Focus monitored (limit: {q.max_violations || 3} events)</span>
                    </div>
                  )}
                </div>

                <div className="pt-4 mt-4 border-t border-slate-100">
                  <button
                    type="button"
                    disabled={exhausted || (q.question_count || 0) === 0}
                    onClick={() => setPendingStartQuiz(q)}
                    className={`w-full text-xs font-semibold py-2.5 rounded-xl transition-colors flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed ${
                      hasInProgress
                        ? 'bg-amber-600 hover:bg-amber-700 text-white'
                        : 'bg-blue-600 hover:bg-blue-700 text-white'
                    }`}
                  >
                    {hasInProgress ? (
                      <>
                        <RefreshCw className="w-3.5 h-3.5" />
                        <span>Resume In-Progress Attempt</span>
                      </>
                    ) : exhausted ? (
                      <>
                        <Lock className="w-3.5 h-3.5" />
                        <span>Attempt Limit Reached</span>
                      </>
                    ) : (
                      <>
                        <Play className="w-3.5 h-3.5" />
                        <span>{completedCount > 0 ? `Retake Quiz (Attempt #${completedCount + 1})` : 'Start Quiz'}</span>
                      </>
                    )}
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      )}

      {/* =====================================================================
          2. PRE-QUIZ MONITORING DISCLOSURE POP-UP MODAL
      ===================================================================== */}
      {pendingStartQuiz && (
        <div
          className="fixed inset-0 bg-slate-950/65 backdrop-blur-sm flex items-center justify-center p-4 z-50"
          role="dialog"
          aria-modal="true"
          aria-label="Quiz instructions and monitoring policy"
        >
          <div className="bg-white rounded-3xl w-full max-w-lg p-6 shadow-2xl border border-slate-200 space-y-5 animate-in fade-in zoom-in-95 duration-150">
            <div className="flex items-start justify-between gap-3 border-b border-slate-100 pb-4">
              <div>
                <span className="text-[10px] font-mono font-bold text-blue-700 bg-blue-50 px-2.5 py-0.5 rounded-md">
                  {pendingStartQuiz.course_code}
                </span>
                <h3 className="font-heading font-bold text-lg text-slate-900 mt-1.5">
                  {pendingStartQuiz.title}
                </h3>
              </div>
              <button
                type="button"
                onClick={() => setPendingStartQuiz(null)}
                aria-label="Cancel"
                className="p-1.5 text-slate-400 hover:text-slate-700 hover:bg-slate-100 rounded-xl cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="grid grid-cols-3 gap-3 text-center text-xs tabular-nums">
              <div className="p-3.5 bg-slate-50 rounded-2xl border border-slate-200/80">
                <span className="text-[10px] uppercase font-bold text-slate-400 block">Duration</span>
                <span className="font-heading font-bold text-base text-slate-900 mt-0.5 block">
                  {pendingStartQuiz.time_limit_minutes || 15} mins
                </span>
              </div>
              <div className="p-3.5 bg-slate-50 rounded-2xl border border-slate-200/80">
                <span className="text-[10px] uppercase font-bold text-slate-400 block">Questions</span>
                <span className="font-heading font-bold text-base text-slate-900 mt-0.5 block">
                  {pendingStartQuiz.question_count || 0}
                </span>
              </div>
              <div className="p-3.5 bg-slate-50 rounded-2xl border border-slate-200/80">
                <span className="text-[10px] uppercase font-bold text-slate-400 block">Passing</span>
                <span className="font-heading font-bold text-base text-slate-900 mt-0.5 block">
                  {pendingStartQuiz.passing_score}%
                </span>
              </div>
            </div>

            {pendingStartQuiz.monitoring_enabled ? (
              <div className="p-4 rounded-2xl bg-amber-50 border border-amber-200 space-y-2 text-xs text-amber-950">
                <div className="flex items-center gap-2 font-bold text-amber-900">
                  <ShieldAlert className="w-4 h-4 text-amber-700 shrink-0" />
                  <span>Transparent Attempt Monitoring Policy</span>
                </div>
                <ul className="space-y-1.5 text-[11px] text-amber-900 list-disc pl-4 leading-relaxed">
                  <li>
                    Leaving this quiz tab or switching to another application window is logged with a timestamp.
                  </li>
                  <li>
                    Maximum permitted focus-change events: <strong>{pendingStartQuiz.max_violations || 3}</strong>.
                    Reaching this limit will <strong>{formatActionLabel(pendingStartQuiz.violation_action)}</strong>.
                  </li>
                  <li>
                    <strong>Fairness guarantee:</strong> Page refreshes, crashes, and internet drops are logged separately for recovery and are <strong>not</strong> counted as violations.
                  </li>
                </ul>
              </div>
            ) : (
              <div className="p-3.5 rounded-2xl bg-slate-50 border border-slate-200 flex items-start gap-2.5 text-xs text-slate-600">
                <Info className="w-4 h-4 text-blue-600 shrink-0 mt-0.5" />
                <span>Focus monitoring is disabled for this quiz. Keep an eye on the countdown timer inside the quiz pop-up.</span>
              </div>
            )}

            <div className="flex items-center justify-end gap-2 pt-2 border-t border-slate-100">
              <button
                type="button"
                onClick={() => setPendingStartQuiz(null)}
                className="px-4 py-2.5 text-xs font-semibold text-slate-600 hover:bg-slate-100 rounded-xl cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={startingAttempt}
                onClick={() => beginQuizAttempt(pendingStartQuiz)}
                className="px-5 py-2.5 bg-blue-600 hover:bg-blue-700 disabled:opacity-60 text-white text-xs font-semibold rounded-xl cursor-pointer shadow-xs"
              >
                {startingAttempt
                  ? 'Preparing Quiz...'
                  : pendingStartQuiz.inProgressAttempt
                    ? 'Resume Quiz Now'
                    : 'I Understand — Begin Quiz'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* =====================================================================
          3. DISTRACTION-FREE QUIZ ATTEMPT MODAL POP-UP
      ===================================================================== */}
      {activeQuizData && !result && !lockedNotice && (
        <div
          className="fixed inset-0 bg-slate-950/75 backdrop-blur-sm flex items-center justify-center p-2 sm:p-4 z-50"
          role="dialog"
          aria-modal="true"
          aria-label={`Quiz attempt: ${activeQuizData.title}`}
        >
          <div className="bg-white rounded-3xl w-full max-w-5xl max-h-[94vh] shadow-2xl border border-slate-200 flex flex-col overflow-hidden animate-in fade-in zoom-in-95 duration-150">
            {/* Top Progress Bar */}
            <div className="h-1.5 bg-slate-100 w-full shrink-0">
              <div
                className="h-full bg-gradient-to-r from-blue-600 to-emerald-500 transition-all duration-300"
                style={{ width: `${Math.max(4, progressPct)}%` }}
              />
            </div>

            {/* Sticky Modal Header */}
            <div className="px-5 sm:px-6 py-4 border-b border-slate-200 bg-slate-50/90 flex flex-wrap items-center justify-between gap-3 shrink-0">
              <div className="min-w-0">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="text-[10px] uppercase font-bold text-blue-700 bg-blue-100/80 px-2 py-0.5 rounded-md font-mono">
                    {activeQuizData.course_code || activeQuizData.course_title}
                  </span>
                  {monitoringEnabled && (
                    <span
                      className={`inline-flex items-center gap-1 text-[11px] font-semibold px-2.5 py-0.5 rounded-full tabular-nums ${
                        violationCount > 0
                          ? 'bg-rose-50 text-rose-700 border border-rose-200'
                          : 'bg-emerald-50 text-emerald-700 border border-emerald-200'
                      }`}
                    >
                      {violationCount > 0 ? <ShieldAlert className="w-3.5 h-3.5" /> : <ShieldCheck className="w-3.5 h-3.5" />}
                      <span>Focus: {violationCount}/{attemptMeta?.maxViolations || 3}</span>
                    </span>
                  )}
                </div>
                <h2 className="font-heading font-bold text-base sm:text-lg text-slate-900 mt-1 truncate">
                  {activeQuizData.title}
                </h2>
              </div>

              <div className="flex items-center gap-2.5 shrink-0">
                <div
                  className={`flex items-center gap-2 px-3.5 py-2 rounded-xl font-mono font-bold text-sm border tabular-nums ${
                    timeLeft <= 60
                      ? 'bg-rose-50 border-rose-300 text-rose-700 animate-pulse'
                      : 'bg-white border-slate-200 text-slate-900 shadow-2xs'
                  }`}
                >
                  <Clock className={`w-4 h-4 ${timeLeft <= 60 ? 'text-rose-600' : 'text-blue-600'}`} />
                  <span>{formatTimer(timeLeft)}</span>
                </div>

                <button
                  type="button"
                  onClick={() => setConfirmExitOpen(true)}
                  className="p-2 text-slate-400 hover:text-slate-800 hover:bg-slate-200/70 rounded-xl transition-colors cursor-pointer"
                  aria-label="Exit quiz modal"
                  title="Pause / Exit modal"
                >
                  <X className="w-5 h-5" />
                </button>
              </div>
            </div>

            {/* Modal Main Split Body */}
            <div className="flex-1 flex flex-col lg:flex-row min-h-0 overflow-hidden">
              {/* Left / Primary Question Stage */}
              <div className="flex-1 overflow-y-auto p-5 sm:p-7 space-y-5">
                {/* Recovery / Offline / Violation Notices */}
                {resumedBanner && (
                  <div className="p-3 rounded-xl bg-blue-50 border border-blue-200 text-blue-900 text-xs flex items-center justify-between gap-2">
                    <div className="flex items-center gap-2">
                      <RefreshCw className="w-4 h-4 text-blue-600 shrink-0" />
                      <span>Previous in-progress attempt resumed safely. Page refreshes are not counted as violations.</span>
                    </div>
                    <button type="button" onClick={() => setResumedBanner(false)} className="text-blue-600 hover:text-blue-900 cursor-pointer">
                      <X className="w-4 h-4" />
                    </button>
                  </div>
                )}

                {isOffline && (
                  <div className="p-3 rounded-xl bg-amber-50 border border-amber-200 text-amber-900 text-xs flex items-center gap-2">
                    <WifiOff className="w-4 h-4 text-amber-600 shrink-0" />
                    <span>Internet connection lost. Answers are saved locally and network drops are not counted as violations.</span>
                  </div>
                )}

                {warningToast && (
                  <div
                    role="alert"
                    className="p-3.5 rounded-xl bg-rose-50 border border-rose-200 text-rose-900 text-xs flex items-start justify-between gap-3"
                  >
                    <div className="flex items-start gap-2.5">
                      <AlertTriangle className="w-4 h-4 text-rose-600 shrink-0 mt-0.5" />
                      <div>
                        <p className="font-bold">
                          Focus-Change Warning ({warningToast.count} of {warningToast.max}) — {warningToast.time}
                        </p>
                        <p className="text-[11px] text-rose-800 mt-0.5">
                          {warningToast.reason} Reaching {warningToast.max} events will {formatActionLabel(attemptMeta?.violationAction)}.
                        </p>
                      </div>
                    </div>
                    <button type="button" onClick={() => setWarningToast(null)} className="text-rose-500 hover:text-rose-800 cursor-pointer">
                      <X className="w-4 h-4" />
                    </button>
                  </div>
                )}

                {/* Question Meta Row */}
                {currentQ && (
                  <>
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex items-center gap-2">
                        <span className="inline-flex items-center justify-center px-2.5 py-1 rounded-lg bg-slate-900 text-white font-mono font-bold text-xs tabular-nums">
                          Q{currentQuestionIdx + 1} / {questions.length}
                        </span>
                        <span className="text-[11px] uppercase font-bold px-2.5 py-1 rounded-lg bg-slate-100 text-slate-600">
                          {currentQ.question_type === 'true_false'
                            ? 'True / False'
                            : currentQ.question_type === 'identification'
                              ? 'Identification'
                              : 'Multiple Choice'}
                        </span>
                        <span className="text-xs font-mono font-bold text-blue-700 bg-blue-50 px-2.5 py-1 rounded-lg tabular-nums">
                          {currentQ.points || 10} pts
                        </span>
                      </div>

                      <button
                        type="button"
                        onClick={() => toggleFlagQuestion(currentQ.id)}
                        className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-semibold transition-colors cursor-pointer border ${
                          flaggedQuestions[currentQ.id]
                            ? 'bg-amber-50 border-amber-300 text-amber-800'
                            : 'bg-white border-slate-200 text-slate-500 hover:text-slate-800 hover:bg-slate-50'
                        }`}
                      >
                        <Flag className="w-3.5 h-3.5" />
                        <span>{flaggedQuestions[currentQ.id] ? 'Flagged for Review' : 'Flag Question'}</span>
                      </button>
                    </div>

                    {/* Question Stem Card */}
                    <div className="p-5 sm:p-6 bg-slate-50/90 rounded-2xl border border-slate-200/80">
                      <p className="font-heading font-bold text-base sm:text-lg text-slate-900 leading-relaxed">
                        {currentQ.question_text}
                      </p>
                    </div>

                    {/* Answer Controls */}
                    {currentQ.question_type === 'identification' || currentQ.question_type === 'short_answer' ? (
                      <div className="space-y-2.5">
                        <label className="block text-xs font-bold uppercase tracking-wider text-slate-500">
                          Type Your Identification Answer
                        </label>
                        <input
                          type="text"
                          value={selectedAnswers[currentQ.id]?.text || ''}
                          onChange={(e) => handleTextAnswer(currentQ.id, e.target.value)}
                          placeholder="Enter the exact term, concept, or short answer..."
                          className="w-full px-4 py-3.5 bg-white border-2 border-slate-200 rounded-2xl text-sm font-medium text-slate-900 focus:outline-none focus:ring-4 focus:ring-blue-500/15 focus:border-blue-600 transition-all"
                        />
                        <p className="text-[11px] text-slate-400">
                          Capitalization and trailing punctuation are ignored during automatic scoring.
                        </p>
                      </div>
                    ) : (
                      <div className="space-y-2.5" role="radiogroup" aria-label="Answer choices">
                        {(currentQ.choices || []).map((choice, cIdx) => {
                          const isSelected = selectedAnswers[currentQ.id]?.choiceId === choice.id;
                          return (
                            <button
                              key={choice.id}
                              type="button"
                              role="radio"
                              aria-checked={isSelected}
                              onClick={() => handleSelectChoice(currentQ.id, choice.id)}
                              className={`w-full text-left p-4 rounded-2xl border-2 text-xs sm:text-sm font-medium flex items-center gap-3.5 transition-all cursor-pointer ${
                                isSelected
                                  ? 'border-blue-600 bg-blue-50/80 text-blue-950 shadow-xs'
                                  : 'border-slate-200 bg-white hover:border-slate-300 hover:bg-slate-50 text-slate-800'
                              }`}
                            >
                              <span
                                className={`w-7 h-7 rounded-xl font-mono font-bold text-xs flex items-center justify-center shrink-0 transition-colors ${
                                  isSelected
                                    ? 'bg-blue-600 text-white'
                                    : 'bg-slate-100 text-slate-600'
                                }`}
                              >
                                {OPTION_LETTERS[cIdx] || cIdx + 1}
                              </span>
                              <span className="flex-1 leading-snug">{choice.choice_text}</span>
                              {isSelected && <CheckCircle className="w-5 h-5 text-blue-600 shrink-0" />}
                            </button>
                          );
                        })}
                      </div>
                    )}
                  </>
                )}
              </div>

              {/* Right Question Map Sidebar */}
              <aside className="lg:w-64 border-t lg:border-t-0 lg:border-l border-slate-200 bg-slate-50/80 p-4 sm:p-5 flex flex-col justify-between gap-4 shrink-0">
                <div className="space-y-3">
                  <div className="flex items-center justify-between">
                    <span className="text-[11px] font-bold uppercase tracking-wider text-slate-500">
                      Question Map
                    </span>
                    <span className="text-xs font-mono font-bold text-blue-700 tabular-nums">
                      {answeredCount}/{questions.length}
                    </span>
                  </div>

                  <div className="grid grid-cols-6 sm:grid-cols-8 lg:grid-cols-5 gap-1.5 max-h-48 lg:max-h-72 overflow-y-auto pr-0.5">
                    {questions.map((q, idx) => {
                      const ans = selectedAnswers[q.id];
                      const isAnswered =
                        q.question_type === 'identification' || q.question_type === 'short_answer'
                          ? Boolean(ans?.text && ans.text.trim())
                          : Boolean(ans?.choiceId);
                      const isFlagged = Boolean(flaggedQuestions[q.id]);
                      const isCurrent = idx === currentQuestionIdx;

                      return (
                        <button
                          key={q.id}
                          type="button"
                          onClick={() => setCurrentQuestionIdx(idx)}
                          className={`relative h-9 rounded-xl text-xs font-bold tabular-nums transition-all cursor-pointer border ${
                            isCurrent
                              ? 'bg-blue-600 text-white border-blue-600 shadow-xs scale-105'
                              : isAnswered
                                ? 'bg-emerald-50 text-emerald-800 border-emerald-200 hover:bg-emerald-100'
                                : 'bg-white text-slate-600 border-slate-200 hover:bg-slate-100'
                          }`}
                        >
                          {idx + 1}
                          {isFlagged && (
                            <span className="absolute -top-1 -right-1 w-2.5 h-2.5 rounded-full bg-amber-500 border-2 border-white" />
                          )}
                        </button>
                      );
                    })}
                  </div>

                  {/* Mini Legend */}
                  <div className="flex flex-wrap items-center gap-3 pt-2 text-[10px] text-slate-500 border-t border-slate-200/70">
                    <span className="flex items-center gap-1">
                      <span className="w-2.5 h-2.5 rounded bg-emerald-200 border border-emerald-400" />
                      Answered
                    </span>
                    <span className="flex items-center gap-1">
                      <span className="w-2.5 h-2.5 rounded bg-white border border-slate-300" />
                      Pending
                    </span>
                    <span className="flex items-center gap-1">
                      <span className="w-2.5 h-2.5 rounded-full bg-amber-500" />
                      Flagged
                    </span>
                  </div>
                </div>

                <button
                  type="button"
                  onClick={() => {
                    if (unansweredCount > 0) setConfirmSubmitOpen(true);
                    else submitQuiz({ autoSubmitted: false });
                  }}
                  disabled={submitting}
                  className="w-full py-2.5 px-4 rounded-xl bg-emerald-600 hover:bg-emerald-700 disabled:opacity-50 text-white text-xs font-bold flex items-center justify-center gap-1.5 cursor-pointer shadow-xs"
                >
                  <CheckCircle className="w-4 h-4" />
                  <span>{submitting ? 'Scoring...' : 'Finish & Submit'}</span>
                </button>
              </aside>
            </div>

            {/* Sticky Modal Footer Navigation */}
            <div className="px-5 sm:px-6 py-3.5 border-t border-slate-200 bg-white flex items-center justify-between gap-3 shrink-0">
              <button
                type="button"
                onClick={() => setCurrentQuestionIdx((prev) => Math.max(0, prev - 1))}
                disabled={currentQuestionIdx === 0}
                className="bg-slate-100 hover:bg-slate-200 disabled:opacity-40 text-slate-700 text-xs font-semibold px-4 py-2.5 rounded-xl flex items-center gap-1.5 cursor-pointer disabled:cursor-not-allowed"
              >
                <ArrowLeft className="w-3.5 h-3.5" />
                <span>Previous</span>
              </button>

              <span className="text-xs text-slate-500 font-medium hidden sm:inline">
                {answeredCount} of {questions.length} answered ({progressPct}%)
              </span>

              {currentQuestionIdx < questions.length - 1 ? (
                <button
                  type="button"
                  onClick={() => setCurrentQuestionIdx((prev) => prev + 1)}
                  className="bg-blue-600 hover:bg-blue-700 text-white text-xs font-semibold px-5 py-2.5 rounded-xl flex items-center gap-1.5 cursor-pointer shadow-xs"
                >
                  <span>Next Question</span>
                  <ArrowRight className="w-3.5 h-3.5" />
                </button>
              ) : (
                <button
                  type="button"
                  onClick={() => {
                    if (unansweredCount > 0) setConfirmSubmitOpen(true);
                    else submitQuiz({ autoSubmitted: false });
                  }}
                  disabled={submitting}
                  className="bg-emerald-600 hover:bg-emerald-700 disabled:opacity-50 text-white text-xs font-semibold px-6 py-2.5 rounded-xl flex items-center gap-1.5 cursor-pointer shadow-xs"
                >
                  <CheckCircle className="w-4 h-4" />
                  <span>{submitting ? 'Scoring Answers...' : 'Submit Quiz'}</span>
                </button>
              )}
            </div>

            {/* Nested Confirmation Guard: Unanswered Submit Check */}
            {confirmSubmitOpen && (
              <div className="absolute inset-0 bg-slate-900/55 backdrop-blur-xs flex items-center justify-center p-4 z-20">
                <div className="bg-white rounded-2xl max-w-sm w-full p-5 shadow-2xl border border-slate-200 space-y-4">
                  <div className="flex items-start gap-3">
                    <div className="p-2 rounded-xl bg-amber-50 text-amber-600 shrink-0">
                      <AlertTriangle className="w-5 h-5" />
                    </div>
                    <div>
                      <h4 className="font-heading font-bold text-sm text-slate-900">
                        Submit with {unansweredCount} Unanswered?
                      </h4>
                      <p className="text-xs text-slate-500 mt-1 leading-relaxed">
                        You have answered {answeredCount} of {questions.length} questions. Unanswered items will be scored as 0.
                      </p>
                    </div>
                  </div>
                  <div className="flex justify-end gap-2">
                    <button
                      type="button"
                      onClick={() => setConfirmSubmitOpen(false)}
                      className="px-3.5 py-2 rounded-xl text-xs font-semibold text-slate-600 hover:bg-slate-100 cursor-pointer"
                    >
                      Keep Working
                    </button>
                    <button
                      type="button"
                      onClick={() => submitQuiz({ autoSubmitted: false })}
                      className="px-4 py-2 rounded-xl text-xs font-semibold bg-emerald-600 hover:bg-emerald-700 text-white cursor-pointer"
                    >
                      Submit Anyway
                    </button>
                  </div>
                </div>
              </div>
            )}

            {/* Nested Confirmation Guard: Close/Pause Modal */}
            {confirmExitOpen && (
              <div className="absolute inset-0 bg-slate-900/55 backdrop-blur-xs flex items-center justify-center p-4 z-20">
                <div className="bg-white rounded-2xl max-w-sm w-full p-5 shadow-2xl border border-slate-200 space-y-4">
                  <div className="flex items-start gap-3">
                    <div className="p-2 rounded-xl bg-blue-50 text-blue-600 shrink-0">
                      <Info className="w-5 h-5" />
                    </div>
                    <div>
                      <h4 className="font-heading font-bold text-sm text-slate-900">Leave Quiz Window?</h4>
                      <p className="text-xs text-slate-500 mt-1 leading-relaxed">
                        Your draft answers stay saved locally and you can resume from the Quiz Hub, but the countdown timer keeps running on the server.
                      </p>
                    </div>
                  </div>
                  <div className="flex justify-end gap-2">
                    <button
                      type="button"
                      onClick={() => setConfirmExitOpen(false)}
                      className="px-3.5 py-2 rounded-xl text-xs font-semibold text-slate-600 hover:bg-slate-100 cursor-pointer"
                    >
                      Stay in Quiz
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        resetRunnerToList();
                        loadQuizzes();
                      }}
                      className="px-4 py-2 rounded-xl text-xs font-semibold bg-slate-900 hover:bg-slate-800 text-white cursor-pointer"
                    >
                      Close Modal
                    </button>
                  </div>
                </div>
              </div>
            )}
          </div>
        </div>
      )}

      {/* =====================================================================
          4. ATTEMPT LOCKED MODAL POP-UP
      ===================================================================== */}
      {lockedNotice && (
        <div
          className="fixed inset-0 bg-slate-950/75 backdrop-blur-sm flex items-center justify-center p-4 z-50"
          role="dialog"
          aria-modal="true"
        >
          <div className="bg-white rounded-3xl border border-rose-200 p-7 sm:p-8 shadow-2xl space-y-5 max-w-md w-full text-center animate-in fade-in zoom-in-95 duration-150">
            <div className="w-16 h-16 rounded-2xl mx-auto flex items-center justify-center bg-rose-50 text-rose-600">
              <Lock className="w-8 h-8" />
            </div>
            <div>
              <h2 className="font-heading font-bold text-xl text-slate-900">Quiz Attempt Locked</h2>
              <p className="text-xs text-slate-600 mt-1.5 leading-relaxed">{lockedNotice.message}</p>
            </div>
            <div className="p-4 bg-slate-50 rounded-2xl border border-slate-200 text-xs text-slate-600">
              Recorded focus-change events: <strong className="text-rose-700">{lockedNotice.violationCount} / {lockedNotice.maxViolations}</strong>.
              Your instructor can review the full timestamped log in the quiz dashboard.
            </div>
            <button
              type="button"
              onClick={resetRunnerToList}
              className="w-full bg-blue-600 hover:bg-blue-700 text-white text-xs font-semibold px-6 py-3 rounded-xl cursor-pointer"
            >
              Return to Quizzes
            </button>
          </div>
        </div>
      )}

      {/* =====================================================================
          5. POST-SUBMISSION SCORECARD & ANSWER REVIEW MODAL POP-UP
      ===================================================================== */}
      {result && (
        <div
          className="fixed inset-0 bg-slate-950/75 backdrop-blur-sm flex items-center justify-center p-3 sm:p-5 z-50"
          role="dialog"
          aria-modal="true"
          aria-label="Quiz scorecard and answer review"
        >
          <div className="bg-white rounded-3xl w-full max-w-3xl max-h-[92vh] shadow-2xl border border-slate-200 flex flex-col overflow-hidden animate-in fade-in zoom-in-95 duration-150">
            {/* Result Top Bar */}
            <div
              className={`px-6 py-5 text-white flex items-center justify-between gap-4 shrink-0 ${
                result.passed
                  ? 'bg-gradient-to-r from-emerald-600 to-teal-600'
                  : 'bg-gradient-to-r from-slate-800 to-slate-900'
              }`}
            >
              <div className="flex items-center gap-3">
                <div className="w-11 h-11 rounded-2xl bg-white/15 flex items-center justify-center">
                  <Award className="w-6 h-6" />
                </div>
                <div>
                  <span className="text-[10px] font-bold uppercase tracking-widest opacity-85">
                    {result.passed ? 'Assessment Passed' : 'Assessment Recorded'}
                  </span>
                  <h2 className="font-heading font-bold text-lg sm:text-xl">
                    {result.autoSubmitted ? 'Quiz Automatically Submitted' : activeQuizData?.title || 'Quiz Completed'}
                  </h2>
                </div>
              </div>
              <button
                type="button"
                onClick={resetRunnerToList}
                className="p-2 rounded-xl bg-white/15 hover:bg-white/25 text-white cursor-pointer"
                aria-label="Close results"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            {/* Scrollable Scorecard + Answer Breakdown */}
            <div className="flex-1 overflow-y-auto p-5 sm:p-6 space-y-5">
              {/* Score Summary Card */}
              <div className="p-6 bg-slate-50 rounded-2xl border border-slate-200/80 flex flex-col sm:flex-row items-center justify-between gap-5">
                <div className="flex items-center gap-5">
                  <div
                    className={`w-20 h-20 rounded-full flex items-center justify-center font-heading font-extrabold text-2xl tabular-nums border-4 ${
                      result.passed
                        ? 'bg-emerald-50 border-emerald-500 text-emerald-700'
                        : 'bg-rose-50 border-rose-400 text-rose-700'
                    }`}
                  >
                    {result.percentage}%
                  </div>
                  <div>
                    <p className="font-heading font-bold text-base text-slate-900">
                      {result.score ?? result.totalScore} / {result.maxScore} Points
                    </p>
                    <p className="text-xs text-slate-500 mt-0.5">
                      Passing threshold: {result.passingScore ?? activeQuiz?.passing_score ?? 70}%
                    </p>
                    {result.reason && (
                      <p className="text-xs text-amber-700 font-medium mt-1">{result.reason}</p>
                    )}
                  </div>
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  <span
                    className={`px-3 py-1 rounded-full text-xs font-bold uppercase tracking-wider ${
                      result.passed ? 'bg-emerald-100 text-emerald-800' : 'bg-rose-100 text-rose-800'
                    }`}
                  >
                    {result.passed ? 'Passed' : 'Below Passing'}
                  </span>
                  {monitoringEnabled && (
                    <span className="px-3 py-1 rounded-full text-xs font-semibold bg-slate-200/80 text-slate-700">
                      Focus Events: {result.violationCount ?? violationCount}
                    </span>
                  )}
                </div>
              </div>

              {Array.isArray(result.newlyUnlocked) && result.newlyUnlocked.length > 0 && (
                <div className="p-4 rounded-2xl bg-gradient-to-r from-amber-50 to-blue-50 border border-amber-200 flex items-center justify-between gap-3 text-xs">
                  <div className="flex items-center gap-2.5 text-amber-950">
                    <Sparkles className="w-5 h-5 text-amber-600 shrink-0" />
                    <div>
                      <p className="font-bold">New Achievement Certificate Unlocked!</p>
                      <p className="text-[11px] text-amber-800">
                        You unlocked {result.newlyUnlocked.map((a) => `"${a.name}"`).join(', ')}!
                      </p>
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => onAchievementsUnlocked?.(result.newlyUnlocked)}
                    className="px-3.5 py-2 rounded-xl bg-amber-600 hover:bg-amber-700 text-white font-semibold shrink-0 cursor-pointer"
                  >
                    View Certificate
                  </button>
                </div>
              )}

              {/* Question-by-Question Review */}
              {Array.isArray(result.scoredAnswers) && result.scoredAnswers.length > 0 && (
                <div className="space-y-3">
                  <h3 className="font-heading font-bold text-sm text-slate-900">
                    Answer Breakdown ({result.scoredAnswers.length} Questions)
                  </h3>
                  {result.scoredAnswers.map((ans, idx) => {
                    const qObj = questions.find((q) => Number(q.id) === Number(ans.question_id));
                    const chosenText =
                      ans.question_type === 'identification' || ans.question_type === 'short_answer'
                        ? ans.answer_text || '(No answer)'
                        : qObj?.choices?.find((c) => Number(c.id) === Number(ans.selected_choice_id))?.choice_text || '(No selection)';

                    return (
                      <div
                        key={ans.question_id}
                        className={`p-4 rounded-2xl border text-xs space-y-1.5 ${
                          ans.is_correct ? 'bg-emerald-50/40 border-emerald-200/80' : 'bg-rose-50/40 border-rose-200/80'
                        }`}
                      >
                        <div className="flex items-start justify-between gap-3">
                          <p className="font-bold text-slate-900">
                            {idx + 1}. {qObj?.question_text || `Question #${ans.question_id}`}
                          </p>
                          <span
                            className={`inline-flex items-center gap-1 font-mono font-bold shrink-0 tabular-nums ${
                              ans.is_correct ? 'text-emerald-700' : 'text-rose-700'
                            }`}
                          >
                            {ans.is_correct ? <CheckCircle className="w-3.5 h-3.5" /> : <XCircle className="w-3.5 h-3.5" />}
                            {ans.score}/{ans.max_points}
                          </span>
                        </div>
                        <p className="text-slate-700">
                          <span className="font-semibold">Your answer:</span> {chosenText}
                        </p>
                        {!ans.is_correct && ans.correct_answer && (
                          <p className="text-emerald-800">
                            <span className="font-semibold">Correct answer:</span> {ans.correct_answer}
                          </p>
                        )}
                        {ans.explanation && (
                          <p className="text-slate-600 pt-1.5 border-t border-slate-200/60">
                            <span className="font-semibold">Explanation:</span> {ans.explanation}
                          </p>
                        )}
                      </div>
                    );
                  })}
                </div>
              )}
            </div>

            {/* Footer */}
            <div className="px-6 py-3.5 border-t border-slate-200 bg-slate-50 flex justify-end shrink-0">
              <button
                type="button"
                onClick={resetRunnerToList}
                className="bg-blue-600 hover:bg-blue-700 text-white text-xs font-semibold px-6 py-2.5 rounded-xl cursor-pointer shadow-xs"
              >
                Done — Return to Quizzes
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
