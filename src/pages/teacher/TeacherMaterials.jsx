import React, { useState, useEffect, useMemo, useCallback } from 'react';
import {
  Folder, FolderOpen, Plus, Trash2, FileText, Presentation, Link as LinkIcon,
  Download, Search, CheckCircle, X, Eye, EyeOff, Upload, Edit3, AlertCircle,
  Lock, Unlock, ChevronDown, ChevronRight, FileCode
} from 'lucide-react';
import { formatPhDate } from '../../utils/dateUtils';
import PdfPreviewModal, { withAuthToken } from '../../components/common/PdfPreviewModal';

function formatKb(kb) {
  if (!kb) return '—';
  return kb >= 1024 ? `${(kb / 1024).toFixed(1)} MB` : `${Math.round(kb)} KB`;
}

function getTypeBadge(type) {
  const t = String(type || 'pdf').toLowerCase();
  if (t === 'pdf') return { icon: FileText, label: 'PDF', cls: 'bg-rose-50 text-rose-700 border-rose-200' };
  if (t === 'pptx' || t === 'ppt') return { icon: Presentation, label: 'PPTX', cls: 'bg-amber-50 text-amber-800 border-amber-200' };
  if (t === 'code') return { icon: FileCode, label: 'CODE', cls: 'bg-emerald-50 text-emerald-700 border-emerald-200' };
  if (t === 'link') return { icon: LinkIcon, label: 'LINK', cls: 'bg-blue-50 text-blue-700 border-blue-200' };
  return { icon: FileText, label: t.toUpperCase(), cls: 'bg-slate-100 text-slate-700 border-slate-200' };
}

export default function TeacherMaterials() {
  const [courses, setCourses] = useState([]);
  const [courseStructures, setCourseStructures] = useState({}); // { [courseId]: { modules: [...] } }
  const [materials, setMaterials] = useState([]);
  const [loading, setLoading] = useState(true);

  const [selectedCourseId, setSelectedCourseId] = useState('');
  const [searchQuery, setSearchQuery] = useState('');
  const [viewMode, setViewMode] = useState('tree'); // 'tree' | 'table'
  const [collapsedNodes, setCollapsedNodes] = useState({});

  // Upload Modal (Single or Multiple Files + Pre-upload PDF Preview)
  const [uploadModalOpen, setUploadModalOpen] = useState(false);
  const [targetCourseId, setTargetCourseId] = useState('');
  const [targetModuleId, setTargetModuleId] = useState('');
  const [targetLessonId, setTargetLessonId] = useState('');
  const [uploadFiles, setUploadFiles] = useState([]);
  const [preUploadPreviewUrl, setPreUploadPreviewUrl] = useState('');
  const [title, setTitle] = useState('');
  const [description, setDescription] = useState('');
  const [externalUrl, setExternalUrl] = useState('');
  const [isVisible, setIsVisible] = useState(true);
  const [allowDownload, setAllowDownload] = useState(true);
  const [submitting, setSubmitting] = useState(false);

  // Edit / Rename / Replace Material Modal
  const [editDoc, setEditDoc] = useState(null);
  const [editTitle, setEditTitle] = useState('');
  const [editDesc, setEditDesc] = useState('');
  const [editModuleId, setEditModuleId] = useState('');
  const [editLessonId, setEditLessonId] = useState('');
  const [editReplaceFile, setEditReplaceFile] = useState(null);
  const [savingEdit, setSavingEdit] = useState(false);

  // Preview Modal
  const [previewDoc, setPreviewDoc] = useState(null);
  const [toast, setToast] = useState(null);

  const showToast = (type, text) => {
    setToast({ type, text });
    setTimeout(() => setToast(null), 4000);
  };

  const loadAll = useCallback(async () => {
    try {
      const token = localStorage.getItem('learnspace_token');
      const [cRes, mRes] = await Promise.all([
        fetch('/api/courses', { headers: { Authorization: `Bearer ${token}` } }),
        fetch('/api/materials', { headers: { Authorization: `Bearer ${token}` } })
      ]);
      const cList = cRes.ok ? await cRes.json() : [];
      const mList = mRes.ok ? await mRes.json() : [];
      setCourses(cList);
      setMaterials(mList);

      if (cList.length > 0) {
        setTargetCourseId((prev) => prev || String(cList[0].id));
        // Load course module/lesson hierarchy in parallel
        const detailResponses = await Promise.all(
          cList.map((c) => fetch(`/api/courses/${c.id}`, { headers: { Authorization: `Bearer ${token}` } }))
        );
        const structMap = {};
        for (let i = 0; i < cList.length; i++) {
          if (detailResponses[i].ok) {
            structMap[String(cList[i].id)] = await detailResponses[i].json();
          }
        }
        setCourseStructures(structMap);
      }
    } catch (err) {
      console.error(err);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadAll();
  }, [loadAll]);

  useEffect(() => {
    return () => {
      if (preUploadPreviewUrl && preUploadPreviewUrl.startsWith('blob:')) {
        URL.revokeObjectURL(preUploadPreviewUrl);
      }
    };
  }, [preUploadPreviewUrl]);

  const targetModules = useMemo(
    () => courseStructures[String(targetCourseId)]?.modules || [],
    [courseStructures, targetCourseId]
  );

  const targetLessons = useMemo(() => {
    const mod = targetModules.find((m) => String(m.id) === String(targetModuleId));
    return mod?.lessons || [];
  }, [targetModules, targetModuleId]);

  const editModules = useMemo(
    () => (editDoc ? courseStructures[String(editDoc.course_id)]?.modules || [] : []),
    [courseStructures, editDoc]
  );
  const editLessons = useMemo(() => {
    const mod = editModules.find((m) => String(m.id) === String(editModuleId));
    return mod?.lessons || [];
  }, [editModules, editModuleId]);

  const handleSelectUploadFiles = (e) => {
    const files = Array.from(e.target.files || []);
    setUploadFiles(files);
    const firstPdf = files.find((f) => f.type === 'application/pdf' || f.name.toLowerCase().endsWith('.pdf'));
    if (firstPdf) {
      setPreUploadPreviewUrl(URL.createObjectURL(firstPdf));
    } else {
      setPreUploadPreviewUrl('');
    }
    if (files.length === 1 && !title) {
      setTitle(files[0].name.replace(/\.[^.]+$/, ''));
    }
  };

  const handleUploadMaterials = async (e) => {
    e.preventDefault();
    if (!targetCourseId) {
      showToast('error', 'Select a target course.');
      return;
    }
    if (uploadFiles.length === 0 && !title.trim()) {
      showToast('error', 'Upload one or more files, or provide a title and external link.');
      return;
    }

    setSubmitting(true);
    try {
      const token = localStorage.getItem('learnspace_token');
      const formData = new FormData();
      formData.append('course_id', targetCourseId);
      if (targetModuleId) formData.append('module_id', targetModuleId);
      if (targetLessonId) formData.append('lesson_id', targetLessonId);
      if (title.trim()) formData.append('title', title.trim());
      formData.append('description', description.trim());
      if (externalUrl.trim()) formData.append('external_url', externalUrl.trim());
      formData.append('is_visible', String(isVisible));
      formData.append('allow_download', String(allowDownload));
      uploadFiles.forEach((f) => formData.append('files', f));

      const res = await fetch('/api/materials', {
        method: 'POST',
        headers: { Authorization: `Bearer ${token}` },
        body: formData
      });
      const data = await res.json();
      if (res.ok) {
        showToast('success', data.message || 'Learning materials uploaded.');
        setUploadModalOpen(false);
        setUploadFiles([]);
        setPreUploadPreviewUrl('');
        setTitle('');
        setDescription('');
        setExternalUrl('');
        loadAll();
      } else {
        showToast('error', data.error || 'Upload failed.');
      }
    } catch (err) {
      console.error(err);
      showToast('error', 'Network error while uploading.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleToggleFlag = async (doc, field) => {
    try {
      const token = localStorage.getItem('learnspace_token');
      const res = await fetch(`/api/materials/${doc.id}`, {
        method: 'PATCH',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`
        },
        body: JSON.stringify({ [field]: !doc[field] })
      });
      if (res.ok) {
        showToast(
          'success',
          field === 'is_visible'
            ? (!doc.is_visible ? 'Material is now visible to students.' : 'Material hidden from students.')
            : (!doc.allow_download ? 'Student downloading enabled.' : 'Restricted to view-only preview.')
        );
        loadAll();
      }
    } catch (err) {
      console.error(err);
    }
  };

  const openEditModal = (doc) => {
    setEditDoc(doc);
    setEditTitle(doc.title || '');
    setEditDesc(doc.description || '');
    setEditModuleId(doc.module_id ? String(doc.module_id) : '');
    setEditLessonId(doc.lesson_id ? String(doc.lesson_id) : '');
    setEditReplaceFile(null);
  };

  const handleSaveEdit = async (e) => {
    e.preventDefault();
    if (!editDoc || !editTitle.trim()) return;
    setSavingEdit(true);
    try {
      const token = localStorage.getItem('learnspace_token');
      const formData = new FormData();
      formData.append('title', editTitle.trim());
      formData.append('description', editDesc.trim());
      formData.append('module_id', editModuleId || '');
      formData.append('lesson_id', editLessonId || '');
      if (editReplaceFile) formData.append('file', editReplaceFile);

      const res = await fetch(`/api/materials/${editDoc.id}`, {
        method: 'PATCH',
        headers: { Authorization: `Bearer ${token}` },
        body: formData
      });
      const data = await res.json();
      if (res.ok) {
        showToast('success', 'Learning material updated.');
        setEditDoc(null);
        loadAll();
      } else {
        showToast('error', data.error || 'Could not update material.');
      }
    } catch (err) {
      console.error(err);
    } finally {
      setSavingEdit(false);
    }
  };

  const handleDelete = async (doc) => {
    if (!confirm(`Delete "${doc.title}"?`)) return;
    try {
      const token = localStorage.getItem('learnspace_token');
      const res = await fetch(`/api/materials/${doc.id}`, {
        method: 'DELETE',
        headers: { Authorization: `Bearer ${token}` }
      });
      if (res.ok) {
        showToast('success', 'Material deleted.');
        loadAll();
      }
    } catch (err) {
      console.error(err);
    }
  };

  const filteredMaterials = useMemo(() => {
    const q = searchQuery.toLowerCase().trim();
    return materials.filter((m) => {
      if (selectedCourseId && String(m.course_id) !== String(selectedCourseId)) return false;
      if (!q) return true;
      return (
        m.title.toLowerCase().includes(q) ||
        (m.original_filename && m.original_filename.toLowerCase().includes(q)) ||
        (m.module_title && m.module_title.toLowerCase().includes(q)) ||
        (m.lesson_title && m.lesson_title.toLowerCase().includes(q))
      );
    });
  }, [materials, selectedCourseId, searchQuery]);

  // Build hierarchical tree: Course -> Module -> Lesson -> Files[]
  const treeCourses = useMemo(() => {
    const activeCourses = selectedCourseId
      ? courses.filter((c) => String(c.id) === String(selectedCourseId))
      : courses;

    return activeCourses.map((course) => {
      const courseMats = filteredMaterials.filter((m) => String(m.course_id) === String(course.id));
      const mods = courseStructures[String(course.id)]?.modules || [];

      const moduleNodes = mods.map((mod) => {
        const modLessons = (mod.lessons || []).map((les) => ({
          ...les,
          files: courseMats.filter((m) => String(m.lesson_id) === String(les.id))
        }));
        const moduleLevelFiles = courseMats.filter(
          (m) => String(m.module_id) === String(mod.id) && !m.lesson_id
        );
        return {
          ...mod,
          lessons: modLessons,
          moduleLevelFiles
        };
      });

      const generalFiles = courseMats.filter((m) => !m.module_id && !m.lesson_id);

      return {
        ...course,
        totalFiles: courseMats.length,
        modules: moduleNodes,
        generalFiles
      };
    });
  }, [courses, courseStructures, filteredMaterials, selectedCourseId]);

  const toggleNode = (key) => {
    setCollapsedNodes((prev) => ({ ...prev, [key]: !prev[key] }));
  };

  const renderMaterialRow = (doc) => {
    const badge = getTypeBadge(doc.file_type);
    const Icon = badge.icon;

    return (
      <div
        key={doc.id}
        className="px-3.5 py-2.5 bg-white hover:bg-slate-50/80 border border-slate-200/80 rounded-xl flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 text-xs"
      >
        <div className="flex items-center gap-3 min-w-0">
          <div className={`p-2 rounded-lg border shrink-0 ${badge.cls}`}>
            <Icon className="w-4 h-4" />
          </div>
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-1.5">
              <button
                type="button"
                onClick={() => setPreviewDoc(doc)}
                className="font-semibold text-slate-900 hover:text-blue-600 truncate cursor-pointer text-left"
              >
                {doc.title}
              </button>
              <span className={`px-1.5 py-0.5 rounded text-[9px] font-mono font-bold border ${badge.cls}`}>
                {badge.label}
              </span>
              {!doc.is_visible && (
                <span className="px-1.5 py-0.5 rounded text-[9px] font-semibold bg-amber-50 text-amber-800 border border-amber-200">
                  Hidden
                </span>
              )}
              {!doc.allow_download && (
                <span className="px-1.5 py-0.5 rounded text-[9px] font-semibold bg-slate-100 text-slate-600">
                  No Download
                </span>
              )}
            </div>
            <p className="text-[11px] text-slate-400 truncate">
              {doc.original_filename || doc.external_url || 'Resource'} • {formatKb(doc.file_size)} • {formatPhDate(doc.created_at)}
            </p>
          </div>
        </div>

        <div className="flex items-center gap-1 shrink-0 self-end sm:self-center">
          <button
            type="button"
            onClick={() => setPreviewDoc(doc)}
            className="p-1.5 text-slate-500 hover:text-blue-600 hover:bg-blue-50 rounded-lg cursor-pointer"
            title="Preview document"
            aria-label={`Preview ${doc.title}`}
          >
            <Eye className="w-4 h-4" />
          </button>
          <button
            type="button"
            onClick={() => handleToggleFlag(doc, 'is_visible')}
            className={`p-1.5 rounded-lg cursor-pointer ${doc.is_visible ? 'text-emerald-600 hover:bg-emerald-50' : 'text-amber-600 hover:bg-amber-50'}`}
            title={doc.is_visible ? 'Visible to students (click to hide)' : 'Hidden from students (click to publish)'}
            aria-label="Toggle student visibility"
          >
            {doc.is_visible ? <Eye className="w-4 h-4" /> : <EyeOff className="w-4 h-4" />}
          </button>
          <button
            type="button"
            onClick={() => handleToggleFlag(doc, 'allow_download')}
            className={`p-1.5 rounded-lg cursor-pointer ${doc.allow_download ? 'text-slate-500 hover:bg-slate-100' : 'text-rose-600 hover:bg-rose-50'}`}
            title={doc.allow_download ? 'Downloading allowed (click to restrict)' : 'Preview only (click to allow download)'}
            aria-label="Toggle download permission"
          >
            {doc.allow_download ? <Unlock className="w-4 h-4" /> : <Lock className="w-4 h-4" />}
          </button>
          <button
            type="button"
            onClick={() => openEditModal(doc)}
            className="p-1.5 text-slate-500 hover:text-blue-600 hover:bg-blue-50 rounded-lg cursor-pointer"
            title="Rename, move, or replace file"
            aria-label={`Edit ${doc.title}`}
          >
            <Edit3 className="w-4 h-4" />
          </button>
          {doc.download_url && (
            <a
              href={withAuthToken(doc.download_url)}
              download
              className="p-1.5 text-slate-500 hover:text-teal-600 hover:bg-teal-50 rounded-lg cursor-pointer"
              title="Download"
              aria-label={`Download ${doc.title}`}
            >
              <Download className="w-4 h-4" />
            </a>
          )}
          <button
            type="button"
            onClick={() => handleDelete(doc)}
            className="p-1.5 text-slate-400 hover:text-rose-600 hover:bg-rose-50 rounded-lg cursor-pointer"
            title="Delete material"
            aria-label={`Delete ${doc.title}`}
          >
            <Trash2 className="w-4 h-4" />
          </button>
        </div>
      </div>
    );
  };

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="bg-white rounded-2xl p-6 border border-slate-200/80 shadow-xs flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h1 className="font-heading font-bold text-xl text-slate-900">Learning Materials</h1>
          <p className="text-xs text-slate-500 mt-1">
            Centralized file repository organized by Course → Module → Lesson. Upload multiple PDFs or slides, preview before publishing, and control student visibility and download permissions.
          </p>
        </div>

        <button
          type="button"
          onClick={() => {
            setTargetCourseId(selectedCourseId || (courses[0] ? String(courses[0].id) : ''));
            setTargetModuleId('');
            setTargetLessonId('');
            setUploadFiles([]);
            setPreUploadPreviewUrl('');
            setUploadModalOpen(true);
          }}
          className="bg-blue-600 hover:bg-blue-700 text-white text-xs font-semibold px-4 py-2.5 rounded-xl flex items-center gap-1.5 cursor-pointer self-start sm:self-auto"
        >
          <Plus className="w-4 h-4" />
          <span>Upload materials</span>
        </button>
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

      {/* Toolbar */}
      <div className="bg-white rounded-2xl p-4 border border-slate-200/80 shadow-xs flex flex-col lg:flex-row lg:items-center justify-between gap-3">
        <div className="relative flex-1 max-w-md">
          <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            placeholder="Search by file name, title, module, or lesson…"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            className="w-full pl-9 pr-3 py-2 text-xs bg-slate-50 border border-slate-200 rounded-xl"
          />
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          <select
            value={selectedCourseId}
            onChange={(e) => setSelectedCourseId(e.target.value)}
            className="text-xs bg-slate-50 border border-slate-200 rounded-xl px-3 py-2 font-semibold text-slate-800 cursor-pointer"
          >
            <option value="">All Courses</option>
            {courses.map((c) => (
              <option key={c.id} value={c.id}>{c.course_code} — {c.title}</option>
            ))}
          </select>

          <div className="flex items-center p-1 bg-slate-100 rounded-xl text-xs font-semibold">
            <button
              type="button"
              onClick={() => setViewMode('tree')}
              className={`px-3 py-1 rounded-lg cursor-pointer ${viewMode === 'tree' ? 'bg-white text-blue-700 font-bold shadow-xs' : 'text-slate-600'}`}
            >
              Folder Tree
            </button>
            <button
              type="button"
              onClick={() => setViewMode('table')}
              className={`px-3 py-1 rounded-lg cursor-pointer ${viewMode === 'table' ? 'bg-white text-blue-700 font-bold shadow-xs' : 'text-slate-600'}`}
            >
              All Files ({filteredMaterials.length})
            </button>
          </div>
        </div>
      </div>

      {/* Main Content: Hierarchical Course -> Module -> Lesson Tree OR Flat List */}
      {loading ? (
        <div className="bg-white rounded-2xl p-12 text-center text-xs text-slate-400 border border-slate-200/80">
          <div className="w-6 h-6 border-2 border-blue-600 border-t-transparent rounded-full animate-spin mx-auto mb-2" />
          Loading learning materials…
        </div>
      ) : viewMode === 'tree' ? (
        <div className="space-y-4">
          {treeCourses.map((course) => {
            const cKey = `c-${course.id}`;
            const isCourseCollapsed = collapsedNodes[cKey];
            return (
              <div key={course.id} className="bg-white rounded-2xl border border-slate-200/80 shadow-xs overflow-hidden">
                <button
                  type="button"
                  onClick={() => toggleNode(cKey)}
                  className="w-full px-5 py-4 bg-slate-50/80 border-b border-slate-200/80 flex items-center justify-between gap-3 text-left cursor-pointer hover:bg-slate-100/60"
                >
                  <div className="flex items-center gap-3 min-w-0">
                    {isCourseCollapsed ? <ChevronRight className="w-4 h-4 text-slate-400" /> : <ChevronDown className="w-4 h-4 text-slate-500" />}
                    <FolderOpen className="w-5 h-5 text-blue-600 shrink-0" />
                    <div className="min-w-0">
                      <span className="font-heading font-bold text-sm text-slate-900 block truncate">
                        {course.course_code} — {course.title}
                      </span>
                    </div>
                  </div>
                  <span className="text-xs font-mono font-semibold text-slate-500 shrink-0">
                    {course.totalFiles} file{course.totalFiles === 1 ? '' : 's'}
                  </span>
                </button>

                {!isCourseCollapsed && (
                  <div className="p-4 space-y-3">
                    {/* Modules */}
                    {course.modules.map((mod, mIdx) => {
                      const mKey = `m-${mod.id}`;
                      const isModCollapsed = collapsedNodes[mKey];
                      return (
                        <div key={mod.id} className="border border-slate-200/80 rounded-xl overflow-hidden bg-slate-50/40">
                          <div className="px-4 py-2.5 bg-white border-b border-slate-100 flex items-center justify-between gap-2">
                            <button
                              type="button"
                              onClick={() => toggleNode(mKey)}
                              className="flex items-center gap-2 text-xs font-bold text-slate-800 cursor-pointer"
                            >
                              {isModCollapsed ? <ChevronRight className="w-3.5 h-3.5 text-slate-400" /> : <ChevronDown className="w-3.5 h-3.5 text-slate-400" />}
                              <Folder className="w-4 h-4 text-teal-600" />
                              <span>Module {mIdx + 1}: {mod.title}</span>
                            </button>
                            <button
                              type="button"
                              onClick={() => {
                                setTargetCourseId(String(course.id));
                                setTargetModuleId(String(mod.id));
                                setTargetLessonId('');
                                setUploadFiles([]);
                                setPreUploadPreviewUrl('');
                                setUploadModalOpen(true);
                              }}
                              className="text-[11px] font-semibold text-blue-600 hover:underline cursor-pointer"
                            >
                              + Upload here
                            </button>
                          </div>

                          {!isModCollapsed && (
                            <div className="p-3 space-y-3">
                              {mod.moduleLevelFiles.length > 0 && (
                                <div className="space-y-2">
                                  {mod.moduleLevelFiles.map(renderMaterialRow)}
                                </div>
                              )}

                              {/* Lessons inside module */}
                              {mod.lessons.map((les, lIdx) => (
                                <div key={les.id} className="pl-3 border-l-2 border-slate-200 space-y-2">
                                  <div className="flex items-center justify-between text-xs">
                                    <span className="font-semibold text-slate-700 flex items-center gap-1.5">
                                      <Folder className="w-3.5 h-3.5 text-amber-500" />
                                      Lesson {lIdx + 1}: {les.title}
                                      <span className="text-[10px] font-mono text-slate-400">({les.files.length})</span>
                                    </span>
                                    <button
                                      type="button"
                                      onClick={() => {
                                        setTargetCourseId(String(course.id));
                                        setTargetModuleId(String(mod.id));
                                        setTargetLessonId(String(les.id));
                                        setUploadFiles([]);
                                        setPreUploadPreviewUrl('');
                                        setUploadModalOpen(true);
                                      }}
                                      className="text-[11px] font-semibold text-teal-700 hover:underline cursor-pointer"
                                    >
                                      + Add to lesson
                                    </button>
                                  </div>
                                  {les.files.length === 0 ? (
                                    <p className="text-[11px] text-slate-400 italic pl-5">No materials attached to this lesson yet.</p>
                                  ) : (
                                    <div className="space-y-1.5 pl-2">{les.files.map(renderMaterialRow)}</div>
                                  )}
                                </div>
                              ))}
                            </div>
                          )}
                        </div>
                      );
                    })}

                    {/* Course-level uncategorized files */}
                    {course.generalFiles.length > 0 && (
                      <div className="space-y-2 pt-1">
                        <span className="text-[11px] font-bold text-slate-500">Course General Resources</span>
                        {course.generalFiles.map(renderMaterialRow)}
                      </div>
                    )}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      ) : (
        <div className="space-y-2">
          {filteredMaterials.length === 0 ? (
            <div className="bg-white rounded-2xl p-12 text-center text-slate-500 border border-slate-200/80">
              No materials match your filters.
            </div>
          ) : (
            filteredMaterials.map(renderMaterialRow)
          )}
        </div>
      )}

      {/* Upload Multiple Materials Modal with Live PDF Preview */}
      {uploadModalOpen && (
        <div className="fixed inset-0 bg-slate-900/60 backdrop-blur-xs flex items-center justify-center p-3 sm:p-5 z-50" role="dialog" aria-modal="true">
          <div className="bg-white rounded-2xl w-full max-w-4xl shadow-2xl border border-slate-200 flex flex-col max-h-[90vh] overflow-hidden">
            <div className="px-6 py-4 border-b border-slate-200 flex items-center justify-between">
              <div>
                <h3 className="font-heading font-bold text-base text-slate-900">Upload Learning Materials</h3>
                <p className="text-[11px] text-slate-500">
                  Organize files into Course → Module → Lesson folders and preview PDFs before publishing.
                </p>
              </div>
              <button type="button" onClick={() => setUploadModalOpen(false)} className="p-1.5 text-slate-400 hover:text-slate-700 rounded-lg cursor-pointer" aria-label="Close">
                <X className="w-5 h-5" />
              </button>
            </div>

            <form onSubmit={handleUploadMaterials} className="flex-1 overflow-y-auto p-6 grid grid-cols-1 lg:grid-cols-2 gap-6 text-xs">
              <div className="space-y-3.5">
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">Course *</label>
                  <select
                    value={targetCourseId}
                    onChange={(e) => {
                      setTargetCourseId(e.target.value);
                      setTargetModuleId('');
                      setTargetLessonId('');
                    }}
                    className="w-full px-3 py-2 bg-slate-50 border border-slate-200 rounded-xl font-semibold"
                  >
                    {courses.map((c) => (
                      <option key={c.id} value={c.id}>{c.course_code} — {c.title}</option>
                    ))}
                  </select>
                </div>

                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label className="block font-semibold text-slate-700 mb-1">Module (Optional)</label>
                    <select
                      value={targetModuleId}
                      onChange={(e) => {
                        setTargetModuleId(e.target.value);
                        setTargetLessonId('');
                      }}
                      className="w-full px-3 py-2 bg-slate-50 border border-slate-200 rounded-xl font-semibold"
                    >
                      <option value="">Course General</option>
                      {targetModules.map((m, idx) => (
                        <option key={m.id} value={m.id}>M{idx + 1}: {m.title}</option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <label className="block font-semibold text-slate-700 mb-1">Lesson (Optional)</label>
                    <select
                      value={targetLessonId}
                      disabled={!targetModuleId}
                      onChange={(e) => setTargetLessonId(e.target.value)}
                      className="w-full px-3 py-2 bg-slate-50 border border-slate-200 rounded-xl font-semibold disabled:opacity-50"
                    >
                      <option value="">Module Level</option>
                      {targetLessons.map((l, idx) => (
                        <option key={l.id} value={l.id}>L{idx + 1}: {l.title}</option>
                      ))}
                    </select>
                  </div>
                </div>

                <div>
                  <label className="block font-semibold text-slate-700 mb-1">Select Files (PDF, PPTX, DOCX, TXT, ZIP — multiple allowed)</label>
                  <label className="flex flex-col items-center justify-center gap-1.5 p-5 border-2 border-dashed border-slate-300 hover:border-blue-400 bg-slate-50 rounded-xl cursor-pointer text-center">
                    <Upload className="w-5 h-5 text-blue-600" />
                    <span className="font-semibold text-slate-800">
                      {uploadFiles.length > 0 ? `${uploadFiles.length} file${uploadFiles.length === 1 ? '' : 's'} selected` : 'Click to browse files'}
                    </span>
                    <span className="text-[11px] text-slate-400">Up to 10 files • Max 25 MB each</span>
                    <input type="file" multiple accept=".pdf,.pptx,.ppt,.docx,.doc,.txt,.md,.csv,.json,.zip" onChange={handleSelectUploadFiles} className="hidden" />
                  </label>
                  {uploadFiles.length > 0 && (
                    <ul className="mt-2 space-y-1 text-[11px] text-slate-600">
                      {uploadFiles.map((f, i) => (
                        <li key={i} className="flex items-center justify-between bg-slate-50 px-2.5 py-1 rounded border border-slate-200">
                          <span className="truncate">{f.name}</span>
                          <span className="font-mono text-slate-400 shrink-0 ml-2">{formatKb(f.size / 1024)}</span>
                        </li>
                      ))}
                    </ul>
                  )}
                </div>

                {uploadFiles.length <= 1 && (
                  <div>
                    <label className="block font-semibold text-slate-700 mb-1">Display Title</label>
                    <input
                      type="text"
                      value={title}
                      onChange={(e) => setTitle(e.target.value)}
                      placeholder="e.g. Week 2 Lecture Notes"
                      className="w-full px-3 py-2 bg-slate-50 border border-slate-200 rounded-xl"
                    />
                  </div>
                )}

                <div>
                  <label className="block font-semibold text-slate-700 mb-1">Description (Optional)</label>
                  <input
                    type="text"
                    value={description}
                    onChange={(e) => setDescription(e.target.value)}
                    placeholder="Brief description of this resource…"
                    className="w-full px-3 py-2 bg-slate-50 border border-slate-200 rounded-xl"
                  />
                </div>

                {uploadFiles.length === 0 && (
                  <div>
                    <label className="block font-semibold text-slate-700 mb-1">Or External Link URL</label>
                    <input
                      type="url"
                      value={externalUrl}
                      onChange={(e) => setExternalUrl(e.target.value)}
                      placeholder="https://…"
                      className="w-full px-3 py-2 bg-slate-50 border border-slate-200 rounded-xl font-mono text-[11px]"
                    />
                  </div>
                )}

                <div className="grid grid-cols-2 gap-3 pt-1">
                  <label className="flex items-center justify-between px-3 py-2 bg-slate-50 border border-slate-200 rounded-xl cursor-pointer">
                    <span className="font-semibold text-slate-700">Visible to students</span>
                    <input type="checkbox" checked={isVisible} onChange={(e) => setIsVisible(e.target.checked)} className="accent-teal-600" />
                  </label>
                  <label className="flex items-center justify-between px-3 py-2 bg-slate-50 border border-slate-200 rounded-xl cursor-pointer">
                    <span className="font-semibold text-slate-700">Allow download</span>
                    <input type="checkbox" checked={allowDownload} onChange={(e) => setAllowDownload(e.target.checked)} className="accent-blue-600" />
                  </label>
                </div>

                <div className="flex justify-end gap-2 pt-3 border-t border-slate-100">
                  <button type="button" onClick={() => setUploadModalOpen(false)} className="px-4 py-2 text-slate-600 font-semibold hover:bg-slate-100 rounded-xl cursor-pointer">
                    Cancel
                  </button>
                  <button type="submit" disabled={submitting} className="bg-blue-600 hover:bg-blue-700 disabled:opacity-50 text-white font-semibold px-5 py-2 rounded-xl cursor-pointer">
                    {submitting ? 'Uploading…' : 'Upload & Save'}
                  </button>
                </div>
              </div>

              {/* Pre-Upload PDF Preview Pane */}
              <div className="border border-slate-200 rounded-xl overflow-hidden bg-slate-50 flex flex-col min-h-[320px]">
                <div className="px-4 py-2.5 bg-white border-b border-slate-200 font-semibold text-slate-800 flex items-center gap-1.5">
                  <Eye className="w-4 h-4 text-teal-600" />
                  <span>Pre-Upload PDF Preview</span>
                </div>
                {preUploadPreviewUrl ? (
                  <iframe src={preUploadPreviewUrl} title="Pre-Upload PDF Preview" className="w-full flex-1 min-h-[300px] border-0 bg-white" />
                ) : (
                  <div className="flex-1 flex flex-col items-center justify-center p-6 text-center text-slate-400">
                    <FileText className="w-9 h-9 text-slate-300 mb-2" />
                    <p className="font-semibold text-slate-600">Select a PDF to preview before uploading</p>
                    <p className="text-[11px] mt-1">Verify document pages before making materials visible to students.</p>
                  </div>
                )}
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Rename / Move / Replace File Modal */}
      {editDoc && (
        <div className="fixed inset-0 bg-slate-900/50 backdrop-blur-xs flex items-center justify-center p-4 z-50" role="dialog" aria-modal="true">
          <div className="bg-white rounded-2xl w-full max-w-lg shadow-xl border border-slate-200 overflow-hidden">
            <div className="px-6 py-4 border-b border-slate-200 flex items-center justify-between">
              <h3 className="font-heading font-bold text-base text-slate-900">Edit / Replace Material</h3>
              <button type="button" onClick={() => setEditDoc(null)} className="p-1 text-slate-400 hover:text-slate-700 cursor-pointer" aria-label="Close">
                <X className="w-5 h-5" />
              </button>
            </div>
            <form onSubmit={handleSaveEdit} className="p-6 space-y-3.5 text-xs">
              <div>
                <label className="block font-semibold text-slate-700 mb-1">Material Title *</label>
                <input type="text" required value={editTitle} onChange={(e) => setEditTitle(e.target.value)} className="w-full px-3 py-2 bg-slate-50 border border-slate-200 rounded-xl" />
              </div>
              <div>
                <label className="block font-semibold text-slate-700 mb-1">Description</label>
                <input type="text" value={editDesc} onChange={(e) => setEditDesc(e.target.value)} className="w-full px-3 py-2 bg-slate-50 border border-slate-200 rounded-xl" />
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">Module Folder</label>
                  <select value={editModuleId} onChange={(e) => { setEditModuleId(e.target.value); setEditLessonId(''); }} className="w-full px-3 py-2 bg-slate-50 border border-slate-200 rounded-xl font-semibold">
                    <option value="">Course General</option>
                    {editModules.map((m, i) => <option key={m.id} value={m.id}>M{i + 1}: {m.title}</option>)}
                  </select>
                </div>
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">Lesson Folder</label>
                  <select value={editLessonId} disabled={!editModuleId} onChange={(e) => setEditLessonId(e.target.value)} className="w-full px-3 py-2 bg-slate-50 border border-slate-200 rounded-xl font-semibold disabled:opacity-50">
                    <option value="">Module Level</option>
                    {editLessons.map((l, i) => <option key={l.id} value={l.id}>L{i + 1}: {l.title}</option>)}
                  </select>
                </div>
              </div>
              <div>
                <label className="block font-semibold text-slate-700 mb-1">Replace Stored File (Optional)</label>
                <input type="file" onChange={(e) => setEditReplaceFile(e.target.files?.[0] || null)} className="w-full text-xs text-slate-600" />
              </div>
              <div className="flex justify-end gap-2 pt-3 border-t border-slate-100">
                <button type="button" onClick={() => setEditDoc(null)} className="px-4 py-2 text-slate-600 font-semibold hover:bg-slate-100 rounded-xl cursor-pointer">Cancel</button>
                <button type="submit" disabled={savingEdit} className="bg-blue-600 hover:bg-blue-700 text-white font-semibold px-5 py-2 rounded-xl cursor-pointer">
                  {savingEdit ? 'Saving…' : 'Save changes'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Full-screen Inline Preview Modal */}
      <PdfPreviewModal
        isOpen={Boolean(previewDoc)}
        onClose={() => setPreviewDoc(null)}
        title={previewDoc?.title}
        subtitle={`${previewDoc?.course_title || ''}${previewDoc?.module_title ? ` / ${previewDoc.module_title}` : ''}${previewDoc?.lesson_title ? ` / ${previewDoc.lesson_title}` : ''}`}
        previewUrl={previewDoc?.preview_url}
        downloadUrl={previewDoc?.download_url}
        fileType={previewDoc?.file_type}
        allowDownload={true}
      />
    </div>
  );
}
