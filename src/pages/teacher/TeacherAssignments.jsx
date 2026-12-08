import React, { useState, useEffect, useMemo, useCallback } from 'react';
import {
  FileText, Plus, Trash2, Calendar, Award, CheckCircle, Clock,
  ExternalLink, X, Edit3, Upload, Link as LinkIcon, Paperclip,
  AlertCircle, ClipboardList
} from 'lucide-react';
import { formatPhDate } from '../../utils/dateUtils';
import { withAuthToken } from '../../components/common/PdfPreviewModal';

const SCORE_PRESETS = [25, 50, 100, 150];

function toDatetimeLocalValue(isoVal) {
  if (!isoVal) return '';
  const d = new Date(isoVal);
  if (Number.isNaN(d.getTime())) return '';
  const pad = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

export default function TeacherAssignments({ setActivePage, setSelectedAssignmentId }) {
  const [assignments, setAssignments] = useState([]);
  const [courses, setCourses] = useState([]);
  const [selectedCourse, setSelectedCourse] = useState('');
  const [loading, setLoading] = useState(true);

  // Create / Edit Modal
  const [modalOpen, setModalOpen] = useState(false);
  const [editingAssignment, setEditingAssignment] = useState(null);
  const [modalTab, setModalTab] = useState('builder'); // 'builder' | 'preview'

  // Form Fields
  const [targetCourseId, setTargetCourseId] = useState('');
  const [title, setTitle] = useState('');
  const [instructions, setInstructions] = useState('');
  const [referenceUrl, setReferenceUrl] = useState('');
  const [dueDateTime, setDueDateTime] = useState('');
  const [maxScore, setMaxScore] = useState(100);
  const [submissionRequirements, setSubmissionRequirements] = useState('');
  const [allowLate, setAllowLate] = useState(true);
  const [attachmentFile, setAttachmentFile] = useState(null);
  const [removeExistingAttachment, setRemoveExistingAttachment] = useState(false);

  const [submitting, setSubmitting] = useState(false);
  const [toast, setToast] = useState(null);

  const showToast = (type, text) => {
    setToast({ type, text });
    setTimeout(() => setToast(null), 4000);
  };

  const loadData = useCallback(async () => {
    try {
      const token = localStorage.getItem('learnspace_token');
      const [assignRes, coursesRes] = await Promise.all([
        fetch('/api/assignments', { headers: { Authorization: `Bearer ${token}` } }),
        fetch('/api/courses', { headers: { Authorization: `Bearer ${token}` } })
      ]);
      if (assignRes.ok) setAssignments(await assignRes.json());
      if (coursesRes.ok) {
        const cData = await coursesRes.json();
        setCourses(cData);
        if (cData.length > 0) setTargetCourseId((prev) => prev || String(cData[0].id));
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

  const setDueOffsetDays = (days) => {
    const target = new Date();
    target.setDate(target.getDate() + days);
    target.setHours(23, 59, 0, 0);
    setDueDateTime(toDatetimeLocalValue(target));
  };

  const openCreateModal = () => {
    setEditingAssignment(null);
    setModalTab('builder');
    setTargetCourseId(selectedCourse || (courses[0] ? String(courses[0].id) : ''));
    setTitle('');
    setInstructions('');
    setReferenceUrl('');
    setDueOffsetDays(7);
    setMaxScore(100);
    setSubmissionRequirements('Submit a PDF report or project repository URL before the deadline.');
    setAllowLate(true);
    setAttachmentFile(null);
    setRemoveExistingAttachment(false);
    setModalOpen(true);
  };

  const openEditModal = (a) => {
    setEditingAssignment(a);
    setModalTab('builder');
    setTargetCourseId(String(a.course_id));
    setTitle(a.title || '');
    setInstructions(a.instructions || '');
    setReferenceUrl(a.reference_url || '');
    setDueDateTime(toDatetimeLocalValue(a.due_at));
    setMaxScore(a.max_score || 100);
    setSubmissionRequirements(a.submission_requirements || '');
    setAllowLate(Boolean(a.allow_late_submission));
    setAttachmentFile(null);
    setRemoveExistingAttachment(false);
    setModalOpen(true);
  };

  const handleSaveAssignment = async (e) => {
    if (e) e.preventDefault();
    if (!title.trim() || !targetCourseId) {
      showToast('error', 'Course and assignment title are required.');
      return;
    }

    setSubmitting(true);
    try {
      const token = localStorage.getItem('learnspace_token');
      const formData = new FormData();
      formData.append('course_id', targetCourseId);
      formData.append('title', title.trim());
      formData.append('instructions', instructions.trim());
      formData.append('reference_url', referenceUrl.trim());
      formData.append('max_score', String(parseInt(maxScore, 10) || 100));
      formData.append('due_at', dueDateTime || '');
      formData.append('submission_requirements', submissionRequirements.trim());
      formData.append('allow_late', String(allowLate));
      if (attachmentFile) {
        formData.append('attachment', attachmentFile);
      } else if (removeExistingAttachment) {
        formData.append('removeAttachment', 'true');
      }

      const url = editingAssignment ? `/api/assignments/${editingAssignment.id}` : '/api/assignments';
      const method = editingAssignment ? 'PATCH' : 'POST';

      const res = await fetch(url, {
        method,
        headers: { Authorization: `Bearer ${token}` },
        body: formData
      });
      const data = await res.json();

      if (res.ok) {
        showToast('success', editingAssignment ? 'Assignment updated.' : 'Assignment created and published.');
        setModalOpen(false);
        loadData();
      } else {
        showToast('error', data.error || 'Could not save assignment.');
      }
    } catch (err) {
      console.error(err);
      showToast('error', 'Network error while saving assignment.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleDelete = async (a) => {
    if (!confirm(`Delete assignment "${a.title}"?`)) return;
    try {
      const token = localStorage.getItem('learnspace_token');
      const res = await fetch(`/api/assignments/${a.id}`, {
        method: 'DELETE',
        headers: { Authorization: `Bearer ${token}` }
      });
      if (res.ok) {
        showToast('success', 'Assignment deleted.');
        loadData();
      }
    } catch (err) {
      console.error(err);
    }
  };

  const filtered = useMemo(
    () => assignments.filter((a) => !selectedCourse || String(a.course_id) === String(selectedCourse)),
    [assignments, selectedCourse]
  );

  const selectedCourseObj = useMemo(
    () => courses.find((c) => String(c.id) === String(targetCourseId)) || courses[0],
    [courses, targetCourseId]
  );

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="bg-white rounded-2xl p-6 border border-slate-200/80 shadow-xs flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h1 className="font-heading font-bold text-xl text-slate-900">Assignment Management</h1>
          <p className="text-xs text-slate-500 mt-1">
            Create deliverables with instructions, optional attachments, external reference URLs, exact due date & time, and submission requirements.
          </p>
        </div>

        <button
          type="button"
          onClick={openCreateModal}
          className="bg-blue-600 hover:bg-blue-700 text-white text-xs font-semibold px-4 py-2.5 rounded-xl transition-colors flex items-center gap-1.5 cursor-pointer self-start sm:self-auto"
        >
          <Plus className="w-4 h-4" />
          <span>New assignment</span>
        </button>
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

      {/* Course Filter */}
      <div className="bg-white rounded-2xl p-4 border border-slate-200/80 shadow-xs flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <span className="text-xs font-semibold text-slate-600 tabular-nums">
          Showing <strong className="text-blue-600">{filtered.length}</strong> assignment{filtered.length === 1 ? '' : 's'}
        </span>

        <div className="flex items-center gap-2">
          <span className="text-xs text-slate-500 font-medium">Course:</span>
          <select
            value={selectedCourse}
            onChange={(e) => setSelectedCourse(e.target.value)}
            className="text-xs bg-slate-50 border border-slate-200 rounded-xl px-3 py-1.5 text-slate-800 font-semibold cursor-pointer"
          >
            <option value="">All Courses</option>
            {courses.map((c) => (
              <option key={c.id} value={c.id}>{c.course_code} — {c.title}</option>
            ))}
          </select>
        </div>
      </div>

      {/* Assignments Grid */}
      {loading ? (
        <div className="bg-white rounded-2xl p-12 text-center text-xs text-slate-400 border border-slate-200/80">
          <div className="w-6 h-6 border-2 border-blue-600 border-t-transparent rounded-full animate-spin mx-auto mb-2" />
          Loading assignments…
        </div>
      ) : filtered.length === 0 ? (
        <div className="bg-white rounded-2xl p-12 text-center text-slate-500 border border-slate-200/80 space-y-2">
          <FileText className="w-8 h-8 text-slate-300 mx-auto" />
          <p className="text-sm font-semibold text-slate-800">No assignments yet</p>
          <p className="text-xs text-slate-500">Click "New assignment" to publish a project or homework deliverable.</p>
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
          {filtered.map((a) => (
            <div key={a.id} className="bg-white rounded-2xl border border-slate-200/80 shadow-xs p-5 flex flex-col justify-between gap-4 hover:border-slate-300 transition-colors">
              <div className="space-y-3">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[10px] font-mono font-bold text-blue-700 bg-blue-50 px-2.5 py-0.5 rounded-md border border-blue-100">
                    {a.course_code}
                  </span>
                  <span className="flex items-center gap-1 text-xs font-semibold text-slate-700 tabular-nums">
                    <Award className="w-3.5 h-3.5 text-amber-500" />
                    {a.max_score} pts
                  </span>
                </div>

                <div>
                  <h3 className="font-heading font-bold text-base text-slate-900">{a.title}</h3>
                  <p className="text-xs text-slate-500 mt-1 line-clamp-2 leading-relaxed">
                    {a.instructions || 'No instructions specified.'}
                  </p>
                </div>

                {/* Attachments & Reference Link Chips */}
                {(a.reference_url || a.attachment_url || a.submission_requirements) && (
                  <div className="space-y-1.5 pt-1">
                    {a.reference_url && (
                      <a
                        href={a.reference_url}
                        target="_blank"
                        rel="noreferrer"
                        className="inline-flex items-center gap-1.5 text-[11px] font-semibold text-teal-700 bg-teal-50 hover:bg-teal-100 border border-teal-200 px-2.5 py-1 rounded-lg mr-2 max-w-full truncate"
                      >
                        <LinkIcon className="w-3 h-3 shrink-0" />
                        <span className="truncate">Reference Link</span>
                        <ExternalLink className="w-3 h-3 shrink-0" />
                      </a>
                    )}
                    {a.attachment_url && (
                      <a
                        href={withAuthToken(`${a.attachment_url}?download=1`)}
                        download
                        className="inline-flex items-center gap-1.5 text-[11px] font-semibold text-blue-700 bg-blue-50 hover:bg-blue-100 border border-blue-200 px-2.5 py-1 rounded-lg max-w-full truncate"
                      >
                        <Paperclip className="w-3 h-3 shrink-0" />
                        <span className="truncate">{a.attachment_name || 'Attachment'}</span>
                      </a>
                    )}
                    {a.submission_requirements && (
                      <p className="text-[11px] text-slate-600 bg-slate-50 border border-slate-100 rounded-lg px-2.5 py-1.5 line-clamp-2">
                        <strong className="text-slate-700">Requirements:</strong> {a.submission_requirements}
                      </p>
                    )}
                  </div>
                )}

                <div className="flex flex-wrap items-center gap-4 text-xs text-slate-500 pt-2 border-t border-slate-100">
                  <span className="flex items-center gap-1">
                    <Calendar className="w-3.5 h-3.5 text-slate-400" />
                    Due: {a.due_at ? formatPhDate(a.due_at, true) : 'No due date'}
                  </span>
                  <span className="flex items-center gap-1 tabular-nums">
                    <Clock className="w-3.5 h-3.5 text-slate-400" />
                    Graded: {a.graded_count || 0}/{a.total_submissions || 0}
                  </span>
                </div>
              </div>

              <div className="pt-3 border-t border-slate-100 flex items-center justify-between gap-2">
                <button
                  type="button"
                  onClick={() => {
                    if (setSelectedAssignmentId) setSelectedAssignmentId(a.id);
                    setActivePage('teacher-submissions');
                  }}
                  className="bg-blue-50 hover:bg-blue-100 text-blue-700 text-xs font-semibold px-3 py-1.5 rounded-xl flex items-center gap-1.5 cursor-pointer"
                >
                  <span>Submissions ({a.total_submissions || 0})</span>
                  <ExternalLink className="w-3.5 h-3.5" />
                </button>

                <div className="flex items-center gap-1">
                  <button
                    type="button"
                    onClick={() => openEditModal(a)}
                    className="p-2 text-slate-500 hover:text-blue-600 hover:bg-blue-50 rounded-xl cursor-pointer"
                    title="Edit assignment"
                    aria-label={`Edit ${a.title}`}
                  >
                    <Edit3 className="w-4 h-4" />
                  </button>
                  <button
                    type="button"
                    onClick={() => handleDelete(a)}
                    className="p-2 text-slate-400 hover:text-rose-600 hover:bg-rose-50 rounded-xl cursor-pointer"
                    title="Delete assignment"
                    aria-label={`Delete ${a.title}`}
                  >
                    <Trash2 className="w-4 h-4" />
                  </button>
                </div>
              </div>
            </div>
          ))}
        </div>
      )}

      {/* Create / Edit Assignment Modal */}
      {modalOpen && (
        <div className="fixed inset-0 bg-slate-900/60 backdrop-blur-xs flex items-center justify-center p-3 sm:p-5 z-50" role="dialog" aria-modal="true">
          <div className="bg-white rounded-2xl w-full max-w-3xl shadow-2xl border border-slate-200 flex flex-col max-h-[92vh] overflow-hidden">
            {/* Header */}
            <div className="px-6 py-4 border-b border-slate-200 bg-slate-50 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div>
                <h3 className="font-heading font-bold text-base text-slate-900">
                  {editingAssignment ? 'Edit Assignment' : 'Create New Assignment'}
                </h3>
                <p className="text-[11px] text-slate-500">
                  Configure instructions, attachment, reference URL, deadline, and submission criteria.
                </p>
              </div>
              <div className="flex items-center gap-2 self-end sm:self-auto">
                <div className="flex items-center p-1 bg-slate-200/70 rounded-xl text-xs font-semibold">
                  <button
                    type="button"
                    onClick={() => setModalTab('builder')}
                    className={`px-3 py-1 rounded-lg cursor-pointer ${modalTab === 'builder' ? 'bg-white text-blue-700 font-bold shadow-xs' : 'text-slate-600'}`}
                  >
                    Details
                  </button>
                  <button
                    type="button"
                    onClick={() => setModalTab('preview')}
                    className={`px-3 py-1 rounded-lg cursor-pointer ${modalTab === 'preview' ? 'bg-white text-blue-700 font-bold shadow-xs' : 'text-slate-600'}`}
                  >
                    Student Preview
                  </button>
                </div>
                <button type="button" onClick={() => setModalOpen(false)} className="p-1.5 text-slate-400 hover:text-slate-700 rounded-lg cursor-pointer" aria-label="Close">
                  <X className="w-5 h-5" />
                </button>
              </div>
            </div>

            {/* Body */}
            <div className="flex-1 overflow-y-auto p-6 text-xs">
              {modalTab === 'builder' ? (
                <form id="assignment-studio-form" onSubmit={handleSaveAssignment} className="space-y-4">
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                    <div>
                      <label className="block font-semibold text-slate-700 mb-1">Course *</label>
                      <select
                        value={targetCourseId}
                        disabled={Boolean(editingAssignment)}
                        onChange={(e) => setTargetCourseId(e.target.value)}
                        className="w-full px-3 py-2 bg-slate-50 border border-slate-200 rounded-xl font-semibold disabled:opacity-60"
                      >
                        {courses.map((c) => (
                          <option key={c.id} value={c.id}>{c.course_code} — {c.title}</option>
                        ))}
                      </select>
                    </div>
                    <div className="sm:col-span-2">
                      <label className="block font-semibold text-slate-700 mb-1">Assignment Title *</label>
                      <input
                        type="text"
                        required
                        value={title}
                        onChange={(e) => setTitle(e.target.value)}
                        placeholder="e.g. Lab 3: REST API Validation & Database Indexing"
                        className="w-full px-3.5 py-2 bg-slate-50 border border-slate-200 rounded-xl font-semibold"
                      />
                    </div>
                  </div>

                  <div>
                    <label className="block font-semibold text-slate-700 mb-1">Instructions & Description *</label>
                    <textarea
                      rows={4}
                      required
                      value={instructions}
                      onChange={(e) => setInstructions(e.target.value)}
                      placeholder="Explain the assignment tasks, objectives, and grading expectations…"
                      className="w-full px-3.5 py-2.5 bg-slate-50 border border-slate-200 rounded-xl leading-relaxed"
                    />
                  </div>

                  {/* External URL & Optional Attachment */}
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                    <div>
                      <label className="block font-semibold text-slate-700 mb-1">
                        External URL / Reference Link (Optional)
                      </label>
                      <div className="relative">
                        <LinkIcon className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                        <input
                          type="url"
                          value={referenceUrl}
                          onChange={(e) => setReferenceUrl(e.target.value)}
                          placeholder="https://docs.example.com/guide…"
                          spellCheck={false}
                          className="w-full pl-8 pr-3 py-2 bg-slate-50 border border-slate-200 rounded-xl font-mono text-[11px]"
                        />
                      </div>
                      <p className="text-[10px] text-slate-400 mt-1">Students can click this link directly from their assignment card.</p>
                    </div>

                    <div>
                      <label className="block font-semibold text-slate-700 mb-1">
                        Attachment Upload (Optional)
                      </label>
                      <label className="flex items-center justify-center gap-2 px-3 py-2 border border-dashed border-slate-300 hover:border-blue-400 bg-slate-50 hover:bg-blue-50/40 rounded-xl cursor-pointer transition-colors">
                        <Upload className="w-4 h-4 text-blue-600 shrink-0" />
                        <span className="truncate font-semibold text-slate-700">
                          {attachmentFile
                            ? attachmentFile.name
                            : (editingAssignment?.attachment_name && !removeExistingAttachment
                                ? `Replace: ${editingAssignment.attachment_name}`
                                : 'Upload rubric / starter PDF, DOCX, ZIP…')}
                        </span>
                        <input
                          type="file"
                          onChange={(e) => {
                            const f = e.target.files?.[0];
                            if (f) {
                              setAttachmentFile(f);
                              setRemoveExistingAttachment(false);
                            }
                          }}
                          className="hidden"
                        />
                      </label>
                      {(attachmentFile || (editingAssignment?.attachment_name && !removeExistingAttachment)) && (
                        <button
                          type="button"
                          onClick={() => {
                            setAttachmentFile(null);
                            if (editingAssignment?.attachment_name) setRemoveExistingAttachment(true);
                          }}
                          className="text-[11px] text-rose-600 hover:underline font-semibold mt-1 cursor-pointer"
                        >
                          Remove attachment
                        </button>
                      )}
                    </div>
                  </div>

                  {/* Due Date & Time + Max Score */}
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                    <div>
                      <div className="flex items-center justify-between mb-1">
                        <label className="font-semibold text-slate-700">Due Date & Time</label>
                        <div className="flex items-center gap-1">
                          {[3, 7, 14].map((d) => (
                            <button
                              key={d}
                              type="button"
                              onClick={() => setDueOffsetDays(d)}
                              className="px-1.5 py-0.5 rounded bg-slate-100 hover:bg-slate-200 text-[10px] font-semibold text-slate-600 cursor-pointer"
                            >
                              +{d}d
                            </button>
                          ))}
                        </div>
                      </div>
                      <input
                        type="datetime-local"
                        value={dueDateTime}
                        onChange={(e) => setDueDateTime(e.target.value)}
                        className="w-full px-3 py-2 bg-slate-50 border border-slate-200 rounded-xl font-semibold"
                      />
                    </div>

                    <div>
                      <label className="block font-semibold text-slate-700 mb-1">Maximum Score (Points) *</label>
                      <div className="flex items-center gap-1.5">
                        {SCORE_PRESETS.map((pts) => (
                          <button
                            key={pts}
                            type="button"
                            onClick={() => setMaxScore(pts)}
                            className={`px-2.5 py-2 rounded-lg font-mono text-[11px] font-bold cursor-pointer ${
                              Number(maxScore) === pts ? 'bg-blue-600 text-white' : 'bg-slate-100 text-slate-600'
                            }`}
                          >
                            {pts}
                          </button>
                        ))}
                        <input
                          type="number"
                          min={1}
                          max={1000}
                          value={maxScore}
                          onChange={(e) => setMaxScore(e.target.value)}
                          className="w-20 px-2 py-2 bg-slate-50 border border-slate-200 rounded-lg font-mono font-bold text-center"
                        />
                      </div>
                    </div>
                  </div>

                  {/* Submission Requirements */}
                  <div>
                    <label className="block font-semibold text-slate-700 mb-1">
                      Submission Requirements
                    </label>
                    <textarea
                      rows={2}
                      value={submissionRequirements}
                      onChange={(e) => setSubmissionRequirements(e.target.value)}
                      placeholder="e.g. Upload a single PDF (max 10 MB) or paste a public GitHub repository URL with README documentation…"
                      className="w-full px-3.5 py-2 bg-slate-50 border border-slate-200 rounded-xl"
                    />
                  </div>

                  <label className="flex items-center justify-between px-3.5 py-2.5 bg-slate-50 border border-slate-200 rounded-xl cursor-pointer">
                    <span className="font-semibold text-slate-700">Allow late submissions after due time</span>
                    <input
                      type="checkbox"
                      checked={allowLate}
                      onChange={(e) => setAllowLate(e.target.checked)}
                      className="w-4 h-4 accent-blue-600 cursor-pointer"
                    />
                  </label>
                </form>
              ) : (
                /* Student View Preview */
                <div className="bg-slate-50 border border-slate-200 rounded-2xl p-6 space-y-5">
                  <div className="flex items-start justify-between gap-3 border-b border-slate-200 pb-4">
                    <div>
                      <span className="text-[10px] font-mono font-bold text-blue-700 bg-blue-50 px-2 py-0.5 rounded">
                        {selectedCourseObj?.course_code || 'COURSE'}
                      </span>
                      <h4 className="font-heading font-bold text-lg text-slate-900 mt-1.5">
                        {title || 'Untitled Assignment'}
                      </h4>
                      <p className="text-xs text-slate-500 mt-1">
                        Due: <strong>{dueDateTime ? formatPhDate(dueDateTime, true) : 'No deadline'}</strong> • {allowLate ? 'Late submissions allowed' : 'Strict deadline'}
                      </p>
                    </div>
                    <span className="px-3 py-1 rounded-full bg-amber-50 border border-amber-200 text-amber-800 font-mono font-bold">
                      {maxScore} pts
                    </span>
                  </div>

                  <div className="bg-white rounded-xl p-4 border border-slate-200 whitespace-pre-wrap leading-relaxed text-slate-700">
                    {instructions || 'Instructions will appear here.'}
                  </div>

                  {(referenceUrl || attachmentFile || editingAssignment?.attachment_name) && (
                    <div className="flex flex-wrap items-center gap-2">
                      {referenceUrl && (
                        <span className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-teal-50 text-teal-800 border border-teal-200 font-semibold">
                          <LinkIcon className="w-3.5 h-3.5" />
                          <span>Reference URL: {referenceUrl}</span>
                        </span>
                      )}
                      {(attachmentFile || (editingAssignment?.attachment_name && !removeExistingAttachment)) && (
                        <span className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-blue-50 text-blue-800 border border-blue-200 font-semibold">
                          <Paperclip className="w-3.5 h-3.5" />
                          <span>{attachmentFile?.name || editingAssignment?.attachment_name}</span>
                        </span>
                      )}
                    </div>
                  )}

                  {submissionRequirements && (
                    <div className="p-3.5 bg-white border border-slate-200 rounded-xl flex items-start gap-2">
                      <ClipboardList className="w-4 h-4 text-blue-600 shrink-0 mt-0.5" />
                      <div>
                        <span className="font-bold text-slate-800 block">Submission Requirements</span>
                        <p className="text-slate-600 mt-0.5">{submissionRequirements}</p>
                      </div>
                    </div>
                  )}
                </div>
              )}
            </div>

            {/* Footer */}
            <div className="px-6 py-3.5 border-t border-slate-200 bg-white flex items-center justify-between gap-2">
              <button type="button" onClick={() => setModalOpen(false)} className="px-4 py-2 text-slate-600 font-semibold hover:bg-slate-100 rounded-xl text-xs cursor-pointer">
                Cancel
              </button>
              <button
                type="button"
                onClick={handleSaveAssignment}
                disabled={submitting || !title.trim()}
                className="bg-blue-600 hover:bg-blue-700 disabled:opacity-50 text-white font-semibold px-5 py-2 rounded-xl text-xs cursor-pointer"
              >
                {submitting ? 'Saving…' : (editingAssignment ? 'Save changes' : 'Create assignment')}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
