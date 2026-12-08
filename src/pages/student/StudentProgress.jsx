import React, { useState, useEffect } from 'react';
import { CheckCircle, Clock, Layers, Play, FileText, Eye, KeyRound } from 'lucide-react';
import PdfPreviewModal from '../../components/common/PdfPreviewModal';

export default function StudentProgress({ selectedCourseId: initialCourseId, setActivePage, onOpenLesson }) {
  const [courses, setCourses] = useState([]);
  const [selectedCourseId, setSelectedCourseId] = useState(initialCourseId ? String(initialCourseId) : '');
  const [courseData, setCourseData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [previewPdf, setPreviewPdf] = useState(null);

  useEffect(() => {
    if (initialCourseId) {
      setSelectedCourseId(String(initialCourseId));
    }
  }, [initialCourseId]);

  useEffect(() => {
    async function loadCourses() {
      try {
        const token = localStorage.getItem('learnspace_token');
        const res = await fetch('/api/courses?enrolledOnly=true', {
          headers: { Authorization: `Bearer ${token}` }
        });
        if (res.ok) {
          const list = await res.json();
          setCourses(list);
          if (list.length > 0) {
            setSelectedCourseId((prev) => {
              if (prev && list.some((c) => String(c.id) === String(prev))) return prev;
              return String(list[0].id);
            });
          }
        }
      } catch (err) {
        console.error(err);
      } finally {
        setLoading(false);
      }
    }
    loadCourses();
  }, []);

  useEffect(() => {
    if (!selectedCourseId) return;
    let mounted = true;
    async function loadCourseProgress() {
      setLoading(true);
      try {
        const token = localStorage.getItem('learnspace_token');
        const res = await fetch(`/api/courses/${selectedCourseId}`, {
          headers: { Authorization: `Bearer ${token}` }
        });
        if (res.ok && mounted) {
          setCourseData(await res.json());
        }
      } catch (err) {
        console.error(err);
      } finally {
        if (mounted) setLoading(false);
      }
    }
    loadCourseProgress();
    return () => { mounted = false; };
  }, [selectedCourseId]);

  const modules = courseData?.modules || [];
  const allLessons = modules.flatMap((m) => m.lessons || []);
  const totalLessons = allLessons.length;
  const completedCount = allLessons.filter((l) => l.isCompleted).length;
  const progressPercent = totalLessons > 0 ? Math.round((completedCount / totalLessons) * 100) : 0;

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="bg-white rounded-2xl p-6 border border-slate-200/80 shadow-xs flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h1 className="font-heading font-bold text-xl text-slate-900">Course Classroom & Progress</h1>
          <p className="text-xs text-slate-500 mt-1">
            Follow your course modules, read attached module PDFs, and track real lesson completions.
          </p>
        </div>

        {courses.length > 0 && (
          <div className="flex items-center gap-2 self-start sm:self-auto">
            <span className="text-xs font-semibold text-slate-600">Course:</span>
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
        )}
      </div>

      {!loading && courses.length === 0 ? (
        <div className="bg-white rounded-2xl p-12 text-center text-slate-500 border border-slate-200/80 space-y-3">
          <KeyRound className="w-9 h-9 text-slate-300 mx-auto" />
          <p className="text-sm font-semibold text-slate-800">Not enrolled in any classes yet</p>
          <p className="text-xs text-slate-500">Join a course with your teacher's class code to access modules and lessons.</p>
          {setActivePage && (
            <button
              type="button"
              onClick={() => setActivePage('student-catalog')}
              className="bg-teal-600 hover:bg-teal-700 text-white text-xs font-semibold px-4 py-2 rounded-xl cursor-pointer"
            >
              Join class with code
            </button>
          )}
        </div>
      ) : (
        <>
          {courseData && (
            <div className="bg-white rounded-2xl p-6 border border-slate-200/80 shadow-xs space-y-4">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                <div>
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="text-[11px] font-mono font-bold text-blue-700 bg-blue-50 px-2 py-0.5 rounded">
                      {courseData.course_code}
                    </span>
                    {courseData.subject && (
                      <span className="text-[11px] font-semibold text-teal-800 bg-teal-50 px-2 py-0.5 rounded">
                        {courseData.subject}
                      </span>
                    )}
                    <span className="text-[11px] text-slate-500">{courseData.section_name || 'Section A'}</span>
                  </div>
                  <h2 className="font-heading font-bold text-lg text-slate-900 mt-1.5">{courseData.title}</h2>
                  <p className="text-xs text-slate-500 mt-0.5 tabular-nums">
                    {completedCount} of {totalLessons} published lessons completed
                  </p>
                </div>

                <div className="text-right tabular-nums">
                  <span className="font-heading font-bold text-3xl text-blue-600 font-mono">{progressPercent}%</span>
                  <span className="block text-[11px] text-slate-500">Completion</span>
                </div>
              </div>

              <div className="w-full bg-slate-100 h-2.5 rounded-full overflow-hidden">
                <div className="bg-blue-600 h-full rounded-full transition-all duration-300" style={{ width: `${progressPercent}%` }} />
              </div>
            </div>
          )}

          {loading ? (
            <div className="bg-white rounded-2xl p-12 text-center text-xs text-slate-400 border border-slate-200/80">
              Loading course syllabus…
            </div>
          ) : modules.length === 0 ? (
            <div className="bg-white rounded-2xl p-12 text-center text-slate-400 border border-slate-200/80">
              <Layers className="w-8 h-8 text-slate-300 mx-auto mb-2" />
              <p className="text-sm font-semibold text-slate-700">No modules published yet</p>
            </div>
          ) : (
            <div className="space-y-4">
              {modules.map((m, mIdx) => (
                <div key={m.id} className="bg-white rounded-2xl border border-slate-200/80 shadow-xs overflow-hidden">
                  <div className="p-4 bg-slate-50/80 border-b border-slate-200/80 flex flex-wrap items-center justify-between gap-3">
                    <div className="flex items-center gap-3">
                      <span className="w-7 h-7 bg-teal-50 text-teal-800 rounded-lg flex items-center justify-center font-mono font-bold text-xs">
                        {mIdx + 1}
                      </span>
                      <div>
                        <h3 className="font-heading font-bold text-sm text-slate-900">{m.title}</h3>
                        <p className="text-[11px] text-slate-500">{m.description || 'Module unit'}</p>
                      </div>
                    </div>

                    <div className="flex items-center gap-2">
                      {m.document_url && (
                        <button
                          type="button"
                          onClick={() => setPreviewPdf({
                            title: m.document_title || m.title,
                            subtitle: m.document_original_name,
                            previewUrl: m.document_url,
                            downloadUrl: `${m.document_url}?download=1`
                          })}
                          className="px-3 py-1.5 rounded-lg bg-rose-50 hover:bg-rose-100 text-rose-700 border border-rose-200 text-xs font-semibold flex items-center gap-1.5 cursor-pointer"
                        >
                          <FileText className="w-3.5 h-3.5" />
                          <span>Module PDF</span>
                          <Eye className="w-3.5 h-3.5" />
                        </button>
                      )}
                      <span className="text-xs text-slate-500 font-medium">{m.lessons?.length || 0} lessons</span>
                    </div>
                  </div>

                  <div className="p-4 divide-y divide-slate-100">
                    {(m.lessons || []).length === 0 ? (
                      <p className="text-xs text-slate-400 italic py-2">No lessons published in this module yet.</p>
                    ) : (
                      m.lessons.map((les, lesIdx) => (
                        <div key={les.id} className="py-3 flex items-center justify-between gap-4 first:pt-0 last:pb-0">
                          <div className="flex items-center gap-3 min-w-0">
                            {les.isCompleted ? (
                              <div className="w-6 h-6 rounded-full bg-emerald-50 text-emerald-600 flex items-center justify-center shrink-0">
                                <CheckCircle className="w-4 h-4" />
                              </div>
                            ) : (
                              <div className="w-6 h-6 rounded-full bg-slate-100 text-slate-500 flex items-center justify-center shrink-0 text-xs font-bold">
                                {lesIdx + 1}
                              </div>
                            )}
                            <div className="min-w-0">
                              <span className="text-xs font-semibold text-slate-900 block truncate">{les.title}</span>
                              <span className="text-[11px] text-slate-500 flex items-center gap-1">
                                <Clock className="w-3 h-3" />
                                {les.estimated_minutes || 30} min
                              </span>
                            </div>
                          </div>

                          <button
                            type="button"
                            onClick={() => onOpenLesson && onOpenLesson(les.id)}
                            className={`text-xs font-semibold px-3.5 py-1.5 rounded-lg flex items-center gap-1.5 cursor-pointer shrink-0 ${
                              les.isCompleted
                                ? 'bg-slate-100 text-slate-700 hover:bg-slate-200'
                                : 'bg-blue-600 text-white hover:bg-blue-700'
                            }`}
                          >
                            <Play className="w-3 h-3 fill-current" />
                            <span>{les.isCompleted ? 'Review' : 'Start lesson'}</span>
                          </button>
                        </div>
                      ))
                    )}
                  </div>
                </div>
              ))}
            </div>
          )}
        </>
      )}

      <PdfPreviewModal
        isOpen={Boolean(previewPdf)}
        onClose={() => setPreviewPdf(null)}
        title={previewPdf?.title}
        subtitle={previewPdf?.subtitle}
        previewUrl={previewPdf?.previewUrl}
        downloadUrl={previewPdf?.downloadUrl}
        fileType="pdf"
        allowDownload={true}
      />
    </div>
  );
}
