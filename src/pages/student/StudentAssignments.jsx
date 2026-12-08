import React, { useState, useEffect, useMemo } from 'react';
import {
  FileText, Calendar, CheckCircle, Clock, UploadCloud, X, Award,
  ExternalLink, Paperclip, Download, Eye, AlertTriangle, ClipboardList
} from 'lucide-react';
import { formatPhDateTime } from '../../utils/dateUtils';
import PdfPreviewModal, { withAuthToken } from '../../components/common/PdfPreviewModal';
import { useRealtime } from '../../context/RealtimeContext';

export default function StudentAssignments() {
  const { enqueueAchievements } = useRealtime();
  const [assignments, setAssignments] = useState([]);
  const [loading, setLoading] = useState(true);
  const [statusFilter, setStatusFilter] = useState('all'); // 'all' | 'pending' | 'submitted' | 'graded'
  const [submitModal, setSubmitModal] = useState(false);
  const [activeAssignment, setActiveAssignment] = useState(null);

  // Submission Form State
  const [submissionText, setSubmissionText] = useState('');
  const [selectedFile, setSelectedFile] = useState(null);
  const [submitting, setSubmitting] = useState(false);
  const [formError, setFormError] = useState('');
  const [bannerMessage, setBannerMessage] = useState(null);

  // Attachment Preview Modal
  const [previewAttachment, setPreviewAttachment] = useState(null);

  const loadAssignments = async () => {
    try {
      const token = localStorage.getItem('learnspace_token');
      const res = await fetch('/api/assignments', {
        headers: { Authorization: `Bearer ${token}` }
      });
      if (res.ok) {
        setAssignments(await res.json());
      }
    } catch (err) {
      console.error('Failed to load assignments:', err);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadAssignments();
  }, []);

  const filteredAssignments = useMemo(() => {
    return assignments.filter((a) => {
      const status = a.mySubmission?.status;
      if (statusFilter === 'pending') return !status;
      if (statusFilter === 'submitted') return status === 'submitted' || status === 'late';
      if (statusFilter === 'graded') return status === 'graded';
      return true;
    });
  }, [assignments, statusFilter]);

  const handleOpenSubmit = (assignment) => {
    setActiveAssignment(assignment);
    setSubmissionText(assignment.mySubmission?.submission_text || '');
    setSelectedFile(null);
    setFormError('');
    setSubmitModal(true);
  };

  const handleSubmitWork = async (e) => {
    e.preventDefault();
    if (!activeAssignment) return;
    if (!submissionText.trim() && !selectedFile) {
      setFormError('Please provide a write-up / link or attach a deliverable file.');
      return;
    }

    setSubmitting(true);
    setFormError('');
    try {
      const token = localStorage.getItem('learnspace_token');
      const formData = new FormData();
      formData.append('submission_text', submissionText.trim());
      if (selectedFile) {
        formData.append('file', selectedFile);
        formData.append('file_name', selectedFile.name);
      } else if (activeAssignment.mySubmission?.file_name) {
        formData.append('file_name', activeAssignment.mySubmission.file_name);
      }

      const res = await fetch(`/api/assignments/${activeAssignment.id}/submit`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${token}` },
        body: formData
      });
      const data = await res.json();

      if (!res.ok) {
        setFormError(data.error || 'Could not submit assignment.');
        return;
      }

      setBannerMessage('Work submitted successfully. Your instructor will review and grade it.');
      setTimeout(() => setBannerMessage(null), 4000);
      setSubmitModal(false);
      if (Array.isArray(data.newlyUnlocked) && data.newlyUnlocked.length > 0) {
        enqueueAchievements(data.newlyUnlocked);
      }
      await loadAssignments();
    } catch (err) {
      console.error(err);
      setFormError('Network error while uploading submission.');
    } finally {
      setSubmitting(false);
    }
  };

  const inferPreviewType = (name = '') => {
    const ext = name.split('.').pop()?.toLowerCase() || '';
    if (ext === 'pdf') return 'pdf';
    if (ext === 'pptx' || ext === 'ppt') return 'pptx';
    return 'doc';
  };

  return (
    <div className="space-y-6">
      {/* Page Header */}
      <div className="bg-white rounded-2xl p-6 border border-slate-200/80 shadow-xs flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <span className="text-[10px] uppercase font-bold tracking-wider text-blue-700 bg-blue-50 px-2.5 py-1 rounded-md">
            Course Deliverables
          </span>
          <h1 className="font-heading font-bold text-xl text-slate-900 mt-2">
            Assignments &amp; Projects
          </h1>
          <p className="text-xs text-slate-500 mt-0.5">
            Review instructions, open reference links, download assignment briefs, and upload your submissions.
          </p>
        </div>

        {/* Status Filter Pills */}
        <div className="flex flex-wrap items-center gap-1.5 bg-slate-100 p-1 rounded-xl border border-slate-200 self-start sm:self-auto">
          {[
            { id: 'all', label: `All (${assignments.length})` },
            { id: 'pending', label: 'To Do' },
            { id: 'submitted', label: 'Submitted' },
            { id: 'graded', label: 'Graded' }
          ].map((tab) => (
            <button
              key={tab.id}
              type="button"
              onClick={() => setStatusFilter(tab.id)}
              className={`px-3 py-1.5 rounded-lg text-xs font-semibold transition-colors cursor-pointer ${
                statusFilter === tab.id ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-500 hover:text-slate-800'
              }`}
            >
              {tab.label}
            </button>
          ))}
        </div>
      </div>

      {bannerMessage && (
        <div className="p-3.5 bg-emerald-50 border border-emerald-200 text-emerald-800 rounded-xl text-xs flex items-center gap-2 font-medium">
          <CheckCircle className="w-4 h-4 text-emerald-600 shrink-0" />
          <span>{bannerMessage}</span>
        </div>
      )}

      {/* Assignments List */}
      {loading ? (
        <div className="bg-white rounded-2xl p-12 text-center text-xs text-slate-400 border border-slate-200/80">
          <div className="w-6 h-6 border-2 border-blue-600 border-t-transparent rounded-full animate-spin mx-auto mb-2" />
          Loading assignments...
        </div>
      ) : filteredAssignments.length === 0 ? (
        <div className="bg-white rounded-2xl p-12 text-center text-slate-400 border border-slate-200/80">
          <FileText className="w-8 h-8 text-slate-300 mx-auto mb-2" />
          <p className="text-sm font-semibold text-slate-700">No assignments found</p>
          <p className="text-xs text-slate-500 mt-1">
            {statusFilter === 'all'
              ? 'Assignments posted in your enrolled courses will appear here.'
              : 'No assignments match this status filter.'}
          </p>
        </div>
      ) : (
        <div className="space-y-4">
          {filteredAssignments.map((a) => {
            const mySub = a.mySubmission;
            const isGraded = mySub && mySub.status === 'graded';
            const isSubmitted = mySub && (mySub.status === 'submitted' || mySub.status === 'late');
            const isPastDue = Boolean(a.due_at && new Date(a.due_at) < new Date());
            const blockedByDeadline = isPastDue && !a.allow_late_submission && !isGraded;

            return (
              <div
                key={a.id}
                className="bg-white rounded-2xl border border-slate-200/80 p-6 shadow-xs flex flex-col lg:flex-row lg:items-start justify-between gap-6"
              >
                <div className="space-y-3 flex-1 min-w-0">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="text-[10px] uppercase font-bold text-blue-700 bg-blue-50 px-2 py-0.5 rounded-md font-mono">
                      {a.course_code || 'CRS'}
                    </span>
                    <span className="text-xs font-semibold text-slate-600">{a.course_title}</span>
                    {a.category_name && (
                      <span className="text-[10px] font-semibold text-slate-500 bg-slate-100 px-2 py-0.5 rounded">
                        {a.category_name}
                      </span>
                    )}
                  </div>

                  <div>
                    <h3 className="font-heading font-bold text-base text-slate-900">{a.title}</h3>
                    {a.instructions && (
                      <p className="text-xs text-slate-600 leading-relaxed mt-1 whitespace-pre-line max-w-3xl">
                        {a.instructions}
                      </p>
                    )}
                  </div>

                  {/* Metadata Row */}
                  <div className="flex flex-wrap items-center gap-4 text-xs text-slate-500">
                    <span className={`inline-flex items-center gap-1.5 font-medium ${isPastDue && !mySub ? 'text-rose-600' : 'text-slate-600'}`}>
                      <Calendar className="w-3.5 h-3.5 text-amber-600 shrink-0" />
                      <span>Due: {a.due_at ? formatPhDateTime(a.due_at) : 'No deadline'}</span>
                    </span>
                    <span className="font-mono text-slate-700 font-semibold tabular-nums">
                      Max Score: {a.max_score} pts
                    </span>
                    {!a.allow_late_submission && (
                      <span className="text-[11px] font-semibold text-rose-700 bg-rose-50 px-2 py-0.5 rounded">
                        No late submissions
                      </span>
                    )}
                  </div>

                  {/* Submission Requirements Box */}
                  {a.submission_requirements && (
                    <div className="p-3 rounded-xl bg-slate-50 border border-slate-200/80 text-xs text-slate-700 flex items-start gap-2.5 max-w-3xl">
                      <ClipboardList className="w-4 h-4 text-slate-500 shrink-0 mt-0.5" />
                      <div>
                        <span className="font-bold text-slate-800 block text-[11px] uppercase tracking-wider mb-0.5">
                          Submission Requirements
                        </span>
                        <p className="leading-relaxed whitespace-pre-line">{a.submission_requirements}</p>
                      </div>
                    </div>
                  )}

                  {/* Direct Reference URL & Teacher Attachment */}
                  {(a.reference_url || a.attachment_url) && (
                    <div className="flex flex-wrap items-center gap-2.5 pt-1">
                      {a.reference_url && (
                        <a
                          href={a.reference_url}
                          target="_blank"
                          rel="noreferrer"
                          className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-blue-50 hover:bg-blue-100 text-blue-700 border border-blue-200/70 text-xs font-semibold transition-colors cursor-pointer"
                        >
                          <ExternalLink className="w-3.5 h-3.5 shrink-0" />
                          <span className="truncate max-w-xs">Open Reference Link</span>
                        </a>
                      )}

                      {a.attachment_url && (
                        <div className="inline-flex items-center gap-1 bg-slate-50 border border-slate-200 rounded-lg p-1">
                          <span className="inline-flex items-center gap-1.5 px-2 text-xs text-slate-700 font-medium max-w-[200px] truncate">
                            <Paperclip className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                            <span className="truncate">{a.attachment_name || 'Assignment Attachment'}</span>
                          </span>
                          {inferPreviewType(a.attachment_name) === 'pdf' && (
                            <button
                              type="button"
                              onClick={() =>
                                setPreviewAttachment({
                                  title: a.attachment_name || a.title,
                                  subtitle: `${a.course_title} • Assignment Resource`,
                                  previewUrl: a.attachment_url,
                                  downloadUrl: `${a.attachment_url}?download=1`,
                                  fileType: 'pdf'
                                })
                              }
                              className="p-1.5 text-blue-600 hover:bg-blue-50 rounded-md cursor-pointer"
                              title="Preview attachment"
                            >
                              <Eye className="w-3.5 h-3.5" />
                            </button>
                          )}
                          <a
                            href={withAuthToken(`${a.attachment_url}?download=1`)}
                            download={a.attachment_name || undefined}
                            className="p-1.5 text-slate-600 hover:text-slate-900 hover:bg-slate-200/70 rounded-md cursor-pointer"
                            title="Download attachment"
                          >
                            <Download className="w-3.5 h-3.5" />
                          </a>
                        </div>
                      )}
                    </div>
                  )}

                  {/* Student's Submitted Work Summary */}
                  {mySub && (
                    <div className={`p-3.5 rounded-xl border text-xs space-y-1.5 max-w-3xl ${
                      isGraded ? 'bg-emerald-50/70 border-emerald-200/80' : 'bg-slate-50 border-slate-200/80'
                    }`}>
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        {isGraded ? (
                          <span className="font-bold text-emerald-800 flex items-center gap-1.5 tabular-nums">
                            <Award className="w-4 h-4 text-emerald-600" />
                            Graded: {mySub.score} / {mySub.max_score} pts
                          </span>
                        ) : (
                          <span className="font-semibold text-slate-700 flex items-center gap-1.5">
                            <Clock className="w-3.5 h-3.5 text-amber-600" />
                            Submitted {mySub.submitted_at ? formatPhDateTime(mySub.submitted_at) : ''}
                            {mySub.is_late ? ' (Late)' : ''}
                          </span>
                        )}

                        {mySub.attachment_url && (
                          <a
                            href={withAuthToken(`${mySub.attachment_url}?download=1`)}
                            download={mySub.file_name || undefined}
                            className="inline-flex items-center gap-1 text-blue-700 hover:underline font-semibold"
                          >
                            <Paperclip className="w-3 h-3" />
                            <span>{mySub.file_name || 'Your uploaded file'}</span>
                          </a>
                        )}
                      </div>

                      {mySub.student_feedback && (
                        <p className="text-slate-700 text-xs pt-1 border-t border-emerald-200/60">
                          <span className="font-semibold">Instructor Feedback:</span> {mySub.student_feedback}
                        </p>
                      )}
                    </div>
                  )}
                </div>

                {/* Right Action Column */}
                <div className="flex lg:flex-col items-center lg:items-end justify-between gap-3 shrink-0 lg:min-w-[175px]">
                  {isGraded ? (
                    <span className="inline-flex items-center gap-1 px-3 py-1 rounded-full text-xs font-bold bg-emerald-100 text-emerald-800">
                      <CheckCircle className="w-3.5 h-3.5" />
                      Graded
                    </span>
                  ) : isSubmitted ? (
                    <span className="inline-flex items-center gap-1 px-3 py-1 rounded-full text-xs font-semibold bg-amber-50 text-amber-800 border border-amber-200/70">
                      <Clock className="w-3.5 h-3.5" />
                      {mySub.status === 'late' ? 'Submitted Late' : 'Pending Grade'}
                    </span>
                  ) : isPastDue ? (
                    <span className="inline-flex items-center gap-1 px-3 py-1 rounded-full text-xs font-semibold bg-rose-50 text-rose-700 border border-rose-200/70">
                      <AlertTriangle className="w-3.5 h-3.5" />
                      Past Due
                    </span>
                  ) : (
                    <span className="inline-flex items-center gap-1 px-3 py-1 rounded-full text-xs font-semibold bg-slate-100 text-slate-700">
                      Action Required
                    </span>
                  )}

                  <button
                    type="button"
                    onClick={() => handleOpenSubmit(a)}
                    disabled={blockedByDeadline}
                    className="bg-blue-600 hover:bg-blue-700 disabled:bg-slate-200 disabled:text-slate-500 text-white text-xs font-semibold px-4 py-2.5 rounded-xl transition-colors flex items-center gap-1.5 cursor-pointer disabled:cursor-not-allowed"
                  >
                    <UploadCloud className="w-3.5 h-3.5" />
                    <span>
                      {blockedByDeadline
                        ? 'Submissions Closed'
                        : mySub
                          ? 'Update Submission'
                          : 'Submit Work'}
                    </span>
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      )}

      {/* Submit Work Modal */}
      {submitModal && activeAssignment && (
        <div
          className="fixed inset-0 bg-slate-900/50 backdrop-blur-xs flex items-center justify-center p-4 z-50"
          role="dialog"
          aria-modal="true"
          aria-label={`Submit work for ${activeAssignment.title}`}
        >
          <div className="bg-white rounded-2xl w-full max-w-lg p-6 shadow-2xl border border-slate-200 space-y-4 max-h-[90vh] overflow-y-auto">
            <div className="flex items-start justify-between border-b border-slate-100 pb-3 gap-3">
              <div>
                <span className="text-[10px] uppercase font-bold text-blue-700 bg-blue-50 px-2 py-0.5 rounded-md font-mono">
                  {activeAssignment.course_code}
                </span>
                <h3 className="font-heading font-bold text-base text-slate-900 mt-1">
                  Submit Work: {activeAssignment.title}
                </h3>
                {activeAssignment.due_at && (
                  <p className="text-[11px] text-slate-500 mt-0.5">
                    Due {formatPhDateTime(activeAssignment.due_at)}
                  </p>
                )}
              </div>
              <button
                type="button"
                onClick={() => setSubmitModal(false)}
                aria-label="Close modal"
                className="p-1.5 text-slate-400 hover:text-slate-700 rounded-lg cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            {activeAssignment.submission_requirements && (
              <div className="p-3 bg-slate-50 border border-slate-200 rounded-xl text-xs text-slate-700">
                <span className="font-bold text-slate-800 block mb-0.5">Requirements:</span>
                <span className="whitespace-pre-line">{activeAssignment.submission_requirements}</span>
              </div>
            )}

            {formError && (
              <div className="p-3 bg-rose-50 border border-rose-200 rounded-xl text-xs text-rose-700 font-medium">
                {formError}
              </div>
            )}

            <form onSubmit={handleSubmitWork} className="space-y-4 text-xs">
              <div>
                <label className="block text-[11px] font-semibold text-slate-700 mb-1">
                  Written Response / Repository or Project URL
                </label>
                <textarea
                  rows={4}
                  value={submissionText}
                  onChange={(e) => setSubmissionText(e.target.value)}
                  placeholder="Write your response or paste your GitHub, Figma, or document URL..."
                  className="w-full px-3 py-2.5 bg-slate-50 border border-slate-200 rounded-xl focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500 text-xs text-slate-800"
                />
              </div>

              <div>
                <label className="block text-[11px] font-semibold text-slate-700 mb-1">
                  Attach File (PDF, DOCX, PPTX, TXT, ZIP, Image — up to 25 MB)
                </label>
                <label className="flex flex-col items-center justify-center p-4 border-2 border-dashed border-slate-300 hover:border-blue-400 rounded-xl bg-slate-50/70 cursor-pointer transition-colors">
                  <UploadCloud className="w-5 h-5 text-blue-600 mb-1" />
                  <span className="font-semibold text-slate-700 text-xs">
                    {selectedFile ? selectedFile.name : 'Choose a file to upload'}
                  </span>
                  <span className="text-[11px] text-slate-400 mt-0.5">
                    {selectedFile
                      ? `${Math.max(1, Math.round(selectedFile.size / 1024))} KB ready`
                      : activeAssignment.mySubmission?.file_name
                        ? `Current file: ${activeAssignment.mySubmission.file_name}`
                        : 'Optional if providing a text or URL submission'}
                  </span>
                  <input
                    type="file"
                    accept=".pdf,.doc,.docx,.ppt,.pptx,.txt,.md,.zip,.png,.jpg,.jpeg,.webp"
                    onChange={(e) => setSelectedFile(e.target.files?.[0] || null)}
                    className="sr-only"
                  />
                </label>
              </div>

              <div className="flex items-center justify-end gap-2 pt-3 border-t border-slate-100">
                <button
                  type="button"
                  onClick={() => setSubmitModal(false)}
                  className="px-4 py-2 text-slate-600 font-semibold hover:bg-slate-100 rounded-xl cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={submitting}
                  className="bg-blue-600 hover:bg-blue-700 disabled:opacity-60 text-white font-semibold px-5 py-2 rounded-xl cursor-pointer"
                >
                  {submitting ? 'Uploading...' : 'Submit Assignment'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Teacher Attachment PDF Preview Modal */}
      <PdfPreviewModal
        isOpen={Boolean(previewAttachment)}
        onClose={() => setPreviewAttachment(null)}
        title={previewAttachment?.title}
        subtitle={previewAttachment?.subtitle}
        previewUrl={previewAttachment?.previewUrl}
        downloadUrl={previewAttachment?.downloadUrl}
        fileType={previewAttachment?.fileType || 'pdf'}
        allowDownload={true}
      />
    </div>
  );
}
