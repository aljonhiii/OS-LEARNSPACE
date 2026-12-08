import React, { useState, useEffect } from 'react';
import { BookOpen, ArrowRight, Play, Clock, Sparkles, KeyRound, Calendar } from 'lucide-react';
import MiniCalendar from '../common/MiniCalendar';
import RealtimeActivityChart from '../common/RealtimeActivityChart';
import { formatPhDateTime } from '../../utils/dateUtils';

export default function StudentDashboard({ onNavigate, onOpenCourse, onOpenLesson }) {
  const [dashboardData, setDashboardData] = useState(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    let active = true;
    async function loadData() {
      try {
        const token = localStorage.getItem('learnspace_token');
        const res = await fetch('/api/dashboard/summary', {
          headers: { Authorization: `Bearer ${token}` }
        });
        if (active && res.ok) {
          setDashboardData(await res.json());
        }
      } catch (err) {
        console.error('Failed to load student dashboard:', err);
      } finally {
        if (active) setLoading(false);
      }
    }
    loadData();
    return () => { active = false; };
  }, []);

  const courses = dashboardData?.courses || [];
  const nextAssignment = (dashboardData?.upcomingAssignments || []).find((a) => !a.submission_status)
    || dashboardData?.upcomingAssignments?.[0]
    || null;
  const nextLesson = dashboardData?.nextLesson || null;
  const overallProgress = dashboardData?.overallProgress ?? 0;
  const totalLessons = dashboardData?.stats?.totalLessons ?? courses.reduce((s, c) => s + Number(c.total_lessons || 0), 0);
  const completedLessons = dashboardData?.stats?.completedLessons ?? courses.reduce((s, c) => s + Number(c.completed_lessons || 0), 0);

  return (
    <div className="space-y-6">
      {/* 1. HERO CARD: NEXT UPCOMING ASSIGNMENT OR QUICK JOIN CLASS */}
      <div className="bg-white rounded-2xl p-5 border border-slate-200/80 shadow-xs">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
          <div className="flex items-center gap-4">
            <div className="w-12 h-12 bg-blue-50 text-blue-600 rounded-2xl flex items-center justify-center shrink-0">
              <Sparkles className="w-6 h-6" />
            </div>
            <div>
              {nextAssignment ? (
                <>
                  <div className="flex items-center gap-2">
                    <h2 className="font-heading font-bold text-slate-900 text-base">Next Assignment</h2>
                    <span className="bg-amber-50 text-amber-700 text-[10px] font-bold px-2 py-0.5 rounded-full border border-amber-200">
                      {nextAssignment.submission_status ? nextAssignment.submission_status : 'Upcoming'}
                    </span>
                  </div>
                  <p className="text-xs text-slate-600 mt-0.5">
                    <span className="font-semibold text-slate-800">{nextAssignment.title}</span> — {nextAssignment.course_title}
                  </p>
                  {nextAssignment.due_at && (
                    <p className="text-[11px] text-slate-400 mt-0.5 flex items-center gap-1">
                      <Calendar className="w-3 h-3" />
                      Due {formatPhDateTime(nextAssignment.due_at)}
                    </p>
                  )}
                </>
              ) : (
                <>
                  <h2 className="font-heading font-bold text-slate-900 text-base">Ready to Learn</h2>
                  <p className="text-xs text-slate-500 mt-0.5">
                    {courses.length > 0
                      ? 'You have no pending assignments right now. Explore lessons or join another class.'
                      : 'Enter your teacher’s class code to enroll in your first course.'}
                  </p>
                </>
              )}
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2.5">
            <button
              type="button"
              onClick={() => onNavigate && onNavigate('student-catalog')}
              className="bg-slate-100 hover:bg-slate-200 text-slate-800 text-xs font-semibold px-4 py-2.5 rounded-xl transition-colors flex items-center gap-1.5 cursor-pointer"
            >
              <KeyRound className="w-3.5 h-3.5 text-blue-600" />
              <span>Join Class with Code</span>
            </button>
            {nextAssignment && (
              <button
                type="button"
                onClick={() => onNavigate && onNavigate('student-assignments')}
                className="bg-blue-600 hover:bg-blue-700 text-white text-xs font-semibold px-4 py-2.5 rounded-xl transition-colors cursor-pointer"
              >
                View Assignments
              </button>
            )}
          </div>
        </div>
      </div>

      {/* 2. OVERALL PROGRESS + CONTINUE LEARNING */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        <div className="lg:col-span-1 bg-white rounded-2xl p-5 border border-slate-200/80 shadow-xs flex flex-col justify-between">
          <div className="flex items-center justify-between mb-2">
            <h3 className="font-heading font-semibold text-slate-800 text-sm">Overall Completion</h3>
            <span className="text-xs font-bold text-blue-700 bg-blue-50 px-2 py-0.5 rounded-full tabular-nums">
              {courses.length} {courses.length === 1 ? 'Course' : 'Courses'}
            </span>
          </div>

          <div className="flex flex-col items-center justify-center my-auto py-3">
            <div className="relative w-36 h-36 flex items-center justify-center">
              <svg className="w-full h-full transform -rotate-90" viewBox="0 0 100 100">
                <circle cx="50" cy="50" r="40" stroke="#E2E8F0" strokeWidth="9" fill="transparent" />
                <circle
                  cx="50"
                  cy="50"
                  r="40"
                  stroke="#2563EB"
                  strokeWidth="9"
                  fill="transparent"
                  strokeDasharray="251.2"
                  strokeDashoffset={251.2 * (1 - Math.min(100, overallProgress) / 100)}
                  strokeLinecap="round"
                  className="transition-all duration-700 ease-out"
                />
              </svg>
              <div className="absolute inset-0 flex flex-col items-center justify-center text-center tabular-nums">
                <span className="font-heading text-2xl font-bold text-slate-900">{overallProgress}%</span>
                <span className="text-[10px] text-slate-400 font-medium">Lesson Progress</span>
              </div>
            </div>
          </div>

          <p className="text-center text-xs text-slate-500 tabular-nums">
            {completedLessons} of {totalLessons} published lessons completed
          </p>
        </div>

        {/* Continue Learning Card */}
        <div className="lg:col-span-2 bg-slate-900 text-white rounded-2xl p-6 shadow-xs flex flex-col justify-between border border-slate-800">
          <div>
            <div className="flex items-center justify-between mb-2">
              <span className="bg-blue-600/30 text-blue-200 border border-blue-400/30 text-[10px] font-bold px-2.5 py-1 rounded-full uppercase tracking-wider">
                {nextLesson ? 'Continue Learning' : 'Student Portal'}
              </span>
              {nextLesson?.estimated_minutes && (
                <span className="text-xs text-slate-300 tabular-nums">{nextLesson.estimated_minutes} mins read</span>
              )}
            </div>
            <h3 className="font-heading text-xl font-bold text-white mt-3">
              {nextLesson ? nextLesson.title : 'Explore Your Enrolled Classes'}
            </h3>
            <p className="text-slate-300 text-xs mt-1.5 max-w-lg leading-relaxed">
              {nextLesson
                ? `${nextLesson.course_title} • ${nextLesson.module_title}`
                : 'Open your courses to review structured lessons, interactive slide decks, PDF materials, and quizzes.'}
            </p>
          </div>

          <div className="pt-6 flex items-center justify-between gap-3">
            <div className="flex items-center gap-2 text-xs text-slate-300">
              <Clock className="w-4 h-4 text-blue-400" />
              <span>{nextLesson ? nextLesson.course_code : `${courses.length} active enrollments`}</span>
            </div>

            {nextLesson ? (
              <button
                type="button"
                onClick={() => (onOpenLesson ? onOpenLesson(nextLesson.id) : onNavigate && onNavigate('student-courses'))}
                className="bg-white text-slate-900 hover:bg-blue-50 font-semibold text-xs px-5 py-2.5 rounded-xl transition-colors flex items-center gap-2 cursor-pointer"
              >
                <Play className="w-3.5 h-3.5 fill-current text-blue-600" />
                <span>Open Lesson</span>
              </button>
            ) : (
              <button
                type="button"
                onClick={() => onNavigate && onNavigate(courses.length > 0 ? 'student-courses' : 'student-catalog')}
                className="bg-white text-slate-900 hover:bg-blue-50 font-semibold text-xs px-5 py-2.5 rounded-xl transition-colors flex items-center gap-2 cursor-pointer"
              >
                <BookOpen className="w-3.5 h-3.5 text-blue-600" />
                <span>{courses.length > 0 ? 'My Courses' : 'Join a Class'}</span>
              </button>
            )}
          </div>
        </div>
      </div>

      {/* STUDY ACTIVITY CHART */}
      {dashboardData?.activityChart && (
        <RealtimeActivityChart
          title="Study Activity"
          subtitle="Lesson completions, assignment submissions, and quiz attempts"
          metricLabel="Activity"
          unit=""
          accentColor="#2563EB"
          dataSets={dashboardData.activityChart}
        />
      )}

      {/* 3. MY COURSES & CALENDAR ROW */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        <div className="lg:col-span-2 bg-white rounded-2xl p-5 border border-slate-200/80 shadow-xs">
          <div className="flex items-center justify-between mb-4">
            <h3 className="font-heading font-semibold text-slate-900 text-sm">My Enrolled Courses</h3>
            <button
              type="button"
              onClick={() => onNavigate && onNavigate('student-courses')}
              className="text-xs font-semibold text-blue-600 hover:text-blue-700 flex items-center gap-1 cursor-pointer"
            >
              <span>View All</span>
              <ArrowRight className="w-3.5 h-3.5" />
            </button>
          </div>

          {loading ? (
            <div className="py-10 text-center text-xs text-slate-400">Loading your enrolled courses...</div>
          ) : courses.length === 0 ? (
            <div className="py-10 text-center space-y-2.5 bg-slate-50 rounded-xl border border-slate-200/70">
              <BookOpen className="w-7 h-7 text-slate-300 mx-auto" />
              <p className="text-xs font-semibold text-slate-700">No enrolled courses yet</p>
              <button
                type="button"
                onClick={() => onNavigate && onNavigate('student-catalog')}
                className="inline-flex items-center gap-1.5 px-4 py-2 bg-blue-600 hover:bg-blue-700 text-white text-xs font-semibold rounded-xl cursor-pointer"
              >
                <KeyRound className="w-3.5 h-3.5" />
                <span>Join a Class with Code</span>
              </button>
            </div>
          ) : (
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              {courses.map((course) => {
                const pct = Number(course.progress_pct || 0);
                return (
                  <button
                    key={course.id}
                    type="button"
                    onClick={() => (onOpenCourse ? onOpenCourse(course.id) : onNavigate && onNavigate('student-courses'))}
                    className="text-left group p-4 rounded-xl border border-slate-200/80 hover:border-blue-300 transition-all bg-slate-50/50 hover:bg-white hover:shadow-xs cursor-pointer flex flex-col justify-between"
                  >
                    <div className="w-full">
                      <div className="h-28 rounded-lg overflow-hidden mb-3 relative bg-slate-200">
                        {course.cover_image ? (
                          <img
                            src={course.cover_image}
                            alt={course.title}
                            className="w-full h-full object-cover group-hover:scale-105 transition-transform duration-300"
                          />
                        ) : (
                          <div className="w-full h-full flex items-center justify-center bg-slate-100 text-slate-400">
                            <BookOpen className="w-7 h-7" />
                          </div>
                        )}
                        <span className="absolute top-2 left-2 bg-white/95 text-[10px] font-bold font-mono text-slate-800 px-2 py-0.5 rounded-md">
                          {course.course_code}
                        </span>
                      </div>

                      <h4 className="font-heading font-semibold text-slate-900 text-xs line-clamp-1 group-hover:text-blue-600 transition-colors">
                        {course.title}
                      </h4>
                    </div>

                    <div className="w-full mt-4 pt-3 border-t border-slate-100">
                      <div className="flex justify-between text-[11px] text-slate-500 mb-1.5 font-medium tabular-nums">
                        <span>Progress ({course.completed_lessons || 0}/{course.total_lessons || 0})</span>
                        <span className="font-semibold text-blue-600">{pct}%</span>
                      </div>
                      <div className="w-full h-2 bg-slate-200/80 rounded-full overflow-hidden">
                        <div
                          className="h-full bg-blue-600 rounded-full transition-all duration-500"
                          style={{ width: `${Math.min(100, pct)}%` }}
                        />
                      </div>
                    </div>
                  </button>
                );
              })}
            </div>
          )}
        </div>

        {/* Mini Calendar Widget */}
        <div className="lg:col-span-1">
          <MiniCalendar onFullCalendar={() => onNavigate && onNavigate('student-calendar')} />
        </div>
      </div>
    </div>
  );
}
