import React, { useState, useEffect, useMemo, useCallback } from 'react';
import {
  Download, Search, BookOpen, TrendingUp, CheckCircle, X,
  Sliders, Plus, Edit3, History, AlertCircle, Trash2
} from 'lucide-react';
import { formatPhDate } from '../../utils/dateUtils';

function letterColor(letter) {
  if (letter === 'A') return 'bg-emerald-50 text-emerald-700 border-emerald-200';
  if (letter === 'B') return 'bg-blue-50 text-blue-700 border-blue-200';
  if (letter === 'C') return 'bg-amber-50 text-amber-800 border-amber-200';
  if (letter === 'D') return 'bg-orange-50 text-orange-800 border-orange-200';
  if (letter === 'F') return 'bg-rose-50 text-rose-700 border-rose-200';
  return 'bg-slate-100 text-slate-600 border-slate-200';
}

export default function TeacherGradebook() {
  const [courses, setCourses] = useState([]);
  const [selectedCourseId, setSelectedCourseId] = useState('');
  const [gradebook, setGradebook] = useState(null);
  const [search, setSearch] = useState('');
  const [loading, setLoading] = useState(true);

  // Active sub-tab: 'matrix' | 'history'
  const [activeTab, setActiveTab] = useState('matrix');

  // Modals
  const [weightsModalOpen, setWeightsModalOpen] = useState(false);
  const [draftCategories, setDraftCategories] = useState([]);
  const [savingWeights, setSavingWeights] = useState(false);

  const [addItemModalOpen, setAddItemModalOpen] = useState(false);
  const [newItemCategoryId, setNewItemCategoryId] = useState('');
  const [newItemTitle, setNewItemTitle] = useState('');
  const [newItemMaxScore, setNewItemMaxScore] = useState(100);
  const [savingItem, setSavingItem] = useState(false);

  // Edit single student grade modal
  const [editGradeModal, setEditGradeModal] = useState(null); // { student, item, currentEntry }
  const [editScore, setEditScore] = useState('');
  const [editRemarks, setEditRemarks] = useState('');
  const [savingScore, setSavingScore] = useState(false);

  // Inspect individual student breakdown modal
  const [inspectStudentId, setInspectStudentId] = useState(null);

  const [toast, setToast] = useState(null);
  const showToast = (type, text) => {
    setToast({ type, text });
    setTimeout(() => setToast(null), 4000);
  };

  useEffect(() => {
    async function loadCourses() {
      try {
        const token = localStorage.getItem('learnspace_token');
        const res = await fetch('/api/courses', { headers: { Authorization: `Bearer ${token}` } });
        if (res.ok) {
          const list = await res.json();
          setCourses(list);
          if (list.length > 0) setSelectedCourseId(String(list[0].id));
        }
      } catch (err) {
        console.error(err);
      }
    }
    loadCourses();
  }, []);

  const loadGradebook = useCallback(async (courseId) => {
    if (!courseId) return;
    setLoading(true);
    try {
      const token = localStorage.getItem('learnspace_token');
      const res = await fetch(`/api/gradebook?courseId=${courseId}`, {
        headers: { Authorization: `Bearer ${token}` }
      });
      if (res.ok) {
        const data = await res.json();
        setGradebook(data);
        if (data.categories?.length > 0) {
          setNewItemCategoryId((prev) => prev || String(data.categories.find((c) => c.category_type === 'activity')?.id || data.categories[0].id));
        }
      }
    } catch (err) {
      console.error(err);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (selectedCourseId) loadGradebook(selectedCourseId);
  }, [selectedCourseId, loadGradebook]);

  const categories = useMemo(() => gradebook?.categories || [], [gradebook]);
  const students = useMemo(() => gradebook?.students || [], [gradebook]);
  const changeLogs = useMemo(() => gradebook?.changeLogs || [], [gradebook]);

  const allColumns = useMemo(() => {
    if (!gradebook) return [];
    const assignCols = (gradebook.assignments || []).map((a) => ({
      key: `assignment:${a.id}`,
      source_type: 'assignment',
      source_id: a.id,
      title: a.title,
      max_score: a.max_score,
      category_id: a.category_id,
      tag: 'Assignment'
    }));
    const quizCols = (gradebook.quizzes || []).map((q) => ({
      key: `quiz:${q.id}`,
      source_type: 'quiz',
      source_id: q.id,
      title: q.title,
      max_score: q.max_score,
      category_id: q.category_id,
      tag: 'Quiz'
    }));
    const itemCols = (gradebook.gradeItems || []).map((gi) => ({
      key: `grade_item:${gi.id}`,
      source_type: 'grade_item',
      source_id: gi.id,
      title: gi.title,
      max_score: gi.max_score,
      category_id: gi.category_id,
      tag: gi.category_name || gi.item_type,
      removable: true
    }));
    return [...assignCols, ...quizCols, ...itemCols];
  }, [gradebook]);

  const filteredStudents = useMemo(() => {
    const q = search.toLowerCase().trim();
    return students.filter((s) => !q || s.name.toLowerCase().includes(q) || s.email.toLowerCase().includes(q));
  }, [students, search]);

  const inspectStudent = useMemo(
    () => students.find((s) => s.id === inspectStudentId) || null,
    [students, inspectStudentId]
  );

  // Grading System Weights Modal
  const openWeightsModal = () => {
    setDraftCategories(categories.map((c) => ({ ...c, weight: Number(c.weight) })));
    setWeightsModalOpen(true);
  };

  const draftWeightSum = useMemo(
    () => Math.round(draftCategories.reduce((acc, c) => acc + (parseFloat(c.weight) || 0), 0) * 100) / 100,
    [draftCategories]
  );

  const handleSaveWeights = async (e) => {
    e.preventDefault();
    if (Math.abs(draftWeightSum - 100) > 0.01) {
      showToast('error', `Total weight must equal exactly 100% (currently ${draftWeightSum}%).`);
      return;
    }
    setSavingWeights(true);
    try {
      const token = localStorage.getItem('learnspace_token');
      const res = await fetch(`/api/gradebook/categories/${selectedCourseId}`, {
        method: 'PUT',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`
        },
        body: JSON.stringify({ categories: draftCategories })
      });
      const data = await res.json();
      if (res.ok) {
        showToast('success', 'Grading weights updated and final grades recalculated.');
        setWeightsModalOpen(false);
        loadGradebook(selectedCourseId);
      } else {
        showToast('error', data.error || 'Could not update grading weights.');
      }
    } catch (err) {
      console.error(err);
    } finally {
      setSavingWeights(false);
    }
  };

  // Add Activity / Examination Grade Item
  const handleAddGradeItem = async (e) => {
    e.preventDefault();
    if (!newItemTitle.trim() || !newItemCategoryId) return;
    setSavingItem(true);
    try {
      const token = localStorage.getItem('learnspace_token');
      const res = await fetch(`/api/gradebook/items/${selectedCourseId}`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`
        },
        body: JSON.stringify({
          category_id: Number(newItemCategoryId),
          title: newItemTitle.trim(),
          max_score: parseFloat(newItemMaxScore) || 100
        })
      });
      if (res.ok) {
        showToast('success', `Added "${newItemTitle.trim()}" to gradebook.`);
        setAddItemModalOpen(false);
        setNewItemTitle('');
        setNewItemMaxScore(100);
        loadGradebook(selectedCourseId);
      }
    } catch (err) {
      console.error(err);
    } finally {
      setSavingItem(false);
    }
  };

  const handleDeleteGradeItem = async (itemId, itemTitle) => {
    if (!confirm(`Delete gradebook column "${itemTitle}"?`)) return;
    try {
      const token = localStorage.getItem('learnspace_token');
      const res = await fetch(`/api/gradebook/items/${itemId}`, {
        method: 'DELETE',
        headers: { Authorization: `Bearer ${token}` }
      });
      if (res.ok) {
        showToast('success', 'Gradebook item removed.');
        loadGradebook(selectedCourseId);
      }
    } catch (err) {
      console.error(err);
    }
  };

  // Open Edit Score Modal
  const openEditScore = (student, col) => {
    const entry = student.itemGrades?.[col.key];
    setEditGradeModal({ student, col, entry });
    setEditScore(entry?.score !== null && entry?.score !== undefined ? String(entry.score) : '');
    setEditRemarks(entry?.remarks || '');
  };

  const handleSaveScore = async (e) => {
    e.preventDefault();
    if (!editGradeModal) return;
    const numScore = parseFloat(editScore);
    if (Number.isNaN(numScore) || numScore < 0 || numScore > editGradeModal.col.max_score) {
      showToast('error', `Score must be between 0 and ${editGradeModal.col.max_score}.`);
      return;
    }

    setSavingScore(true);
    try {
      const token = localStorage.getItem('learnspace_token');
      const res = await fetch(`/api/gradebook/scores/${selectedCourseId}`, {
        method: 'PUT',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`
        },
        body: JSON.stringify({
          student_id: editGradeModal.student.id,
          source_type: editGradeModal.col.source_type,
          source_id: editGradeModal.col.source_id,
          score: numScore,
          max_score: editGradeModal.col.max_score,
          remarks: editRemarks.trim()
        })
      });
      const data = await res.json();
      if (res.ok) {
        showToast('success', `Saved grade for ${editGradeModal.student.name} and logged change.`);
        setEditGradeModal(null);
        loadGradebook(selectedCourseId);
      } else {
        showToast('error', data.error || 'Could not save grade.');
      }
    } catch (err) {
      console.error(err);
    } finally {
      setSavingScore(false);
    }
  };

  const handleExportCSV = () => {
    if (!gradebook || students.length === 0) return;
    let csv = 'Student Name,Email,Section,Weighted Final (%),Letter Grade';
    allColumns.forEach((col) => { csv += `,"${col.tag}: ${col.title} (/${col.max_score})"`; });
    csv += '\n';

    students.forEach((s) => {
      csv += `"${s.name}","${s.email}","${s.section_name || 'Section A'}",${s.weightedFinalPct ?? 0},"${s.letterGrade}"`;
      allColumns.forEach((col) => {
        const entry = s.itemGrades?.[col.key];
        csv += `,${entry?.score !== null && entry?.score !== undefined ? entry.score : ''}`;
      });
      csv += '\n';
    });

    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `gradebook_${gradebook.course?.course_code || 'course'}.csv`;
    link.click();
    URL.revokeObjectURL(url);
  };

  const classAverage = useMemo(() => {
    const active = students.filter((s) => s.activeWeightTotal > 0);
    if (active.length === 0) return 0;
    return Math.round((active.reduce((acc, s) => acc + s.weightedFinalPct, 0) / active.length) * 10) / 10;
  }, [students]);

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="bg-white rounded-2xl p-6 border border-slate-200/80 shadow-xs flex flex-col lg:flex-row lg:items-center justify-between gap-4">
        <div>
          <h1 className="font-heading font-bold text-xl text-slate-900">Grade Management & Weighted Gradebook</h1>
          <p className="text-xs text-slate-500 mt-1">
            Configure custom grading weights, enter or modify scores across assignments, quizzes, activities, and exams, and review full grade change history.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 self-start lg:self-auto">
          <button
            type="button"
            onClick={openWeightsModal}
            className="bg-teal-600 hover:bg-teal-700 text-white text-xs font-semibold px-3.5 py-2 rounded-xl flex items-center gap-1.5 cursor-pointer"
          >
            <Sliders className="w-3.5 h-3.5" />
            <span>Grading Weights</span>
          </button>
          <button
            type="button"
            onClick={() => setAddItemModalOpen(true)}
            className="bg-blue-600 hover:bg-blue-700 text-white text-xs font-semibold px-3.5 py-2 rounded-xl flex items-center gap-1.5 cursor-pointer"
          >
            <Plus className="w-3.5 h-3.5" />
            <span>Add Activity / Exam</span>
          </button>
          <button
            type="button"
            onClick={handleExportCSV}
            disabled={students.length === 0}
            className="bg-slate-100 hover:bg-slate-200 disabled:opacity-50 text-slate-700 text-xs font-semibold px-3.5 py-2 rounded-xl flex items-center gap-1.5 cursor-pointer"
          >
            <Download className="w-3.5 h-3.5" />
            <span>Export CSV</span>
          </button>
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

      {/* Active Grading Weights Strip */}
      {categories.length > 0 && (
        <div className="bg-white rounded-2xl p-4 border border-slate-200/80 shadow-xs flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-2 text-xs">
            <span className="font-bold text-slate-700">Active Grading System:</span>
            {categories.map((cat) => (
              <span key={cat.id} className="px-2.5 py-1 rounded-lg bg-slate-50 border border-slate-200 text-slate-800 font-semibold tabular-nums">
                {cat.name}: <strong className="text-teal-700">{cat.weight}%</strong>
              </span>
            ))}
            <span className="px-2.5 py-1 rounded-lg bg-emerald-50 border border-emerald-200 text-emerald-800 font-bold tabular-nums">
              Total: {gradebook?.totalWeight || 100}%
            </span>
          </div>
          <div className="flex items-center gap-3 text-xs text-slate-600 tabular-nums">
            <span className="flex items-center gap-1"><TrendingUp className="w-3.5 h-3.5 text-blue-600" /> Class Avg: <strong>{classAverage}%</strong></span>
            <span>Students: <strong>{students.length}</strong></span>
          </div>
        </div>
      )}

      {/* Course Selector, Search, & Matrix/History Tabs */}
      <div className="bg-white rounded-2xl p-4 border border-slate-200/80 shadow-xs flex flex-col lg:flex-row lg:items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-3">
          <div className="flex items-center gap-2">
            <BookOpen className="w-4 h-4 text-blue-600" />
            <select
              value={selectedCourseId}
              onChange={(e) => setSelectedCourseId(e.target.value)}
              className="text-xs bg-slate-50 border border-slate-200 rounded-xl px-3 py-2 font-semibold text-slate-800 cursor-pointer"
            >
              {courses.map((c) => (
                <option key={c.id} value={c.id}>{c.course_code} — {c.title}</option>
              ))}
            </select>
          </div>

          <div className="relative w-56">
            <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              placeholder="Search student…"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              className="w-full pl-8 pr-3 py-2 text-xs bg-slate-50 border border-slate-200 rounded-xl"
            />
          </div>
        </div>

        <div className="flex items-center p-1 bg-slate-100 rounded-xl text-xs font-semibold self-start lg:self-auto">
          <button
            type="button"
            onClick={() => setActiveTab('matrix')}
            className={`px-3 py-1.5 rounded-lg cursor-pointer ${activeTab === 'matrix' ? 'bg-white text-blue-700 font-bold shadow-xs' : 'text-slate-600'}`}
          >
            Editable Grade Matrix
          </button>
          <button
            type="button"
            onClick={() => setActiveTab('history')}
            className={`px-3 py-1.5 rounded-lg flex items-center gap-1 cursor-pointer ${activeTab === 'history' ? 'bg-white text-blue-700 font-bold shadow-xs' : 'text-slate-600'}`}
          >
            <History className="w-3.5 h-3.5" />
            <span>Audit History ({changeLogs.length})</span>
          </button>
        </div>
      </div>

      {/* Main Content */}
      {loading ? (
        <div className="bg-white rounded-2xl p-12 text-center text-xs text-slate-400 border border-slate-200/80">
          <div className="w-6 h-6 border-2 border-blue-600 border-t-transparent rounded-full animate-spin mx-auto mb-2" />
          Calculating weighted gradebook…
        </div>
      ) : activeTab === 'matrix' ? (
        <div className="bg-white rounded-2xl border border-slate-200/80 shadow-xs overflow-hidden">
          {filteredStudents.length === 0 ? (
            <div className="p-12 text-center text-xs text-slate-500">
              No enrolled students found in this course yet.
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse text-xs">
                <thead>
                  <tr className="bg-slate-50 border-b border-slate-200 text-[11px] font-bold text-slate-600">
                    <th className="py-3.5 px-4 sticky left-0 bg-slate-50 z-10 min-w-[200px]">Student</th>
                    <th className="py-3.5 px-3 text-center min-w-[115px]">Weighted Final</th>
                    {allColumns.map((col) => (
                      <th key={col.key} className="py-3 px-3 text-center min-w-[135px]">
                        <div className="flex items-center justify-center gap-1">
                          <span className="truncate max-w-[110px]" title={col.title}>{col.title}</span>
                          {col.removable && (
                            <button
                              type="button"
                              onClick={() => handleDeleteGradeItem(col.source_id, col.title)}
                              className="text-slate-400 hover:text-rose-600 cursor-pointer"
                              title="Delete column"
                              aria-label={`Delete ${col.title}`}
                            >
                              <Trash2 className="w-3 h-3" />
                            </button>
                          )}
                        </div>
                        <span className="text-[10px] font-normal text-slate-500 block">
                          {col.tag} • /{col.max_score}
                        </span>
                      </th>
                    ))}
                    <th className="py-3.5 px-4 text-right">Details</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 tabular-nums">
                  {filteredStudents.map((s) => (
                    <tr key={s.id} className="hover:bg-blue-50/20">
                      <td className="py-3 px-4 sticky left-0 bg-white z-10">
                        <p className="font-bold text-slate-900">{s.name}</p>
                        <p className="text-[10px] text-slate-500 font-mono">{s.email}</p>
                      </td>
                      <td className="py-3 px-3 text-center">
                        <div className="inline-flex items-center gap-1.5">
                          <span className={`px-2 py-0.5 rounded border font-mono font-bold text-[10px] ${letterColor(s.letterGrade)}`}>
                            {s.letterGrade}
                          </span>
                          <span className="font-mono font-bold text-slate-900">
                            {s.weightedFinalPct}%
                          </span>
                        </div>
                      </td>
                      {allColumns.map((col) => {
                        const entry = s.itemGrades?.[col.key];
                        const hasScore = entry?.score !== null && entry?.score !== undefined;
                        return (
                          <td key={col.key} className="py-2.5 px-3 text-center">
                            <button
                              type="button"
                              onClick={() => openEditScore(s, col)}
                              className={`px-2.5 py-1.5 rounded-lg border font-mono text-xs transition-colors cursor-pointer inline-flex items-center gap-1 ${
                                hasScore
                                  ? 'bg-blue-50/70 border-blue-200 text-blue-800 hover:bg-blue-100 font-bold'
                                  : 'bg-slate-50 border-dashed border-slate-300 text-slate-400 hover:border-blue-400 hover:text-blue-600'
                              }`}
                              title="Click to enter or edit score & remarks"
                            >
                              <span>{hasScore ? `${entry.score}` : '+ Add'}</span>
                              <Edit3 className="w-3 h-3 opacity-60" />
                            </button>
                          </td>
                        );
                      })}
                      <td className="py-3 px-4 text-right">
                        <button
                          type="button"
                          onClick={() => setInspectStudentId(s.id)}
                          className="text-blue-600 hover:underline font-semibold cursor-pointer"
                        >
                          Breakdown
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      ) : (
        /* Immutable Grade Change Audit History */
        <div className="bg-white rounded-2xl border border-slate-200/80 shadow-xs overflow-hidden">
          {changeLogs.length === 0 ? (
            <div className="p-12 text-center text-xs text-slate-500">
              No grade modifications recorded for this course yet. Every score entry or edit is tracked here automatically.
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse text-xs">
                <thead>
                  <tr className="bg-slate-50 border-b border-slate-200 text-[11px] font-bold text-slate-600">
                    <th className="py-3 px-4">Timestamp</th>
                    <th className="py-3 px-4">Student</th>
                    <th className="py-3 px-4">Assessment Item</th>
                    <th className="py-3 px-4">Score Change</th>
                    <th className="py-3 px-4">Remarks</th>
                    <th className="py-3 px-4">Modified By</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 tabular-nums">
                  {changeLogs.map((log) => (
                    <tr key={log.id} className="hover:bg-slate-50/70">
                      <td className="py-3 px-4 font-mono text-[11px] text-slate-500 whitespace-nowrap">
                        {formatPhDate(log.created_at, true)}
                      </td>
                      <td className="py-3 px-4 font-semibold text-slate-900">{log.student_name}</td>
                      <td className="py-3 px-4">
                        <span className="font-medium text-slate-800">{log.item_title}</span>
                        <span className="ml-1.5 text-[10px] uppercase text-slate-400">({log.source_type.replace('_', ' ')})</span>
                      </td>
                      <td className="py-3 px-4 font-mono font-bold">
                        <span className="text-slate-400">{log.previous_score ?? '—'}</span>
                        <span className="mx-1.5 text-slate-400">→</span>
                        <span className="text-blue-700">{log.new_score} / {log.max_score}</span>
                      </td>
                      <td className="py-3 px-4 text-slate-600 max-w-xs truncate">{log.new_remarks || '—'}</td>
                      <td className="py-3 px-4 font-semibold text-teal-800">{log.modified_by_name}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}

      {/* Modal 1: Configure Grading Categories & Weights */}
      {weightsModalOpen && (
        <div className="fixed inset-0 bg-slate-900/60 backdrop-blur-xs flex items-center justify-center p-4 z-50" role="dialog" aria-modal="true">
          <div className="bg-white rounded-2xl w-full max-w-lg shadow-2xl border border-slate-200 overflow-hidden">
            <div className="px-6 py-4 border-b border-slate-200 flex items-center justify-between">
              <div>
                <h3 className="font-heading font-bold text-base text-slate-900">Configure Grading System Weights</h3>
                <p className="text-[11px] text-slate-500">Define grading categories totaling 100%. Weighted grades recalculate immediately.</p>
              </div>
              <button type="button" onClick={() => setWeightsModalOpen(false)} className="p-1 text-slate-400 hover:text-slate-700 cursor-pointer" aria-label="Close">
                <X className="w-5 h-5" />
              </button>
            </div>

            <form onSubmit={handleSaveWeights} className="p-6 space-y-4 text-xs">
              <div className="space-y-2.5">
                {draftCategories.map((cat, idx) => (
                  <div key={cat.id || idx} className="grid grid-cols-12 gap-2 items-center">
                    <input
                      type="text"
                      required
                      value={cat.name}
                      onChange={(e) => setDraftCategories((prev) => prev.map((c, i) => (i === idx ? { ...c, name: e.target.value } : c)))}
                      placeholder="Category name"
                      className="col-span-5 px-3 py-2 bg-slate-50 border border-slate-200 rounded-xl font-semibold"
                    />
                    <select
                      value={cat.category_type}
                      onChange={(e) => setDraftCategories((prev) => prev.map((c, i) => (i === idx ? { ...c, category_type: e.target.value } : c)))}
                      className="col-span-4 px-2.5 py-2 bg-slate-50 border border-slate-200 rounded-xl font-semibold"
                    >
                      <option value="assignment">Assignments</option>
                      <option value="quiz">Quizzes</option>
                      <option value="activity">Activities</option>
                      <option value="examination">Examinations</option>
                      <option value="custom">Custom</option>
                    </select>
                    <div className="col-span-2 relative">
                      <input
                        type="number"
                        min={0}
                        max={100}
                        step="0.5"
                        required
                        value={cat.weight}
                        onChange={(e) => setDraftCategories((prev) => prev.map((c, i) => (i === idx ? { ...c, weight: parseFloat(e.target.value) || 0 } : c)))}
                        className="w-full px-2 py-2 bg-slate-50 border border-slate-200 rounded-xl font-mono font-bold text-right pr-5"
                      />
                      <span className="absolute right-2 top-1/2 -translate-y-1/2 text-slate-400">%</span>
                    </div>
                    <button
                      type="button"
                      disabled={draftCategories.length <= 1}
                      onClick={() => setDraftCategories((prev) => prev.filter((_, i) => i !== idx))}
                      className="col-span-1 p-1.5 text-slate-400 hover:text-rose-600 disabled:opacity-30 cursor-pointer"
                      aria-label="Remove category"
                    >
                      <Trash2 className="w-4 h-4" />
                    </button>
                  </div>
                ))}
              </div>

              <div className="flex items-center justify-between">
                <button
                  type="button"
                  onClick={() => setDraftCategories((prev) => [...prev, { name: 'Participation', category_type: 'custom', weight: 0 }])}
                  className="text-blue-600 hover:underline font-semibold flex items-center gap-1 cursor-pointer"
                >
                  <Plus className="w-3.5 h-3.5" />
                  <span>Add category</span>
                </button>
                <span className={`font-mono font-bold px-2.5 py-1 rounded-lg border ${
                  Math.abs(draftWeightSum - 100) < 0.01
                    ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                    : 'bg-rose-50 text-rose-700 border-rose-200'
                }`}>
                  Total: {draftWeightSum}% / 100%
                </span>
              </div>

              <div className="flex justify-end gap-2 pt-3 border-t border-slate-100">
                <button type="button" onClick={() => setWeightsModalOpen(false)} className="px-4 py-2 text-slate-600 font-semibold hover:bg-slate-100 rounded-xl cursor-pointer">Cancel</button>
                <button
                  type="submit"
                  disabled={savingWeights || Math.abs(draftWeightSum - 100) > 0.01}
                  className="bg-teal-600 hover:bg-teal-700 disabled:opacity-50 text-white font-semibold px-5 py-2 rounded-xl cursor-pointer"
                >
                  {savingWeights ? 'Saving…' : 'Save grading weights'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Modal 2: Add Activity / Examination Grade Item */}
      {addItemModalOpen && (
        <div className="fixed inset-0 bg-slate-900/60 backdrop-blur-xs flex items-center justify-center p-4 z-50" role="dialog" aria-modal="true">
          <div className="bg-white rounded-2xl w-full max-w-md shadow-2xl border border-slate-200 overflow-hidden">
            <div className="px-6 py-4 border-b border-slate-200 flex items-center justify-between">
              <h3 className="font-heading font-bold text-base text-slate-900">Add Gradebook Activity or Exam</h3>
              <button type="button" onClick={() => setAddItemModalOpen(false)} className="p-1 text-slate-400 hover:text-slate-700 cursor-pointer" aria-label="Close">
                <X className="w-5 h-5" />
              </button>
            </div>
            <form onSubmit={handleAddGradeItem} className="p-6 space-y-4 text-xs">
              <div>
                <label className="block font-semibold text-slate-700 mb-1">Grading Category *</label>
                <select value={newItemCategoryId} onChange={(e) => setNewItemCategoryId(e.target.value)} className="w-full px-3 py-2 bg-slate-50 border border-slate-200 rounded-xl font-semibold">
                  {categories.map((c) => (
                    <option key={c.id} value={c.id}>{c.name} ({c.weight}%)</option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block font-semibold text-slate-700 mb-1">Item Title *</label>
                <input
                  type="text"
                  required
                  value={newItemTitle}
                  onChange={(e) => setNewItemTitle(e.target.value)}
                  placeholder="e.g. Final Practical Examination"
                  className="w-full px-3 py-2 bg-slate-50 border border-slate-200 rounded-xl"
                />
              </div>
              <div>
                <label className="block font-semibold text-slate-700 mb-1">Maximum Score</label>
                <input type="number" min={1} max={1000} value={newItemMaxScore} onChange={(e) => setNewItemMaxScore(e.target.value)} className="w-full px-3 py-2 bg-slate-50 border border-slate-200 rounded-xl font-mono font-bold" />
              </div>
              <div className="flex justify-end gap-2 pt-3 border-t border-slate-100">
                <button type="button" onClick={() => setAddItemModalOpen(false)} className="px-4 py-2 text-slate-600 font-semibold hover:bg-slate-100 rounded-xl cursor-pointer">Cancel</button>
                <button type="submit" disabled={savingItem} className="bg-blue-600 hover:bg-blue-700 text-white font-semibold px-5 py-2 rounded-xl cursor-pointer">
                  {savingItem ? 'Adding…' : 'Add grade item'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Modal 3: Enter / Edit Single Student Grade + Remarks */}
      {editGradeModal && (
        <div className="fixed inset-0 bg-slate-900/60 backdrop-blur-xs flex items-center justify-center p-4 z-50" role="dialog" aria-modal="true">
          <div className="bg-white rounded-2xl w-full max-w-md shadow-2xl border border-slate-200 overflow-hidden">
            <div className="px-6 py-4 border-b border-slate-200 flex items-center justify-between">
              <div>
                <h3 className="font-heading font-bold text-base text-slate-900">Edit Student Grade</h3>
                <p className="text-[11px] text-slate-500">{editGradeModal.student.name} — {editGradeModal.col.title}</p>
              </div>
              <button type="button" onClick={() => setEditGradeModal(null)} className="p-1 text-slate-400 hover:text-slate-700 cursor-pointer" aria-label="Close">
                <X className="w-5 h-5" />
              </button>
            </div>
            <form onSubmit={handleSaveScore} className="p-6 space-y-4 text-xs">
              <div>
                <label className="block font-semibold text-slate-700 mb-1">
                  Score (0 to {editGradeModal.col.max_score}) *
                </label>
                <input
                  type="number"
                  step="0.01"
                  min={0}
                  max={editGradeModal.col.max_score}
                  required
                  value={editScore}
                  onChange={(e) => setEditScore(e.target.value)}
                  className="w-full px-3.5 py-2.5 bg-slate-50 border border-slate-200 rounded-xl font-mono font-bold text-base"
                />
              </div>
              <div>
                <label className="block font-semibold text-slate-700 mb-1">Remarks / Feedback</label>
                <textarea
                  rows={3}
                  value={editRemarks}
                  onChange={(e) => setEditRemarks(e.target.value)}
                  placeholder="Enter constructive feedback or reason for grade adjustment…"
                  className="w-full px-3 py-2 bg-slate-50 border border-slate-200 rounded-xl"
                />
              </div>
              <p className="text-[11px] text-slate-500">
                Changes are logged automatically in the course grade audit trail with your identity and timestamp.
              </p>
              <div className="flex justify-end gap-2 pt-3 border-t border-slate-100">
                <button type="button" onClick={() => setEditGradeModal(null)} className="px-4 py-2 text-slate-600 font-semibold hover:bg-slate-100 rounded-xl cursor-pointer">Cancel</button>
                <button type="submit" disabled={savingScore} className="bg-blue-600 hover:bg-blue-700 text-white font-semibold px-5 py-2 rounded-xl cursor-pointer">
                  {savingScore ? 'Saving…' : 'Save grade'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Modal 4: Individual Student Performance Breakdown */}
      {inspectStudent && (
        <div className="fixed inset-0 bg-slate-900/60 backdrop-blur-xs flex items-center justify-center p-4 z-50" role="dialog" aria-modal="true">
          <div className="bg-white rounded-2xl w-full max-w-2xl shadow-2xl border border-slate-200 flex flex-col max-h-[88vh] overflow-hidden">
            <div className="px-6 py-4 border-b border-slate-200 flex items-center justify-between">
              <div>
                <h3 className="font-heading font-bold text-base text-slate-900">
                  {inspectStudent.name} — Weighted Grade Breakdown
                </h3>
                <p className="text-[11px] text-slate-500 font-mono">{inspectStudent.email}</p>
              </div>
              <button type="button" onClick={() => setInspectStudentId(null)} className="p-1.5 text-slate-400 hover:text-slate-700 cursor-pointer" aria-label="Close">
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="p-6 overflow-y-auto space-y-5 text-xs tabular-nums">
              {/* Summary Banner */}
              <div className="p-4 rounded-xl bg-slate-50 border border-slate-200 flex items-center justify-between">
                <div>
                  <span className="text-[11px] font-semibold text-slate-500 block">Weighted Final Grade</span>
                  <span className="font-heading font-bold text-2xl text-slate-900">{inspectStudent.weightedFinalPct}%</span>
                  <span className="text-[11px] text-slate-500 block">
                    Total raw points: {inspectStudent.totalEarned} / {inspectStudent.totalPossible}
                  </span>
                </div>
                <span className={`px-3.5 py-1.5 rounded-xl border font-mono font-bold text-base ${letterColor(inspectStudent.letterGrade)}`}>
                  Grade {inspectStudent.letterGrade}
                </span>
              </div>

              {/* Category Breakdown */}
              <div className="space-y-2">
                <h4 className="font-heading font-bold text-xs text-slate-800">Weighted Category Summary</h4>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                  {(inspectStudent.categoryBreakdown || []).map((cb) => (
                    <div key={cb.category_id} className="p-3 rounded-xl border border-slate-200 bg-white flex items-center justify-between">
                      <div>
                        <span className="font-bold text-slate-900 block">{cb.name}</span>
                        <span className="text-[11px] text-slate-500">Weight: {cb.weight}% • {cb.gradedCount}/{cb.totalItems} graded</span>
                      </div>
                      <div className="text-right font-mono">
                        <span className="font-bold text-blue-700 block">{cb.percentage !== null ? `${cb.percentage}%` : '—'}</span>
                        <span className="text-[10px] text-slate-400">{cb.earned}/{cb.possible}</span>
                      </div>
                    </div>
                  ))}
                </div>
              </div>

              {/* All Items */}
              <div className="space-y-2">
                <h4 className="font-heading font-bold text-xs text-slate-800">Individual Scores & Remarks</h4>
                {allColumns.map((col) => {
                  const entry = inspectStudent.itemGrades?.[col.key];
                  return (
                    <div key={col.key} className="p-3 rounded-xl border border-slate-200 flex items-center justify-between gap-3">
                      <div className="min-w-0">
                        <span className="font-semibold text-slate-900 block truncate">{col.title}</span>
                        <span className="text-[10px] text-slate-400 uppercase">{col.tag}</span>
                        {entry?.remarks && <p className="text-[11px] text-slate-600 italic mt-0.5">"{entry.remarks}"</p>}
                      </div>
                      <div className="flex items-center gap-2 shrink-0">
                        <span className="font-mono font-bold text-slate-800">
                          {entry?.score !== null && entry?.score !== undefined ? `${entry.score} / ${col.max_score}` : 'Not graded'}
                        </span>
                        <button
                          type="button"
                          onClick={() => openEditScore(inspectStudent, col)}
                          className="px-2.5 py-1 rounded-lg bg-blue-50 hover:bg-blue-100 text-blue-700 font-semibold cursor-pointer"
                        >
                          Edit
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
