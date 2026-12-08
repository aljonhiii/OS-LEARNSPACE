import React, { useState, useEffect, useMemo } from 'react';
import {
  Calendar as CalendarIcon, Clock, ChevronLeft, ChevronRight,
  FileText, Award, BookOpen, ArrowUpRight, Loader2
} from 'lucide-react';

const WEEKDAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

function dateKey(d) {
  const dt = new Date(d);
  return `${dt.getFullYear()}-${String(dt.getMonth() + 1).padStart(2, '0')}-${String(dt.getDate()).padStart(2, '0')}`;
}

export default function StudentCalendar({ setActivePage }) {
  const today = useMemo(() => new Date(), []);
  const [viewYear, setViewYear] = useState(today.getFullYear());
  const [viewMonth, setViewMonth] = useState(today.getMonth()); // 0..11
  const [selectedDayKey, setSelectedDayKey] = useState(() => dateKey(today));
  const [events, setEvents] = useState([]);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    let active = true;
    async function loadSchedule() {
      setLoading(true);
      try {
        const token = localStorage.getItem('learnspace_token');
        const headers = { Authorization: `Bearer ${token}` };
        const [aRes, qRes, cRes] = await Promise.all([
          fetch('/api/assignments', { headers }),
          fetch('/api/quizzes', { headers }),
          fetch('/api/courses?enrolledOnly=true', { headers })
        ]);
        if (!active) return;

        const merged = [];
        if (aRes.ok) {
          const list = await aRes.json();
          for (const a of list) {
            if (a.due_at) {
              const dt = new Date(a.due_at);
              if (!Number.isNaN(dt.getTime())) {
                merged.push({
                  id: `assign-${a.id}`,
                  type: 'assignment',
                  title: a.title,
                  course: a.course_code || a.course_title || 'Assignment',
                  date: dt,
                  dateKey: dateKey(dt),
                  timeLabel: dt.toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' }),
                  meta: `Due • Max ${a.max_score || 100} pts`,
                  targetPage: 'student-assignments',
                  badgeClass: 'bg-rose-50 text-rose-700 border-rose-200',
                  dotClass: 'bg-rose-500'
                });
              }
            }
          }
        }

        if (qRes.ok) {
          const list = await qRes.json();
          for (const q of list) {
            const rawDate = q.due_at || q.created_at;
            if (rawDate) {
              const dt = new Date(rawDate);
              if (!Number.isNaN(dt.getTime())) {
                merged.push({
                  id: `quiz-${q.id}`,
                  type: 'quiz',
                  title: q.title,
                  course: q.course_code || q.course_title || 'Quiz',
                  date: dt,
                  dateKey: dateKey(dt),
                  timeLabel: `${q.time_limit_minutes || 15} mins`,
                  meta: `${q.question_count || 0} Questions • Pass ${q.passing_score || 70}%`,
                  targetPage: 'student-quizzes',
                  badgeClass: 'bg-amber-50 text-amber-800 border-amber-200',
                  dotClass: 'bg-amber-500'
                });
              }
            }
          }
        }

        if (cRes.ok) {
          const list = await cRes.json();
          for (const c of list) {
            const rawDate = c.start_at || c.enrolled_at || c.created_at;
            if (rawDate) {
              const dt = new Date(rawDate);
              if (!Number.isNaN(dt.getTime())) {
                merged.push({
                  id: `course-${c.id}`,
                  type: 'course',
                  title: c.title,
                  course: c.course_code || 'Course',
                  date: dt,
                  dateKey: dateKey(dt),
                  timeLabel: c.section_name || 'Active Course',
                  meta: `${c.subject || 'Enrolled Track'}`,
                  targetPage: 'student-courses',
                  badgeClass: 'bg-blue-50 text-blue-700 border-blue-200',
                  dotClass: 'bg-blue-600'
                });
              }
            }
          }
        }

        merged.sort((a, b) => a.date - b.date);
        setEvents(merged);
      } catch (err) {
        console.error('Calendar load error:', err);
      } finally {
        if (active) setLoading(false);
      }
    }
    loadSchedule();
    return () => {
      active = false;
    };
  }, []);

  const eventsByDay = useMemo(() => {
    const map = {};
    for (const ev of events) {
      if (!map[ev.dateKey]) map[ev.dateKey] = [];
      map[ev.dateKey].push(ev);
    }
    return map;
  }, [events]);

  const monthLabel = useMemo(
    () => new Date(viewYear, viewMonth, 1).toLocaleDateString('en-US', { month: 'long', year: 'numeric' }),
    [viewYear, viewMonth]
  );

  const calendarCells = useMemo(() => {
    const firstDayOfWeek = new Date(viewYear, viewMonth, 1).getDay();
    const daysInMonth = new Date(viewYear, viewMonth + 1, 0).getDate();
    const cells = [];
    for (let i = 0; i < firstDayOfWeek; i++) cells.push(null);
    for (let d = 1; d <= daysInMonth; d++) {
      const dt = new Date(viewYear, viewMonth, d);
      cells.push({ day: d, key: dateKey(dt), date: dt });
    }
    return cells;
  }, [viewYear, viewMonth]);

  const goPrevMonth = () => {
    if (viewMonth === 0) {
      setViewYear((y) => y - 1);
      setViewMonth(11);
    } else {
      setViewMonth((m) => m - 1);
    }
  };

  const goNextMonth = () => {
    if (viewMonth === 11) {
      setViewYear((y) => y + 1);
      setViewMonth(0);
    } else {
      setViewMonth((m) => m + 1);
    }
  };

  const goToday = () => {
    const now = new Date();
    setViewYear(now.getFullYear());
    setViewMonth(now.getMonth());
    setSelectedDayKey(dateKey(now));
  };

  const todayKey = dateKey(today);
  const selectedDayEvents = eventsByDay[selectedDayKey] || [];
  const upcomingEvents = useMemo(() => {
    const startOfToday = new Date(today.getFullYear(), today.getMonth(), today.getDate());
    const future = events.filter((e) => e.date >= startOfToday);
    return future.length > 0 ? future.slice(0, 8) : events.slice(-6).reverse();
  }, [events, today]);

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="bg-white rounded-2xl p-6 border border-slate-100 shadow-sm flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <span className="text-[10px] uppercase font-bold tracking-wider text-blue-600 bg-blue-50 px-2.5 py-1 rounded-md">
            Live Schedule &amp; Deadlines
          </span>
          <h1 className="font-heading font-bold text-xl text-slate-900 mt-2">
            Academic Calendar
          </h1>
          <p className="text-xs text-slate-500 mt-0.5">
            Synced directly with your enrolled courses, assignment due dates, and published quizzes.
          </p>
        </div>

        <div className="flex items-center gap-2 self-start sm:self-auto">
          <button
            type="button"
            onClick={goToday}
            className="px-3 py-1.5 text-xs font-semibold text-blue-600 bg-blue-50 hover:bg-blue-100 rounded-xl cursor-pointer transition-colors"
          >
            Today
          </button>
          <div className="flex items-center gap-1.5 text-xs font-semibold text-slate-700 bg-slate-50 px-2.5 py-1.5 rounded-xl border border-slate-200">
            <button
              type="button"
              onClick={goPrevMonth}
              aria-label="Previous month"
              className="p-1 hover:bg-slate-200 rounded-lg cursor-pointer"
            >
              <ChevronLeft className="w-4 h-4 text-slate-600" />
            </button>
            <span className="min-w-[125px] text-center font-heading font-bold">{monthLabel}</span>
            <button
              type="button"
              onClick={goNextMonth}
              aria-label="Next month"
              className="p-1 hover:bg-slate-200 rounded-lg cursor-pointer"
            >
              <ChevronRight className="w-4 h-4 text-slate-600" />
            </button>
          </div>
        </div>
      </div>

      {loading ? (
        <div className="bg-white rounded-2xl p-12 text-center text-xs text-slate-400 border border-slate-100">
          <Loader2 className="w-6 h-6 text-blue-600 animate-spin mx-auto mb-2" />
          Loading your live course schedule...
        </div>
      ) : (
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
          {/* Interactive Month Grid */}
          <div className="lg:col-span-2 bg-white rounded-2xl border border-slate-100 p-5 sm:p-6 shadow-sm space-y-4">
            <div className="grid grid-cols-7 gap-2 text-center text-[11px] font-bold uppercase tracking-wider text-slate-400 pb-2 border-b border-slate-100">
              {WEEKDAYS.map((d) => (
                <div key={d}>{d}</div>
              ))}
            </div>

            <div className="grid grid-cols-7 gap-1.5 sm:gap-2">
              {calendarCells.map((cell, idx) => {
                if (!cell) return <div key={`empty-${idx}`} className="h-16 sm:h-20" />;
                const dayEvents = eventsByDay[cell.key] || [];
                const isToday = cell.key === todayKey;
                const isSelected = cell.key === selectedDayKey;

                return (
                  <button
                    key={cell.key}
                    type="button"
                    onClick={() => setSelectedDayKey(cell.key)}
                    className={`h-16 sm:h-20 rounded-xl p-1.5 sm:p-2 border text-left flex flex-col justify-between transition-all cursor-pointer ${
                      isSelected
                        ? 'bg-blue-50/80 border-blue-500 ring-2 ring-blue-500/20'
                        : isToday
                        ? 'bg-emerald-50/40 border-emerald-300'
                        : dayEvents.length > 0
                        ? 'bg-slate-50/70 border-slate-200 hover:border-blue-300'
                        : 'bg-white border-slate-100 hover:bg-slate-50'
                    }`}
                  >
                    <span
                      className={`text-xs font-bold inline-flex items-center justify-center w-6 h-6 rounded-full tabular-nums ${
                        isToday
                          ? 'bg-blue-600 text-white'
                          : isSelected
                          ? 'text-blue-700'
                          : 'text-slate-700'
                      }`}
                    >
                      {cell.day}
                    </span>

                    {dayEvents.length > 0 && (
                      <div className="flex flex-wrap items-center gap-1">
                        {dayEvents.slice(0, 3).map((ev) => (
                          <span
                            key={ev.id}
                            className={`w-2 h-2 rounded-full ${ev.dotClass}`}
                            title={ev.title}
                          />
                        ))}
                        {dayEvents.length > 3 && (
                          <span className="text-[9px] font-bold text-slate-400">+{dayEvents.length - 3}</span>
                        )}
                      </div>
                    )}
                  </button>
                );
              })}
            </div>

            {/* Legend */}
            <div className="flex flex-wrap items-center gap-4 pt-3 border-t border-slate-100 text-[11px] text-slate-500">
              <span className="flex items-center gap-1.5">
                <span className="w-2.5 h-2.5 rounded-full bg-rose-500" />
                Assignment Deadlines
              </span>
              <span className="flex items-center gap-1.5">
                <span className="w-2.5 h-2.5 rounded-full bg-amber-500" />
                Quizzes &amp; Exams
              </span>
              <span className="flex items-center gap-1.5">
                <span className="w-2.5 h-2.5 rounded-full bg-blue-600" />
                Course Milestones
              </span>
            </div>
          </div>

          {/* Right Panel: Selected Day + Upcoming Deadlines */}
          <div className="space-y-4">
            <div className="bg-white rounded-2xl border border-slate-100 p-5 shadow-sm space-y-3">
              <div className="flex items-center justify-between border-b border-slate-100 pb-2.5">
                <h2 className="font-heading font-bold text-sm text-slate-900">
                  {new Date(`${selectedDayKey}T00:00:00`).toLocaleDateString('en-US', {
                    weekday: 'short',
                    month: 'short',
                    day: 'numeric'
                  })}
                </h2>
                <span className="text-[10px] font-bold text-slate-400 uppercase">
                  {selectedDayEvents.length} {selectedDayEvents.length === 1 ? 'Event' : 'Events'}
                </span>
              </div>

              {selectedDayEvents.length === 0 ? (
                <p className="text-xs text-slate-400 py-3">
                  No deadlines or events scheduled for this date.
                </p>
              ) : (
                <div className="space-y-2.5">
                  {selectedDayEvents.map((ev) => (
                    <div
                      key={ev.id}
                      className="p-3 rounded-xl border border-slate-100 bg-slate-50/70 space-y-1.5"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className={`text-[10px] font-bold px-2 py-0.5 rounded-md border ${ev.badgeClass}`}>
                          {ev.course}
                        </span>
                        <span className="text-[10px] font-mono text-slate-400">{ev.timeLabel}</span>
                      </div>
                      <p className="text-xs font-bold text-slate-900">{ev.title}</p>
                      <div className="flex items-center justify-between text-[11px] text-slate-500">
                        <span>{ev.meta}</span>
                        {setActivePage && (
                          <button
                            type="button"
                            onClick={() => setActivePage(ev.targetPage)}
                            className="text-blue-600 font-semibold hover:underline inline-flex items-center gap-0.5 cursor-pointer"
                          >
                            Open <ArrowUpRight className="w-3 h-3" />
                          </button>
                        )}
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>

            <div className="bg-white rounded-2xl border border-slate-100 p-5 shadow-sm space-y-3">
              <div className="flex items-center gap-2 border-b border-slate-100 pb-2.5">
                <CalendarIcon className="w-4 h-4 text-blue-600" />
                <h2 className="font-heading font-bold text-sm text-slate-900">Upcoming &amp; Recent Items</h2>
              </div>

              {upcomingEvents.length === 0 ? (
                <p className="text-xs text-slate-400 py-3">
                  Enroll in courses to track assignment due dates and quizzes automatically.
                </p>
              ) : (
                <div className="space-y-2.5 max-h-72 overflow-y-auto pr-1">
                  {upcomingEvents.map((ev) => {
                    const Icon = ev.type === 'assignment' ? FileText : ev.type === 'quiz' ? Award : BookOpen;
                    return (
                      <button
                        key={ev.id}
                        type="button"
                        onClick={() => {
                          setViewYear(ev.date.getFullYear());
                          setViewMonth(ev.date.getMonth());
                          setSelectedDayKey(ev.dateKey);
                        }}
                        className="w-full text-left p-3 rounded-xl border border-slate-100 hover:border-blue-200 hover:bg-blue-50/30 transition-colors cursor-pointer space-y-1"
                      >
                        <div className="flex items-center justify-between gap-2">
                          <span className="inline-flex items-center gap-1.5 text-xs font-bold text-slate-800 truncate">
                            <Icon className="w-3.5 h-3.5 text-blue-600 shrink-0" />
                            <span className="truncate">{ev.title}</span>
                          </span>
                          <span className="text-[10px] font-mono text-slate-400 shrink-0">
                            {ev.date.toLocaleDateString('en-US', { month: 'short', day: 'numeric' })}
                          </span>
                        </div>
                        <p className="text-[11px] text-slate-500 flex items-center gap-1.5">
                          <Clock className="w-3 h-3 text-slate-400" />
                          <span>{ev.course} • {ev.meta}</span>
                        </p>
                      </button>
                    );
                  })}
                </div>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
