import React, { useState, useEffect, useCallback } from 'react';
import {
  GraduationCap, Play, BookOpen, KeyRound, CheckCircle, AlertCircle, X, ArrowRight
} from 'lucide-react';
import { useRealtime } from '../../context/RealtimeContext';

export default function StudentMyCourses({ setActivePage, onOpenLesson, onOpenCourse }) {
  const { enqueueAchievements } = useRealtime();
  const [enrolledCourses, setEnrolledCourses] = useState([]);
  const [loading, setLoading] = useState(true);

  // Google Classroom-style Join Class modal / inline form
  const [joinModalOpen, setJoinModalOpen] = useState(false);
  const [classCode, setClassCode] = useState('');
  const [joining, setJoining] = useState(false);
  const [joinError, setJoinError] = useState('');
  const [confirmation, setConfirmation] = useState(null);

  const loadMyCourses = useCallback(async () => {
    try {
      const token = localStorage.getItem('learnspace_token');
      const res = await fetch('/api/courses?enrolledOnly=true', {
        headers: { Authorization: `Bearer ${token}` }
      });
      if (res.ok) {
        setEnrolledCourses(await res.json());
      }
    } catch (err) {
      console.error(err);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadMyCourses();
  }, [loadMyCourses]);

  const handleJoinClass = async (e) => {
    e.preventDefault();
    const cleaned = classCode.trim().toUpperCase();
    if (!cleaned) {
      setJoinError('Enter the class code shared by your instructor.');
      return;
    }

    setJoining(true);
    setJoinError('');
    try {
      const token = localStorage.getItem('learnspace_token');
      const res = await fetch('/api/class-codes/join', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`
        },
        body: JSON.stringify({ code: cleaned })
      });
      const data = await res.json();

      if (res.ok) {
        setJoinModalOpen(false);
        setClassCode('');
        setConfirmation({
          courseId: data.course.id,
          courseTitle: data.course.title,
          sectionName: data.course.section_name,
          message: data.message
        });
        if (Array.isArray(data.newlyUnlocked) && data.newlyUnlocked.length > 0) {
          enqueueAchievements(data.newlyUnlocked);
        }
        await loadMyCourses();

        // Automatically redirect student into the joined course after brief confirmation
        setTimeout(() => {
          if (onOpenCourse) onOpenCourse(data.course.id);
        }, 1200);
      } else {
        setJoinError(data.error || 'Could not join class with that code.');
      }
    } catch (err) {
      console.error(err);
      setJoinError('Network error while validating class code.');
    } finally {
      setJoining(false);
    }
  };

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="bg-white rounded-2xl p-6 border border-slate-200/80 shadow-xs flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h1 className="font-heading font-bold text-xl text-slate-900">My Enrolled Courses</h1>
          <p className="text-xs text-slate-500 mt-1">
            Access your active classes, track real lesson completion progress, or join a new class using a teacher's class code.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 self-start sm:self-auto">
          <button
            type="button"
            onClick={() => {
              setJoinError('');
              setClassCode('');
              setJoinModalOpen(true);
            }}
            className="bg-teal-600 hover:bg-teal-700 text-white text-xs font-semibold px-4 py-2.5 rounded-xl flex items-center gap-1.5 cursor-pointer"
          >
            <KeyRound className="w-4 h-4" />
            <span>Join class with code</span>
          </button>

          <button
            type="button"
            onClick={() => setActivePage('student-catalog')}
            className="bg-slate-100 hover:bg-slate-200 text-slate-700 text-xs font-semibold px-4 py-2.5 rounded-xl flex items-center gap-1.5 cursor-pointer"
          >
            <BookOpen className="w-4 h-4" />
            <span>Browse catalog</span>
          </button>
        </div>
      </div>

      {/* Enrollment Confirmation Banner */}
      {confirmation && (
        <div role="status" aria-live="polite" className="p-4 bg-emerald-50 border border-emerald-200 rounded-2xl flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-xs text-emerald-900">
          <div className="flex items-center gap-2.5">
            <CheckCircle className="w-5 h-5 text-emerald-600 shrink-0" />
            <div>
              <p className="font-bold">{confirmation.message}</p>
              <p className="text-[11px] text-emerald-800">Redirecting you to your new classroom…</p>
            </div>
          </div>
          {onOpenCourse && (
            <button
              type="button"
              onClick={() => onOpenCourse(confirmation.courseId)}
              className="px-3.5 py-1.5 bg-emerald-600 hover:bg-emerald-700 text-white font-semibold rounded-lg flex items-center gap-1 cursor-pointer shrink-0"
            >
              <span>Open course now</span>
              <ArrowRight className="w-3.5 h-3.5" />
            </button>
          )}
        </div>
      )}

      {/* Enrolled Courses Grid */}
      {loading ? (
        <div className="bg-white rounded-2xl p-12 text-center text-xs text-slate-400 border border-slate-200/80">
          <div className="w-6 h-6 border-2 border-blue-600 border-t-transparent rounded-full animate-spin mx-auto mb-2" />
          Loading your enrolled classes…
        </div>
      ) : enrolledCourses.length === 0 ? (
        <div className="bg-white rounded-2xl p-12 text-center text-slate-500 border border-slate-200/80 space-y-3">
          <GraduationCap className="w-9 h-9 text-slate-300 mx-auto" />
          <p className="text-sm font-semibold text-slate-800">You haven't joined any classes yet</p>
          <p className="text-xs text-slate-500 max-w-md mx-auto">
            Ask your instructor for your course class code and click "Join class with code" to enroll immediately.
          </p>
          <button
            type="button"
            onClick={() => setJoinModalOpen(true)}
            className="mt-2 bg-teal-600 hover:bg-teal-700 text-white text-xs font-semibold px-4 py-2.5 rounded-xl inline-flex items-center gap-1.5 cursor-pointer"
          >
            <KeyRound className="w-4 h-4" />
            <span>Enter class code</span>
          </button>
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-5">
          {enrolledCourses.map((c) => {
            const pct = c.progress_pct ?? 0;
            return (
              <div key={c.id} className="bg-white rounded-2xl border border-slate-200/80 shadow-xs overflow-hidden flex flex-col justify-between hover:border-slate-300 transition-colors">
                <div>
                  <div className="h-40 w-full relative overflow-hidden bg-slate-100">
                    <img
                      src={c.cover_image || 'https://images.unsplash.com/photo-1516321318423-f06f85e504b3?w=600'}
                      alt={c.title}
                      className="w-full h-full object-cover"
                      loading="lazy"
                    />
                    <span className="absolute top-3 left-3 bg-white/95 px-2.5 py-0.5 rounded-lg text-[10px] font-mono font-bold text-slate-800 shadow-xs">
                      {c.course_code}
                    </span>
                    <span className="absolute top-3 right-3 bg-teal-700/90 text-white px-2.5 py-0.5 rounded-lg text-[10px] font-semibold">
                      {c.enrolled_section_name || c.section_name || 'Section A'}
                    </span>
                  </div>

                  <div className="p-5 space-y-3">
                    {c.subject && (
                      <span className="inline-block text-[10px] font-semibold text-teal-800 bg-teal-50 border border-teal-200/80 px-2 py-0.5 rounded">
                        {c.subject}
                      </span>
                    )}
                    <h3 className="font-heading font-bold text-base text-slate-900 line-clamp-1">{c.title}</h3>
                    <p className="text-xs text-slate-500 line-clamp-2 leading-relaxed">
                      {c.short_description || c.description}
                    </p>

                    <div className="pt-2 space-y-1.5">
                      <div className="flex items-center justify-between text-xs font-semibold tabular-nums">
                        <span className="text-slate-500 text-[11px]">
                          {c.completed_lessons || 0} of {c.total_lessons || 0} lessons completed
                        </span>
                        <span className="text-blue-600 font-mono text-[11px]">{pct}%</span>
                      </div>
                      <div className="w-full bg-slate-100 h-2 rounded-full overflow-hidden">
                        <div className="bg-blue-600 h-full rounded-full transition-all duration-300" style={{ width: `${pct}%` }} />
                      </div>
                    </div>
                  </div>
                </div>

                <div className="p-5 pt-0 flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => {
                      if (onOpenCourse) onOpenCourse(c.id);
                      else setActivePage('student-progress');
                    }}
                    className="flex-1 bg-blue-600 hover:bg-blue-700 text-white text-xs font-semibold py-2.5 rounded-xl flex items-center justify-center gap-1.5 cursor-pointer"
                  >
                    <BookOpen className="w-3.5 h-3.5" />
                    <span>Open course</span>
                  </button>
                  {c.first_lesson_id && onOpenLesson && (
                    <button
                      type="button"
                      onClick={() => onOpenLesson(c.first_lesson_id)}
                      className="px-3 py-2.5 bg-slate-100 hover:bg-slate-200 text-slate-700 text-xs font-semibold rounded-xl flex items-center gap-1 cursor-pointer"
                      title="Jump to lesson"
                    >
                      <Play className="w-3.5 h-3.5 fill-current" />
                    </button>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      )}

      {/* Join Class Code Modal (Google Classroom Style) */}
      {joinModalOpen && (
        <div className="fixed inset-0 bg-slate-900/50 backdrop-blur-xs flex items-center justify-center p-4 z-50" role="dialog" aria-modal="true">
          <div className="bg-white rounded-2xl w-full max-w-md shadow-2xl border border-slate-200 overflow-hidden">
            <div className="px-6 py-4 border-b border-slate-200 flex items-center justify-between">
              <div className="flex items-center gap-2">
                <KeyRound className="w-5 h-5 text-teal-600" />
                <h3 className="font-heading font-bold text-base text-slate-900">Join a Class</h3>
              </div>
              <button type="button" onClick={() => setJoinModalOpen(false)} className="p-1 text-slate-400 hover:text-slate-700 cursor-pointer" aria-label="Close">
                <X className="w-5 h-5" />
              </button>
            </div>

            <form onSubmit={handleJoinClass} className="p-6 space-y-4 text-xs">
              <p className="text-slate-600 leading-relaxed">
                Ask your teacher for the class code, then enter it below. You will be automatically enrolled into the matching course and section.
              </p>

              {joinError && (
                <div className="p-3 rounded-xl bg-rose-50 border border-rose-200 text-rose-800 flex items-start gap-2">
                  <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
                  <span>{joinError}</span>
                </div>
              )}

              <div>
                <label htmlFor="class-code-input" className="block font-semibold text-slate-700 mb-1.5">
                  Class Code
                </label>
                <input
                  id="class-code-input"
                  type="text"
                  required
                  spellCheck={false}
                  autoComplete="off"
                  value={classCode}
                  onChange={(e) => setClassCode(e.target.value.toUpperCase())}
                  placeholder="e.g. UXD-7K4M9"
                  className="w-full px-4 py-3 bg-slate-50 border border-slate-300 rounded-xl font-mono font-bold text-base tracking-widest text-slate-900 uppercase focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-teal-500/30 focus-visible:border-teal-600"
                />
              </div>

              <div className="flex justify-end gap-2 pt-2">
                <button type="button" onClick={() => setJoinModalOpen(false)} className="px-4 py-2 text-slate-600 font-semibold hover:bg-slate-100 rounded-xl cursor-pointer">
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={joining || !classCode.trim()}
                  className="bg-teal-600 hover:bg-teal-700 disabled:opacity-50 text-white font-semibold px-5 py-2 rounded-xl cursor-pointer"
                >
                  {joining ? 'Validating code…' : 'Join class'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
