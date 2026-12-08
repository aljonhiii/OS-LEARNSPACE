import React, { useState, useEffect, useMemo } from 'react';
import { Award, CheckCircle, Scale, BookOpen, MessageSquare, Clock } from 'lucide-react';
import { formatPhDate } from '../../utils/dateUtils';

function getLetterBadgeStyle(letter) {
  switch (letter) {
    case 'A': return 'bg-emerald-100 text-emerald-800 border-emerald-200';
    case 'B': return 'bg-blue-100 text-blue-800 border-blue-200';
    case 'C': return 'bg-amber-100 text-amber-800 border-amber-200';
    case 'D': return 'bg-orange-100 text-orange-800 border-orange-200';
    case 'F': return 'bg-rose-100 text-rose-800 border-rose-200';
    default: return 'bg-slate-100 text-slate-600 border-slate-200';
  }
}

export default function StudentGrades() {
  const [gradeData, setGradeData] = useState(null);
  const [selectedCourseId, setSelectedCourseId] = useState('all');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);

  useEffect(() => {
    let active = true;
    async function loadMyGrades() {
      setLoading(true);
      setError(null);
      try {
        const token = localStorage.getItem('learnspace_token');
        const res = await fetch('/api/gradebook/my-grades', {
          headers: { Authorization: `Bearer ${token}` }
        });
        if (!active) return;
        if (res.ok) {
          setGradeData(await res.json());
        } else {
          setError('Unable to load your weighted grades.');
        }
      } catch (err) {
        console.error('Failed to load grades:', err);
        if (active) setError('Network error while loading gradebook.');
      } finally {
        if (active) setLoading(false);
      }
    }
    loadMyGrades();
    return () => { active = false; };
  }, []);

  const courses = gradeData?.courses || [];

  const visibleCourses = useMemo(() => {
    if (selectedCourseId === 'all') return courses;
    return courses.filter((c) => String(c.course.id) === String(selectedCourseId));
  }, [courses, selectedCourseId]);

  const summaryStats = useMemo(() => {
    let totalItems = 0;
    let gradedItems = 0;
    let totalEarned = 0;
    let totalPossible = 0;

    courses.forEach(({ student }) => {
      const entries = Object.values(student?.itemGrades || {});
      totalItems += entries.length;
      entries.forEach((e) => {
        if (e.score !== null && e.score !== undefined) {
          gradedItems += 1;
          totalEarned += Number(e.score);
          totalPossible += Number(e.max_score || 0);
        }
      });
    });

    return {
      totalItems,
      gradedItems,
      totalEarned: Math.round(totalEarned * 100) / 100,
      totalPossible: Math.round(totalPossible * 100) / 100
    };
  }, [courses]);

  const hasAnyGradedCourse = courses.some((c) => (c.student?.activeWeightTotal || 0) > 0);

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="bg-white rounded-2xl p-6 border border-slate-200/80 shadow-xs flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <span className="text-[10px] uppercase font-bold tracking-wider text-blue-700 bg-blue-50 px-2.5 py-1 rounded-md">
            Weighted Academic Record
          </span>
          <h1 className="font-heading font-bold text-xl text-slate-900 mt-2">
            Grades &amp; Instructor Feedback
          </h1>
          <p className="text-xs text-slate-500 mt-0.5">
            Automatic weighted grades calculated from your courses&apos; assignments, quizzes, activities, and examinations.
          </p>
        </div>

        {/* Term Weighted Average Pill */}
        <div className="flex items-center gap-3 bg-slate-50 border border-slate-200 px-4 py-3 rounded-2xl shrink-0">
          <div className={`w-10 h-10 rounded-xl border flex items-center justify-center font-heading font-bold text-base ${getLetterBadgeStyle(gradeData?.overallLetter)}`}>
            {gradeData?.overallLetter || '—'}
          </div>
          <div>
            <span className="text-[10px] uppercase font-bold text-slate-400 block">Overall Weighted Avg</span>
            <span className="font-heading font-bold text-lg text-slate-900 block tabular-nums">
              {hasAnyGradedCourse ? `${gradeData.overallAverage}%` : 'Not yet graded'}
            </span>
          </div>
        </div>
      </div>

      {error && (
        <div className="p-3.5 bg-rose-50 border border-rose-200 text-rose-800 rounded-xl text-xs font-medium">
          {error}
        </div>
      )}

      {/* Summary KPI Cards */}
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
        <div className="bg-white rounded-2xl p-5 border border-slate-200/80 shadow-xs">
          <span className="text-xs text-slate-500 font-semibold block">Enrolled Courses</span>
          <span className="font-heading font-bold text-2xl text-slate-900 mt-1 block tabular-nums">
            {courses.length}
          </span>
          <span className="text-[11px] text-slate-400 mt-0.5 block">Active weighted gradebooks</span>
        </div>

        <div className="bg-white rounded-2xl p-5 border border-slate-200/80 shadow-xs">
          <span className="text-xs text-slate-500 font-semibold block">Graded Assessments</span>
          <span className="font-heading font-bold text-2xl text-emerald-700 mt-1 block tabular-nums">
            {summaryStats.gradedItems} <span className="text-sm font-normal text-slate-400">/ {summaryStats.totalItems}</span>
          </span>
          <span className="text-[11px] text-slate-400 mt-0.5 block">Assignments, quizzes, activities &amp; exams</span>
        </div>

        <div className="bg-white rounded-2xl p-5 border border-slate-200/80 shadow-xs">
          <span className="text-xs text-slate-500 font-semibold block">Raw Points Earned</span>
          <span className="font-heading font-bold text-2xl text-blue-700 mt-1 block tabular-nums">
            {summaryStats.totalEarned} <span className="text-sm font-normal text-slate-400">/ {summaryStats.totalPossible} pts</span>
          </span>
          <span className="text-[11px] text-slate-400 mt-0.5 block">Across all scored items</span>
        </div>
      </div>

      {/* Course Selector Tabs */}
      {courses.length > 1 && (
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => setSelectedCourseId('all')}
            className={`px-3.5 py-2 rounded-xl text-xs font-semibold border transition-colors cursor-pointer ${
              selectedCourseId === 'all'
                ? 'bg-blue-600 text-white border-blue-600'
                : 'bg-white text-slate-600 border-slate-200 hover:bg-slate-50'
            }`}
          >
            All Courses ({courses.length})
          </button>
          {courses.map(({ course }) => (
            <button
              key={course.id}
              type="button"
              onClick={() => setSelectedCourseId(String(course.id))}
              className={`px-3.5 py-2 rounded-xl text-xs font-semibold border transition-colors cursor-pointer ${
                String(selectedCourseId) === String(course.id)
                  ? 'bg-blue-600 text-white border-blue-600'
                  : 'bg-white text-slate-600 border-slate-200 hover:bg-slate-50'
              }`}
            >
              {course.course_code} — {course.title}
            </button>
          ))}
        </div>
      )}

      {/* Course Gradebooks */}
      {loading ? (
        <div className="bg-white rounded-2xl p-12 text-center text-xs text-slate-400 border border-slate-200/80">
          <div className="w-6 h-6 border-2 border-blue-600 border-t-transparent rounded-full animate-spin mx-auto mb-2" />
          Calculating weighted grades...
        </div>
      ) : visibleCourses.length === 0 ? (
        <div className="bg-white rounded-2xl p-12 text-center border border-slate-200/80">
          <Award className="w-8 h-8 text-slate-300 mx-auto mb-2" />
          <p className="text-sm font-semibold text-slate-700">No course gradebooks available</p>
          <p className="text-xs text-slate-500 mt-1">
            Enroll in a course using a class code to see your weighted grading categories and scores.
          </p>
        </div>
      ) : (
        <div className="space-y-6">
          {visibleCourses.map(({ course, categories, student }) => {
            const catNameById = new Map(categories.map((c) => [Number(c.id), c.name]));
            const entries = Object.values(student.itemGrades || {});

            return (
              <div key={course.id} className="bg-white rounded-2xl border border-slate-200/80 shadow-xs overflow-hidden">
                {/* Course Banner */}
                <div className="p-5 bg-slate-50/80 border-b border-slate-200/80 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                  <div>
                    <div className="flex items-center gap-2">
                      <span className="text-[10px] font-mono font-bold text-blue-700 bg-blue-100/80 px-2 py-0.5 rounded">
                        {course.course_code}
                      </span>
                      {course.section_name && (
                        <span className="text-[11px] font-semibold text-slate-500">
                          Section: {course.section_name}
                        </span>
                      )}
                    </div>
                    <h2 className="font-heading font-bold text-base text-slate-900 mt-1">{course.title}</h2>
                  </div>

                  <div className="flex items-center gap-3">
                    <div className="text-right tabular-nums">
                      <span className="text-[10px] uppercase font-bold text-slate-400 block">Final Weighted Grade</span>
                      <span className="font-heading font-bold text-xl text-slate-900">
                        {student.activeWeightTotal > 0 ? `${student.weightedFinalPct}%` : '—'}
                      </span>
                      {student.activeWeightTotal > 0 && student.activeWeightTotal < 100 && (
                        <span className="text-[10px] text-slate-400 block">
                          Based on {student.activeWeightTotal}% graded weight
                        </span>
                      )}
                    </div>
                    <span className={`px-3 py-1.5 rounded-xl border font-heading font-bold text-sm ${getLetterBadgeStyle(student.letterGrade)}`}>
                      {student.letterGrade}
                    </span>
                  </div>
                </div>

                {/* Grading System Weight Breakdown */}
                <div className="p-5 border-b border-slate-100">
                  <div className="flex items-center gap-1.5 text-xs font-bold text-slate-700 mb-3">
                    <Scale className="w-3.5 h-3.5 text-blue-600" />
                    <span>Course Grading System</span>
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
                    {student.categoryBreakdown.map((cat) => (
                      <div key={cat.category_id} className="p-3.5 rounded-xl bg-slate-50 border border-slate-200/70">
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-xs font-bold text-slate-800 truncate">{cat.name}</span>
                          <span className="text-[11px] font-mono font-bold text-blue-700 bg-blue-50 px-1.5 py-0.5 rounded tabular-nums">
                            {cat.weight}%
                          </span>
                        </div>
                        <div className="mt-2 flex items-baseline justify-between tabular-nums">
                          <span className="font-heading font-bold text-lg text-slate-900">
                            {cat.percentage !== null ? `${cat.percentage}%` : '—'}
                          </span>
                          <span className="text-[11px] text-slate-500">
                            {cat.gradedCount}/{cat.totalItems} graded
                          </span>
                        </div>
                        <div className="w-full h-1.5 bg-slate-200 rounded-full overflow-hidden mt-2">
                          <div
                            className="h-full bg-blue-600 rounded-full transition-all"
                            style={{ width: `${Math.min(100, cat.percentage || 0)}%` }}
                          />
                        </div>
                      </div>
                    ))}
                  </div>
                </div>

                {/* Itemized Ledger Table */}
                {entries.length === 0 ? (
                  <div className="p-8 text-center text-xs text-slate-400">
                    <BookOpen className="w-6 h-6 text-slate-300 mx-auto mb-1.5" />
                    No gradebook items posted in this course yet.
                  </div>
                ) : (
                  <div className="overflow-x-auto">
                    <table className="w-full text-left border-collapse">
                      <thead>
                        <tr className="bg-slate-50/70 border-b border-slate-100 text-[11px] font-bold uppercase tracking-wider text-slate-500">
                          <th className="py-3 px-5">Assessment</th>
                          <th className="py-3 px-4">Category</th>
                          <th className="py-3 px-4">Score</th>
                          <th className="py-3 px-4">Instructor Remarks</th>
                          <th className="py-3 px-5 text-right">Updated</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100 text-xs">
                        {entries.map((entry) => {
                          const isGraded = entry.score !== null && entry.score !== undefined;
                          const catLabel = catNameById.get(Number(entry.category_id)) || entry.source_type;
                          return (
                            <tr key={entry.key} className="hover:bg-slate-50/60">
                              <td className="py-3.5 px-5 font-semibold text-slate-900">
                                {entry.title}
                              </td>
                              <td className="py-3.5 px-4">
                                <span className="text-[11px] font-semibold text-slate-600 bg-slate-100 px-2 py-0.5 rounded-md">
                                  {catLabel}
                                </span>
                              </td>
                              <td className="py-3.5 px-4 tabular-nums whitespace-nowrap">
                                {isGraded ? (
                                  <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-xs font-bold font-mono bg-emerald-50 text-emerald-700">
                                    <CheckCircle className="w-3.5 h-3.5" />
                                    {entry.score} / {entry.max_score} ({entry.percentage}%)
                                  </span>
                                ) : (
                                  <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-[11px] font-medium bg-slate-100 text-slate-500">
                                    <Clock className="w-3 h-3" />
                                    Pending
                                  </span>
                                )}
                              </td>
                              <td className="py-3.5 px-4 text-slate-600 max-w-xs">
                                {entry.remarks ? (
                                  <span className="inline-flex items-start gap-1.5 text-[11px]">
                                    <MessageSquare className="w-3.5 h-3.5 text-slate-400 shrink-0 mt-0.5" />
                                    <span>{entry.remarks}</span>
                                  </span>
                                ) : (
                                  <span className="text-slate-400 text-[11px]">—</span>
                                )}
                              </td>
                              <td className="py-3.5 px-5 text-right font-mono text-[11px] text-slate-500 whitespace-nowrap">
                                {entry.updatedAt ? formatPhDate(entry.updatedAt) : '—'}
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
