import React, { useState, useEffect, useCallback } from 'react';
import {
  Layers, Plus, Trash2, Edit3, CheckCircle, X, BookOpen, FileText,
  Upload, Eye, ArrowUp, ArrowDown, AlertCircle, Download
} from 'lucide-react';
import PdfPreviewModal, { withAuthToken } from '../../components/common/PdfPreviewModal';

function formatKb(kb) {
  if (!kb) return '';
  if (kb >= 1024) return `${(kb / 1024).toFixed(1)} MB`;
  return `${kb} KB`;
}

export default function TeacherModules() {
  const [courses, setCourses] = useState([]);
  const [selectedCourseId, setSelectedCourseId] = useState('');
  const [modules, setModules] = useState([]);
  const [loading, setLoading] = useState(true);

  // Add / Edit Module Studio Modal
  const [modalOpen, setModalOpen] = useState(false);
  const [editingModule, setEditingModule] = useState(null);
  const [title, setTitle] = useState('');
  const [description, setDescription] = useState('');
  const [status, setStatus] = useState('published');
  const [pdfFile, setPdfFile] = useState(null);
  const [localPdfPreviewUrl, setLocalPdfPreviewUrl] = useState('');
  const [removeExistingPdf, setRemoveExistingPdf] = useState(false);
  const [submitting, setSubmitting] = useState(false);

  // Inline viewer & modal preview state
  const [expandedPdfModuleId, setExpandedPdfModuleId] = useState(null);
  const [previewModalDoc, setPreviewModalDoc] = useState(null);
  const [toast, setToast] = useState(null);

  const showToast = (type, text) => {
    setToast({ type, text });
    setTimeout(() => setToast(null), 3500);
  };

  useEffect(() => {
    async function loadCourses() {
      try {
        const token = localStorage.getItem('learnspace_token');
        const res = await fetch('/api/courses', { headers: { Authorization: `Bearer ${token}` } });
        if (res.ok) {
          const data = await res.json();
          setCourses(data);
          if (data.length > 0) setSelectedCourseId(String(data[0].id));
        }
      } catch (err) {
        console.error(err);
      } finally {
        setLoading(false);
      }
    }
    loadCourses();
  }, []);

  const loadModules = useCallback(async (courseId) => {
    if (!courseId) return;
    try {
      const token = localStorage.getItem('learnspace_token');
      const res = await fetch(`/api/courses/${courseId}`, {
        headers: { Authorization: `Bearer ${token}` }
      });
      if (res.ok) {
        const data = await res.json();
        setModules(data.modules || []);
      }
    } catch (err) {
      console.error(err);
    }
  }, []);

  useEffect(() => {
    if (selectedCourseId) loadModules(selectedCourseId);
  }, [selectedCourseId, loadModules]);

  useEffect(() => {
    return () => {
      if (localPdfPreviewUrl && localPdfPreviewUrl.startsWith('blob:')) {
        URL.revokeObjectURL(localPdfPreviewUrl);
      }
    };
  }, [localPdfPreviewUrl]);

  const openCreateModal = () => {
    setEditingModule(null);
    setTitle('');
    setDescription('');
    setStatus('published');
    setPdfFile(null);
    setLocalPdfPreviewUrl('');
    setRemoveExistingPdf(false);
    setModalOpen(true);
  };

  const openEditModal = (mod) => {
    setEditingModule(mod);
    setTitle(mod.title || '');
    setDescription(mod.description || '');
    setStatus(mod.status || 'published');
    setPdfFile(null);
    setLocalPdfPreviewUrl('');
    setRemoveExistingPdf(false);
    setModalOpen(true);
  };

  const handleSelectPdf = (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    if (file.type !== 'application/pdf' && !file.name.toLowerCase().endsWith('.pdf')) {
      showToast('error', 'Only PDF documents (.pdf) are supported for module uploads.');
      return;
    }
    if (file.size > 25 * 1024 * 1024) {
      showToast('error', 'PDF file exceeds the 25 MB upload limit.');
      return;
    }
    setPdfFile(file);
    setRemoveExistingPdf(false);
    setLocalPdfPreviewUrl(URL.createObjectURL(file));
  };

  const handleSaveModule = async (e) => {
    e.preventDefault();
    if (!title.trim() || !selectedCourseId) return;

    setSubmitting(true);
    try {
      const token = localStorage.getItem('learnspace_token');
      const formData = new FormData();
      formData.append('title', title.trim());
      formData.append('description', description.trim());
      formData.append('status', status);
      if (pdfFile) {
        formData.append('document', pdfFile);
      } else if (removeExistingPdf) {
        formData.append('removeDocument', 'true');
      }

      const url = editingModule
        ? `/api/courses/modules/${editingModule.id}`
        : `/api/courses/${selectedCourseId}/modules`;
      const method = editingModule ? 'PATCH' : 'POST';

      const res = await fetch(url, {
        method,
        headers: { Authorization: `Bearer ${token}` },
        body: formData
      });
      const data = await res.json();
      if (res.ok) {
        showToast('success', editingModule ? 'Module updated.' : 'Module created.');
        setModalOpen(false);
        loadModules(selectedCourseId);
      } else {
        showToast('error', data.error || 'Could not save module.');
      }
    } catch (err) {
      console.error(err);
      showToast('error', 'Network error while saving module.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleReorder = async (index, direction) => {
    const targetIdx = index + direction;
    if (targetIdx < 0 || targetIdx >= modules.length) return;
    const nextOrder = [...modules];
    const [moved] = nextOrder.splice(index, 1);
    nextOrder.splice(targetIdx, 0, moved);
    setModules(nextOrder);

    try {
      const token = localStorage.getItem('learnspace_token');
      const res = await fetch(`/api/courses/${selectedCourseId}/modules/reorder`, {
        method: 'PUT',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`
        },
        body: JSON.stringify({ moduleIds: nextOrder.map((m) => m.id) })
      });
      if (res.ok) {
        showToast('success', 'Module order saved.');
        loadModules(selectedCourseId);
      }
    } catch (err) {
      console.error(err);
    }
  };

  const handleRemoveModulePdf = async (mod) => {
    if (!confirm(`Remove attached PDF "${mod.document_original_name || mod.document_title}" from this module?`)) return;
    try {
      const token = localStorage.getItem('learnspace_token');
      const res = await fetch(`/api/courses/modules/${mod.id}`, {
        method: 'PATCH',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`
        },
        body: JSON.stringify({ removeDocument: true })
      });
      if (res.ok) {
        showToast('success', 'Module PDF removed.');
        if (expandedPdfModuleId === mod.id) setExpandedPdfModuleId(null);
        loadModules(selectedCourseId);
      }
    } catch (err) {
      console.error(err);
    }
  };

  const handleDeleteModule = async (mod) => {
    if (!confirm(`Delete module "${mod.title}" and all lessons inside it?`)) return;
    try {
      const token = localStorage.getItem('learnspace_token');
      const res = await fetch(`/api/courses/modules/${mod.id}`, {
        method: 'DELETE',
        headers: { Authorization: `Bearer ${token}` }
      });
      if (res.ok) {
        showToast('success', 'Module deleted.');
        loadModules(selectedCourseId);
      }
    } catch (err) {
      console.error(err);
    }
  };

  // Active preview URL inside modal (local selected file takes priority over existing stored PDF)
  const modalPreviewUrl = localPdfPreviewUrl || (!removeExistingPdf && editingModule?.document_url ? withAuthToken(editingModule.document_url) : '');

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="bg-white rounded-2xl p-6 border border-slate-200/80 shadow-xs flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h1 className="font-heading font-bold text-xl text-slate-900">Module Management</h1>
          <p className="text-xs text-slate-500 mt-1">
            Organize course units, reorder modules, attach module PDF packets, and preview documents before publishing.
          </p>
        </div>

        <button
          type="button"
          onClick={openCreateModal}
          disabled={!selectedCourseId}
          className="bg-blue-600 hover:bg-blue-700 disabled:opacity-50 text-white text-xs font-semibold px-4 py-2.5 rounded-xl transition-colors flex items-center gap-1.5 cursor-pointer self-start sm:self-auto"
        >
          <Plus className="w-4 h-4" />
          <span>Add module</span>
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

      {/* Course Selector */}
      <div className="bg-white rounded-2xl p-4 border border-slate-200/80 shadow-xs flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div className="flex items-center gap-2.5">
          <Layers className="w-4 h-4 text-teal-600 shrink-0" />
          <label htmlFor="module-course-select" className="text-xs font-semibold text-slate-600">
            Course:
          </label>
          <select
            id="module-course-select"
            value={selectedCourseId}
            onChange={(e) => {
              setSelectedCourseId(e.target.value);
              setExpandedPdfModuleId(null);
            }}
            className="text-xs bg-slate-50 border border-slate-200 rounded-xl px-3 py-2 text-slate-800 font-semibold cursor-pointer"
          >
            {courses.map((c) => (
              <option key={c.id} value={c.id}>{c.course_code} — {c.title}</option>
            ))}
          </select>
        </div>

        <span className="text-xs text-slate-500 font-medium tabular-nums">
          {modules.length} module{modules.length === 1 ? '' : 's'}
        </span>
      </div>

      {/* Modules List */}
      <div className="space-y-4">
        {loading ? (
          <div className="bg-white rounded-2xl p-12 text-center text-xs text-slate-400 border border-slate-200/80">
            <div className="w-6 h-6 border-2 border-blue-600 border-t-transparent rounded-full animate-spin mx-auto mb-2" />
            Loading modules…
          </div>
        ) : modules.length === 0 ? (
          <div className="bg-white rounded-2xl p-12 text-center text-slate-500 border border-slate-200/80 space-y-2">
            <Layers className="w-8 h-8 text-slate-300 mx-auto" />
            <p className="text-sm font-semibold text-slate-800">No modules in this course yet</p>
            <p className="text-xs text-slate-500">Click "Add module" to organize lessons and attach a module PDF handbook.</p>
          </div>
        ) : (
          modules.map((m, index) => {
            const isPdfExpanded = expandedPdfModuleId === m.id;
            return (
              <div key={m.id} className="bg-white rounded-2xl border border-slate-200/80 shadow-xs overflow-hidden">
                <div className="p-5 flex flex-col lg:flex-row lg:items-center justify-between gap-4">
                  <div className="flex items-start gap-4 min-w-0">
                    {/* Reorder controls */}
                    <div className="flex flex-col items-center gap-0.5 shrink-0">
                      <button
                        type="button"
                        onClick={() => handleReorder(index, -1)}
                        disabled={index === 0}
                        className="p-1 rounded text-slate-400 hover:text-blue-600 hover:bg-slate-100 disabled:opacity-30 cursor-pointer"
                        aria-label="Move module up"
                        title="Move up"
                      >
                        <ArrowUp className="w-3.5 h-3.5" />
                      </button>
                      <span className="w-7 h-7 rounded-lg bg-teal-50 text-teal-800 font-mono font-bold text-xs flex items-center justify-center">
                        {index + 1}
                      </span>
                      <button
                        type="button"
                        onClick={() => handleReorder(index, 1)}
                        disabled={index === modules.length - 1}
                        className="p-1 rounded text-slate-400 hover:text-blue-600 hover:bg-slate-100 disabled:opacity-30 cursor-pointer"
                        aria-label="Move module down"
                        title="Move down"
                      >
                        <ArrowDown className="w-3.5 h-3.5" />
                      </button>
                    </div>

                    <div className="min-w-0 space-y-1.5">
                      <div className="flex flex-wrap items-center gap-2">
                        <h3 className="font-heading font-bold text-sm sm:text-base text-slate-900">
                          {m.title}
                        </h3>
                        <span className={`px-2 py-0.5 rounded-full text-[10px] font-semibold ${
                          m.status === 'draft'
                            ? 'bg-amber-50 text-amber-800 border border-amber-200'
                            : 'bg-emerald-50 text-emerald-700 border border-emerald-200'
                        }`}>
                          {m.status === 'draft' ? 'Draft' : 'Published'}
                        </span>
                      </div>

                      <p className="text-xs text-slate-500 max-w-2xl leading-relaxed">
                        {m.description || 'No description provided for this module.'}
                      </p>

                      <div className="flex flex-wrap items-center gap-4 text-[11px] text-slate-500 pt-1">
                        <span className="flex items-center gap-1">
                          <BookOpen className="w-3.5 h-3.5 text-blue-600" />
                          {m.lessons?.length || 0} lesson{(m.lessons?.length || 0) === 1 ? '' : 's'}
                        </span>

                        {m.document_url ? (
                          <div className="flex flex-wrap items-center gap-2 bg-rose-50/70 border border-rose-200/80 px-2.5 py-1 rounded-lg">
                            <FileText className="w-3.5 h-3.5 text-rose-600 shrink-0" />
                            <span className="font-semibold text-rose-900 truncate max-w-[200px]">
                              {m.document_original_name || m.document_title || 'Module Document.pdf'}
                            </span>
                            {m.document_size && (
                              <span className="font-mono text-[10px] text-rose-700">({formatKb(m.document_size)})</span>
                            )}
                            <button
                              type="button"
                              onClick={() => setExpandedPdfModuleId(isPdfExpanded ? null : m.id)}
                              className="text-blue-700 hover:underline font-semibold cursor-pointer ml-1"
                            >
                              {isPdfExpanded ? 'Hide PDF' : 'View inline'}
                            </button>
                            <button
                              type="button"
                              onClick={() => setPreviewModalDoc({
                                title: m.document_title || m.title,
                                subtitle: m.document_original_name,
                                previewUrl: m.document_url,
                                downloadUrl: `${m.document_url}?download=1`
                              })}
                              className="text-slate-600 hover:text-blue-700 cursor-pointer"
                              title="Open full-screen PDF reader"
                              aria-label="Open full-screen PDF reader"
                            >
                              <Eye className="w-3.5 h-3.5" />
                            </button>
                            <button
                              type="button"
                              onClick={() => handleRemoveModulePdf(m)}
                              className="text-slate-400 hover:text-rose-700 cursor-pointer"
                              title="Remove module PDF"
                              aria-label="Remove module PDF"
                            >
                              <X className="w-3.5 h-3.5" />
                            </button>
                          </div>
                        ) : (
                          <span className="text-slate-400 italic">No PDF document attached</span>
                        )}
                      </div>
                    </div>
                  </div>

                  {/* Module Actions */}
                  <div className="flex items-center gap-2 shrink-0 self-end lg:self-center">
                    <button
                      type="button"
                      onClick={() => openEditModal(m)}
                      className="px-3 py-1.5 rounded-xl bg-slate-50 hover:bg-blue-50 text-slate-700 hover:text-blue-700 border border-slate-200 text-xs font-semibold flex items-center gap-1.5 cursor-pointer transition-colors"
                    >
                      <Edit3 className="w-3.5 h-3.5" />
                      <span>{m.document_url ? 'Edit / Replace PDF' : 'Edit / Attach PDF'}</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => handleDeleteModule(m)}
                      className="p-2 text-slate-400 hover:text-rose-600 hover:bg-rose-50 rounded-xl transition-colors cursor-pointer"
                      aria-label={`Delete ${m.title}`}
                      title="Delete module"
                    >
                      <Trash2 className="w-4 h-4" />
                    </button>
                  </div>
                </div>

                {/* Inline Embedded PDF Viewer inside Module Card */}
                {isPdfExpanded && m.document_url && (
                  <div className="border-t border-slate-200 bg-slate-50 p-4 space-y-2.5">
                    <div className="flex items-center justify-between text-xs">
                      <span className="font-semibold text-slate-700 flex items-center gap-1.5">
                        <FileText className="w-4 h-4 text-rose-600" />
                        {m.document_original_name || m.document_title}
                      </span>
                      <a
                        href={withAuthToken(`${m.document_url}?download=1`)}
                        download
                        className="inline-flex items-center gap-1 text-blue-600 hover:underline font-semibold"
                      >
                        <Download className="w-3.5 h-3.5" />
                        <span>Download PDF</span>
                      </a>
                    </div>
                    <iframe
                      src={withAuthToken(m.document_url)}
                      title={`PDF Preview — ${m.title}`}
                      className="w-full h-[460px] rounded-xl border border-slate-200 bg-white"
                    />
                  </div>
                )}
              </div>
            );
          })
        )}
      </div>

      {/* Add / Edit Module Studio Modal (with live PDF preview BEFORE saving!) */}
      {modalOpen && (
        <div className="fixed inset-0 bg-slate-900/60 backdrop-blur-xs flex items-center justify-center p-3 sm:p-5 z-50" role="dialog" aria-modal="true">
          <div className="bg-white rounded-2xl w-full max-w-4xl shadow-2xl border border-slate-200 flex flex-col max-h-[90vh] overflow-hidden">
            <div className="px-6 py-4 border-b border-slate-100 flex items-center justify-between">
              <div>
                <h3 className="font-heading font-bold text-base text-slate-900">
                  {editingModule ? 'Edit Module & PDF Document' : 'Add New Module'}
                </h3>
                <p className="text-[11px] text-slate-500">
                  Attach a PDF document and inspect its live preview before saving or publishing.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setModalOpen(false)}
                className="p-1.5 text-slate-400 hover:text-slate-700 rounded-lg cursor-pointer"
                aria-label="Close modal"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <form onSubmit={handleSaveModule} className="flex-1 overflow-y-auto p-6 grid grid-cols-1 lg:grid-cols-2 gap-6 text-xs">
              {/* Left Column: Module Form */}
              <div className="space-y-4">
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">Module Title *</label>
                  <input
                    type="text"
                    required
                    value={title}
                    onChange={(e) => setTitle(e.target.value)}
                    placeholder="e.g. Module 2: Relational Indexing & Query Plans"
                    className="w-full px-3.5 py-2 bg-slate-50 border border-slate-200 rounded-xl"
                  />
                </div>

                <div>
                  <label className="block font-semibold text-slate-700 mb-1">Module Description</label>
                  <textarea
                    rows={3}
                    value={description}
                    onChange={(e) => setDescription(e.target.value)}
                    placeholder="Outline module milestones and learning goals…"
                    className="w-full px-3.5 py-2 bg-slate-50 border border-slate-200 rounded-xl"
                  />
                </div>

                <div>
                  <label className="block font-semibold text-slate-700 mb-1">Publication Status</label>
                  <select
                    value={status}
                    onChange={(e) => setStatus(e.target.value)}
                    className="w-full px-3 py-2 bg-slate-50 border border-slate-200 rounded-xl font-semibold"
                  >
                    <option value="published">Published (visible to enrolled students)</option>
                    <option value="draft">Draft (hidden while preparing)</option>
                  </select>
                </div>

                {/* PDF Upload Control */}
                <div className="space-y-2 pt-2 border-t border-slate-100">
                  <label className="block font-semibold text-slate-700">Module PDF Document (Optional)</label>
                  <label className="flex flex-col items-center justify-center gap-1.5 p-5 border-2 border-dashed border-slate-300 hover:border-blue-400 bg-slate-50 hover:bg-blue-50/40 rounded-xl cursor-pointer transition-colors text-center">
                    <Upload className="w-5 h-5 text-blue-600" />
                    <span className="font-semibold text-slate-700">
                      {pdfFile
                        ? `Selected: ${pdfFile.name} (${formatKb(Math.round(pdfFile.size / 1024))})`
                        : (editingModule?.document_url && !removeExistingPdf ? 'Click to replace existing PDF' : 'Click to upload PDF document')}
                    </span>
                    <span className="text-[11px] text-slate-400">PDF only • Up to 25 MB • Live preview on the right</span>
                    <input
                      type="file"
                      accept="application/pdf,.pdf"
                      onChange={handleSelectPdf}
                      className="hidden"
                    />
                  </label>

                  {(pdfFile || (editingModule?.document_url && !removeExistingPdf)) && (
                    <div className="flex items-center justify-between bg-slate-50 border border-slate-200 rounded-xl px-3 py-2">
                      <span className="text-[11px] text-slate-700 truncate font-medium">
                        {pdfFile ? pdfFile.name : (editingModule?.document_original_name || 'Attached PDF')}
                      </span>
                      <button
                        type="button"
                        onClick={() => {
                          setPdfFile(null);
                          setLocalPdfPreviewUrl('');
                          if (editingModule?.document_url) setRemoveExistingPdf(true);
                        }}
                        className="text-[11px] font-semibold text-rose-600 hover:underline cursor-pointer shrink-0 ml-2"
                      >
                        Remove PDF
                      </button>
                    </div>
                  )}
                </div>

                <div className="flex items-center justify-end gap-2 pt-4 border-t border-slate-100">
                  <button
                    type="button"
                    onClick={() => setModalOpen(false)}
                    className="px-4 py-2 text-slate-600 font-semibold hover:bg-slate-100 rounded-xl cursor-pointer"
                  >
                    Cancel
                  </button>
                  <button
                    type="submit"
                    disabled={submitting || !title.trim()}
                    className="bg-blue-600 hover:bg-blue-700 disabled:opacity-50 text-white font-semibold px-5 py-2 rounded-xl cursor-pointer"
                  >
                    {submitting ? 'Saving…' : (editingModule ? 'Save changes' : 'Save module')}
                  </button>
                </div>
              </div>

              {/* Right Column: Live PDF Preview before saving */}
              <div className="flex flex-col border border-slate-200 rounded-xl overflow-hidden bg-slate-50 min-h-[340px]">
                <div className="px-4 py-2.5 bg-white border-b border-slate-200 flex items-center justify-between">
                  <span className="font-semibold text-slate-800 flex items-center gap-1.5">
                    <Eye className="w-4 h-4 text-teal-600" />
                    <span>Pre-Save PDF Preview</span>
                  </span>
                  {pdfFile && (
                    <span className="text-[10px] font-semibold px-2 py-0.5 rounded-full bg-teal-50 text-teal-800 border border-teal-200">
                      Ready to upload
                    </span>
                  )}
                </div>

                {modalPreviewUrl ? (
                  <iframe
                    src={modalPreviewUrl}
                    title="Module PDF Pre-Save Preview"
                    className="w-full flex-1 min-h-[320px] border-0 bg-white"
                  />
                ) : (
                  <div className="flex-1 flex flex-col items-center justify-center p-6 text-center text-slate-400">
                    <FileText className="w-10 h-10 text-slate-300 mb-2" />
                    <p className="text-xs font-semibold text-slate-600">No PDF selected</p>
                    <p className="text-[11px] text-slate-400 mt-1 max-w-xs">
                      Choose a PDF file on the left to inspect its pages right here before saving or publishing the module.
                    </p>
                  </div>
                )}
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Full-Screen PDF Modal */}
      <PdfPreviewModal
        isOpen={Boolean(previewModalDoc)}
        onClose={() => setPreviewModalDoc(null)}
        title={previewModalDoc?.title}
        subtitle={previewModalDoc?.subtitle}
        previewUrl={previewModalDoc?.previewUrl}
        downloadUrl={previewModalDoc?.downloadUrl}
        fileType="pdf"
        allowDownload={true}
      />
    </div>
  );
}
