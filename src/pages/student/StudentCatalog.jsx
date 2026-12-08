import React, { useState, useEffect, useCallback } from 'react';
import {
  BookMarked, Search, Users, CheckCircle, KeyRound, AlertCircle, ArrowRight, Lock
} from 'lucide-react';

export default function StudentCatalog({ setActivePage, onOpenCourse }) {
  const [courses, setCourses] = useState([]);
  const [search, setSearch] = useState('');
  const [loading, setLoading] = useState(true);

  // Google Classroom-style Class Code Enrollment Bar
  const [classCode, setClassCode] = useState('');
  const [joining, setJoining] = useState(false);
  const [joinError, setJoinError] = useState('');
  const [joinSuccess, setJoinSuccess] = useState(null);

  const loadCourses = useCallback(async () => {
    try {
      const token = localStorage.getItem('learnspace_token');
      const res = await fetch('/api/courses', { headers: { Authorization: `Bearer ${token}` } });
      if (res.ok) setCourses(await res.json());
    } catch (err) {
      console.error(err);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadCourses();
  }, [loadCourses]);

  const handleJoinByCode = async (e) => {
    e.preventDefault();
    const cleaned = classCode.trim().toUpperCase();
    if (!cleaned) {
      setJoinError('Enter a class code to join a course.');
      return;
    }

    setJoining(true);
    setJoinError('');
    setJoinSuccess(null);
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
        setClassCode('');
        setJoinSuccess({
          courseId: data.course.id,
          courseTitle: data.course.title,
          sectionName: data.course.section_name,
          message: data.message
        });
        await loadCourses();
        setTimeout(() => {
          if (onOpenCourse) onOpenCourse(data.course.id);
        }, 1200);
      } else {
        setJoinError(data.error || 'Invalid or inactive class code.');
      }
    } catch (err) {
      console.error(err);
      setJoinError('Network error while validating class code.');
    } finally {
      setJoining(false);
    }
  };

  const filtered = courses.filter((c) => {
    const q = search.toLowerCase();
    return (
      c.title.toLowerCase().includes(q) ||
      (c.subject && c.subject.toLowerCase().includes(q)) ||
      (c.course_code && c.course_code.toLowerCase().includes(q)) ||
      (c.category_name && c.category_name.toLowerCase().includes(q))
    );
  });

  return (
    <div className="space-y-6">
      {/* Google Classroom-style Join Class Hero Card */}
      <div className="bg-white rounded-2xl p-6 border border-slate-200/80 shadow-xs space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div>
            <h1 className="font-heading font-bold text-xl text-slate-900">Join Classroom & Course Directory</h1>
            <p className="text-xs text-slate-500 mt-1">
              Enter the unique class code provided by your teacher to join your assigned course and section.
            </p>
          </div>
          <button
            type="button"
            onClick={() => setActivePage('student-courses')}
            className="bg-slate-100 hover:bg-slate-200 text-slate-700 text-xs font-semibold px-4 py-2 rounded-xl cursor-pointer self-start sm:self-auto"
          >
            My enrolled courses
          </button>
        </div>

        <form onSubmit={handleJoinByCode} className="p-4 rounded-xl bg-teal-50/70 border border-teal-200 flex flex-col sm:flex-row items-stretch sm:items-center gap-3">
          <div className="flex items-center gap-2 text-teal-900 shrink-0">
            <KeyRound className="w-5 h-5 text-teal-700" />
            <span className="text-xs font-bold">Class Code:</span>
          </div>
          <input
            type="text"
            spellCheck={false}
            autoComplete="off"
            value={classCode}
            onChange={(e) => setClassCode(e.target.value.toUpperCase())}
            placeholder="Enter class code (e.g. WEB-42VMG)…"
            className="flex-1 px-4 py-2.5 bg-white border border-teal-300 rounded-xl font-mono font-bold text-sm tracking-wider uppercase text-slate-900"
          />
          <button
            type="submit"
            disabled={joining || !classCode.trim()}
            className="bg-teal-600 hover:bg-teal-700 disabled:opacity-50 text-white text-xs font-semibold px-6 py-2.5 rounded-xl cursor-pointer shrink-0"
          >
            {joining ? 'Validating…' : 'Join class'}
          </button>
        </form>

        {joinError && (
          <div role="alert" className="p-3 bg-rose-50 border border-rose-200 text-rose-800 rounded-xl text-xs flex items-center gap-2">
            <AlertCircle className="w-4 h-4 shrink-0" />
            <span>{joinError}</span>
          </div>
        )}

        {joinSuccess && (
          <div role="status" aria-live="polite" className="p-3.5 bg-emerald-50 border border-emerald-200 text-emerald-900 rounded-xl text-xs flex items-center justify-between gap-3">
            <div className="flex items-center gap-2">
              <CheckCircle className="w-4 h-4 text-emerald-600 shrink-0" />
              <span className="font-semibold">{joinSuccess.message} Opening your course…</span>
            </div>
            {onOpenCourse && (
              <button
                type="button"
                onClick={() => onOpenCourse(joinSuccess.courseId)}
                className="px-3 py-1 bg-emerald-600 text-white font-semibold rounded-lg flex items-center gap-1 cursor-pointer"
              >
                <span>Open now</span>
                <ArrowRight className="w-3.5 h-3.5" />
              </button>
            )}
          </div>
        )}
      </div>

      {/* Search Directory */}
      <div className="bg-white rounded-2xl p-4 border border-slate-200/80 shadow-xs flex items-center justify-between gap-4">
        <div className="relative w-full sm:w-80">
          <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            placeholder="Search institutional courses…"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            className="w-full pl-9 pr-4 py-2 text-xs bg-slate-50 border border-slate-200 rounded-xl"
          />
        </div>
        <span className="text-xs text-slate-500 font-medium tabular-nums">{filtered.length} courses</span>
      </div>

      {/* Directory Grid */}
      {loading ? (
        <div className="bg-white rounded-2xl p-12 text-center text-xs text-slate-400 border border-slate-200/80">
          Loading course directory…
        </div>
      ) : filtered.length === 0 ? (
        <div className="bg-white rounded-2xl p-12 text-center text-slate-500 border border-slate-200/80">
          <BookMarked className="w-8 h-8 text-slate-300 mx-auto mb-2" />
          <p className="text-sm font-semibold text-slate-800">No courses match your search</p>
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-5">
          {filtered.map((c) => (
            <div key={c.id} className="bg-white rounded-2xl border border-slate-200/80 shadow-xs overflow-hidden flex flex-col justify-between">
              <div>
                <div className="h-40 w-full relative overflow-hidden bg-slate-100">
                  <img
                    src={c.cover_image || 'https://images.unsplash.com/photo-1516321318423-f06f85e504b3?w=600'}
                    alt={c.title}
                    className="w-full h-full object-cover"
                    loading="lazy"
                  />
                  <span className="absolute top-3 left-3 bg-white/95 px-2.5 py-0.5 rounded-lg text-[10px] font-mono font-bold text-slate-800">
                    {c.course_code}
                  </span>
                  {c.is_enrolled && (
                    <span className="absolute top-3 right-3 bg-emerald-600 text-white px-2.5 py-0.5 rounded-lg text-[10px] font-bold flex items-center gap-1">
                      <CheckCircle className="w-3 h-3" />
                      Enrolled
                    </span>
                  )}
                </div>

                <div className="p-5 space-y-2.5">
                  <div className="flex flex-wrap gap-1.5 text-[10px]">
                    {c.subject && <span className="px-2 py-0.5 rounded bg-teal-50 text-teal-800 font-semibold border border-teal-200/70">{c.subject}</span>}
                    <span className="px-2 py-0.5 rounded bg-slate-100 text-slate-600 font-medium">{c.category_name || 'Course'}</span>
                  </div>
                  <h3 className="font-heading font-bold text-base text-slate-900 line-clamp-1">{c.title}</h3>
                  <p className="text-xs text-slate-500 line-clamp-2 leading-relaxed">{c.short_description || c.description}</p>
                  <div className="flex items-center justify-between pt-2 border-t border-slate-100 text-xs text-slate-500">
                    <span className="font-medium text-slate-700">{c.teacher_name || 'Instructor'}</span>
                    <span className="flex items-center gap-1 font-mono text-[11px]">
                      <Users className="w-3.5 h-3.5 text-blue-600" />
                      {c.enrolled_count || 0}
                    </span>
                  </div>
                </div>
              </div>

              <div className="p-5 pt-0">
                {c.is_enrolled ? (
                  <button
                    type="button"
                    onClick={() => onOpenCourse && onOpenCourse(c.id)}
                    className="w-full bg-blue-600 hover:bg-blue-700 text-white text-xs font-semibold py-2.5 rounded-xl flex items-center justify-center gap-1.5 cursor-pointer"
                  >
                    <span>Open classroom</span>
                    <ArrowRight className="w-3.5 h-3.5" />
                  </button>
                ) : (
                  <div className="w-full bg-slate-50 border border-slate-200 text-slate-600 text-[11px] font-semibold py-2.5 px-3 rounded-xl flex items-center justify-center gap-1.5">
                    <Lock className="w-3.5 h-3.5 text-slate-400" />
                    <span>Enter teacher's class code above to join</span>
                  </div>
                )}
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
