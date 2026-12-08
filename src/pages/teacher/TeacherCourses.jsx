import React, { useState, useEffect, useCallback } from 'react';
import {
  BookMarked, Search, Plus, Users, Layers, ExternalLink, X, CheckCircle,
  Edit3, Upload, Image as ImageIcon, KeyRound, Copy, RefreshCw, Power,
  UserCheck, AlertCircle
} from 'lucide-react';

export default function TeacherCourses({ setActivePage, setSelectedCourseId }) {
  const [courses, setCourses] = useState([]);
  const [categories, setCategories] = useState([]);
  const [search, setSearch] = useState('');
  const [loading, setLoading] = useState(true);

  // Create / Edit Course Modal
  const [courseModalOpen, setCourseModalOpen] = useState(false);
  const [editingCourse, setEditingCourse] = useState(null);
  const [title, setTitle] = useState('');
  const [courseCode, setCourseCode] = useState('');
  const [subject, setSubject] = useState('');
  const [sectionName, setSectionName] = useState('Section A');
  const [categoryId, setCategoryId] = useState('');
  const [shortDescription, setShortDescription] = useState('');
  const [description, setDescription] = useState('');
  const [status, setStatus] = useState('published');
  const [coverImageUrl, setCoverImageUrl] = useState('');
  const [coverFile, setCoverFile] = useState(null);
  const [coverPreview, setCoverPreview] = useState('');
  const [submitting, setSubmitting] = useState(false);

  // Class Codes & Sections Modal
  const [codeModalCourse, setCodeModalCourse] = useState(null);
  const [codePanelData, setCodePanelData] = useState(null);
  const [loadingCodes, setLoadingCodes] = useState(false);
  const [newSecName, setNewSecName] = useState('');
  const [newSecSchedule, setNewSecSchedule] = useState('');
  const [copiedCode, setCopiedCode] = useState('');

  // Feedback banner
  const [toast, setToast] = useState(null);

  const showToast = (type, text) => {
    setToast({ type, text });
    setTimeout(() => setToast(null), 4000);
  };

  const loadData = useCallback(async () => {
    try {
      const token = localStorage.getItem('learnspace_token');
      const [coursesRes, catRes] = await Promise.all([
        fetch('/api/courses', { headers: { Authorization: `Bearer ${token}` } }),
        fetch('/api/categories', { headers: { Authorization: `Bearer ${token}` } })
      ]);

      if (coursesRes.ok) {
        setCourses(await coursesRes.json());
      }
      if (catRes.ok) {
        const catData = await catRes.json();
        setCategories(catData);
        if (catData.length > 0) {
          setCategoryId((prev) => prev || String(catData[0].id));
        }
      }
    } catch (err) {
      console.error(err);
      showToast('error', 'Could not load courses from the server.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadData();
  }, [loadData]);

  // Clean up object URL when coverPreview changes
  useEffect(() => {
    return () => {
      if (coverPreview && coverPreview.startsWith('blob:')) {
        URL.revokeObjectURL(coverPreview);
      }
    };
  }, [coverPreview]);

  const openCreateModal = () => {
    setEditingCourse(null);
    setTitle('');
    setCourseCode('');
    setSubject('');
    setSectionName('Section A');
    setCategoryId(categories[0] ? String(categories[0].id) : '1');
    setShortDescription('');
    setDescription('');
    setStatus('published');
    setCoverImageUrl('');
    setCoverFile(null);
    setCoverPreview('');
    setCourseModalOpen(true);
  };

  const openEditModal = (course) => {
    setEditingCourse(course);
    setTitle(course.title || '');
    setCourseCode(course.course_code || '');
    setSubject(course.subject || '');
    setSectionName(course.section_name || 'Section A');
    setCategoryId(course.category_id ? String(course.category_id) : (categories[0] ? String(categories[0].id) : '1'));
    setShortDescription(course.short_description || '');
    setDescription(course.description || '');
    setStatus(course.status || 'published');
    setCoverImageUrl(course.cover_image || '');
    setCoverFile(null);
    setCoverPreview(course.cover_image || '');
    setCourseModalOpen(true);
  };

  const handleImageFileSelect = (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    if (!['image/jpeg', 'image/png', 'image/webp', 'image/gif'].includes(file.type)) {
      showToast('error', 'Select a JPG, PNG, WebP, or GIF image (max 5 MB).');
      return;
    }
    if (file.size > 5 * 1024 * 1024) {
      showToast('error', 'Course cover image must be 5 MB or smaller.');
      return;
    }
    setCoverFile(file);
    setCoverPreview(URL.createObjectURL(file));
  };

  const handleSaveCourse = async (e) => {
    e.preventDefault();
    if (!title.trim()) {
      showToast('error', 'Course title is required.');
      return;
    }
    setSubmitting(true);
    try {
      const token = localStorage.getItem('learnspace_token');
      const formData = new FormData();
      formData.append('title', title.trim());
      formData.append('course_code', courseCode.trim() || `CRS-${Math.floor(1000 + Math.random() * 9000)}`);
      formData.append('subject', subject.trim());
      formData.append('section_name', sectionName.trim() || 'Section A');
      formData.append('category_id', categoryId || '1');
      formData.append('short_description', shortDescription.trim());
      formData.append('description', description.trim());
      formData.append('status', status);
      if (coverFile) {
        formData.append('coverImageFile', coverFile);
      } else if (coverImageUrl.trim()) {
        formData.append('cover_image', coverImageUrl.trim());
      }

      const url = editingCourse ? `/api/courses/${editingCourse.id}` : '/api/courses';
      const method = editingCourse ? 'PATCH' : 'POST';

      const res = await fetch(url, {
        method,
        headers: { Authorization: `Bearer ${token}` },
        body: formData
      });

      const data = await res.json();
      if (res.ok) {
        showToast(
          'success',
          editingCourse
            ? 'Course updated.'
            : `Course created. Class join code: ${data.class_code || 'generated'}`
        );
        setCourseModalOpen(false);
        loadData();
      } else {
        showToast('error', data.error || 'Failed to save course.');
      }
    } catch (err) {
      console.error(err);
      showToast('error', 'Network error while saving course.');
    } finally {
      setSubmitting(false);
    }
  };

  // Class Codes & Sections Panel Actions
  const loadClassCodePanel = async (course) => {
    setCodeModalCourse(course);
    setLoadingCodes(true);
    try {
      const token = localStorage.getItem('learnspace_token');
      const res = await fetch(`/api/class-codes/course/${course.id}`, {
        headers: { Authorization: `Bearer ${token}` }
      });
      if (res.ok) {
        setCodePanelData(await res.json());
      } else {
        const err = await res.json();
        showToast('error', err.error || 'Could not load class codes.');
      }
    } catch (err) {
      console.error(err);
    } finally {
      setLoadingCodes(false);
    }
  };

  const handleCopyCode = async (code) => {
    try {
      await navigator.clipboard.writeText(code);
      setCopiedCode(code);
      setTimeout(() => setCopiedCode(''), 2000);
    } catch {
      showToast('success', `Class code: ${code}`);
    }
  };

  const handleRegenerateCode = async (codeId) => {
    if (!confirm('Regenerate this class code? Students will need the new code to join.')) return;
    try {
      const token = localStorage.getItem('learnspace_token');
      const res = await fetch(`/api/class-codes/${codeId}/regenerate`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${token}` }
      });
      if (res.ok) {
        showToast('success', 'Class code regenerated.');
        loadClassCodePanel(codeModalCourse);
        loadData();
      }
    } catch (err) {
      console.error(err);
    }
  };

  const handleToggleCode = async (codeObj) => {
    try {
      const token = localStorage.getItem('learnspace_token');
      const res = await fetch(`/api/class-codes/${codeObj.id}/toggle`, {
        method: 'PATCH',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`
        },
        body: JSON.stringify({ is_active: !codeObj.is_active })
      });
      if (res.ok) {
        showToast('success', codeObj.is_active ? 'Class code disabled.' : 'Class code enabled.');
        loadClassCodePanel(codeModalCourse);
        loadData();
      }
    } catch (err) {
      console.error(err);
    }
  };

  const handleAddSection = async (e) => {
    e.preventDefault();
    if (!newSecName.trim() || !codeModalCourse) return;
    try {
      const token = localStorage.getItem('learnspace_token');
      const res = await fetch(`/api/class-codes/course/${codeModalCourse.id}/sections`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`
        },
        body: JSON.stringify({ name: newSecName.trim(), schedule: newSecSchedule.trim() || null })
      });
      const data = await res.json();
      if (res.ok) {
        showToast('success', `Section "${newSecName.trim()}" added with code ${data.classCode?.code}.`);
        setNewSecName('');
        setNewSecSchedule('');
        loadClassCodePanel(codeModalCourse);
        loadData();
      } else {
        showToast('error', data.error || 'Could not add section.');
      }
    } catch (err) {
      console.error(err);
    }
  };

  const filteredCourses = courses.filter((c) => {
    const q = search.toLowerCase();
    return (
      c.title.toLowerCase().includes(q) ||
      (c.course_code && c.course_code.toLowerCase().includes(q)) ||
      (c.subject && c.subject.toLowerCase().includes(q)) ||
      (c.section_name && c.section_name.toLowerCase().includes(q))
    );
  });

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="bg-white rounded-2xl p-6 border border-slate-200/80 shadow-xs flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h1 className="font-heading font-bold text-xl text-slate-900">My Courses</h1>
          <p className="text-xs text-slate-500 mt-1">
            Create and manage courses, upload cover images, organize sections, and share Google Classroom-style class codes.
          </p>
        </div>

        <button
          type="button"
          onClick={openCreateModal}
          className="bg-blue-600 hover:bg-blue-700 text-white text-xs font-semibold px-4 py-2.5 rounded-xl transition-colors flex items-center gap-1.5 cursor-pointer self-start sm:self-auto"
        >
          <Plus className="w-4 h-4" />
          <span>Create course</span>
        </button>
      </div>

      {/* Toast Notification */}
      {toast && (
        <div
          role="status"
          aria-live="polite"
          className={`p-3.5 rounded-xl text-xs flex items-center justify-between gap-2 border ${
            toast.type === 'error'
              ? 'bg-rose-50 border-rose-200 text-rose-800'
              : 'bg-emerald-50 border-emerald-200 text-emerald-800'
          }`}
        >
          <div className="flex items-center gap-2">
            {toast.type === 'error' ? <AlertCircle className="w-4 h-4 shrink-0" /> : <CheckCircle className="w-4 h-4 shrink-0" />}
            <span className="font-medium">{toast.text}</span>
          </div>
          <button type="button" onClick={() => setToast(null)} className="cursor-pointer" aria-label="Dismiss notification">
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {/* Search Bar */}
      <div className="bg-white rounded-2xl p-4 border border-slate-200/80 shadow-xs flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div className="relative w-full sm:w-96">
          <Search className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            placeholder="Search by title, code, subject, or section…"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            className="w-full pl-9 pr-4 py-2 text-xs bg-slate-50 border border-slate-200 rounded-xl focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500/30 focus-visible:border-blue-500"
          />
        </div>
        <span className="text-xs text-slate-500 font-medium tabular-nums">
          {filteredCourses.length} course{filteredCourses.length === 1 ? '' : 's'}
        </span>
      </div>

      {/* Course Cards Grid */}
      {loading ? (
        <div className="bg-white rounded-2xl p-12 text-center text-xs text-slate-400 border border-slate-200/80">
          <div className="w-6 h-6 border-2 border-blue-600 border-t-transparent rounded-full animate-spin mx-auto mb-2" />
          Loading courses…
        </div>
      ) : filteredCourses.length === 0 ? (
        <div className="bg-white rounded-2xl p-12 text-center text-slate-500 border border-slate-200/80 space-y-2">
          <BookMarked className="w-8 h-8 text-slate-300 mx-auto" />
          <p className="text-sm font-semibold text-slate-800">No courses match your search</p>
          <p className="text-xs text-slate-500">Create a new course to start organizing modules, lessons, and class codes.</p>
          <button
            type="button"
            onClick={openCreateModal}
            className="mt-2 inline-flex items-center gap-1.5 bg-blue-600 hover:bg-blue-700 text-white text-xs font-semibold px-4 py-2 rounded-xl cursor-pointer"
          >
            <Plus className="w-3.5 h-3.5" />
            <span>Create course</span>
          </button>
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-5">
          {filteredCourses.map((c) => (
            <div key={c.id} className="bg-white rounded-2xl border border-slate-200/80 shadow-xs overflow-hidden flex flex-col justify-between hover:border-slate-300 transition-colors">
              <div>
                <div className="h-44 w-full relative overflow-hidden bg-slate-100">
                  <img
                    src={c.cover_image || 'https://images.unsplash.com/photo-1516321318423-f06f85e504b3?w=600'}
                    alt={c.title}
                    className="w-full h-full object-cover"
                    loading="lazy"
                  />
                  <div className="absolute top-3 left-3 flex items-center gap-1.5">
                    <span className="bg-white/95 px-2.5 py-1 rounded-lg text-[10px] font-mono font-bold text-slate-800 shadow-xs">
                      {c.course_code}
                    </span>
                    {c.status === 'draft' && (
                      <span className="bg-amber-100 text-amber-900 px-2 py-1 rounded-lg text-[10px] font-bold">
                        Draft
                      </span>
                    )}
                  </div>
                  <button
                    type="button"
                    onClick={() => openEditModal(c)}
                    className="absolute top-3 right-3 p-2 bg-white/95 hover:bg-white text-slate-700 hover:text-blue-600 rounded-lg shadow-xs transition-colors cursor-pointer"
                    aria-label={`Edit ${c.title}`}
                    title="Edit course details & cover image"
                  >
                    <Edit3 className="w-3.5 h-3.5" />
                  </button>
                </div>

                <div className="p-5 space-y-3">
                  <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
                    {c.subject && (
                      <span className="px-2 py-0.5 rounded-md bg-teal-50 text-teal-800 font-semibold border border-teal-200/70">
                        {c.subject}
                      </span>
                    )}
                    <span className="px-2 py-0.5 rounded-md bg-slate-100 text-slate-700 font-medium">
                      {c.section_name || 'Section A'}
                    </span>
                  </div>

                  <div>
                    <h3 className="font-heading font-bold text-base text-slate-900 line-clamp-1">
                      {c.title}
                    </h3>
                    <p className="text-xs text-slate-500 line-clamp-2 mt-1 leading-relaxed">
                      {c.short_description || c.description || 'Structured curriculum with modules, lessons, and assessments.'}
                    </p>
                  </div>

                  {/* Quick Class Code Strip */}
                  {c.active_class_code && (
                    <div className="flex items-center justify-between bg-slate-50 border border-slate-200/80 rounded-xl px-3 py-2">
                      <div className="flex items-center gap-2 min-w-0">
                        <KeyRound className="w-3.5 h-3.5 text-teal-600 shrink-0" />
                        <span className="text-[11px] text-slate-500">Class Code:</span>
                        <span className="font-mono font-bold text-xs text-slate-900 tracking-wide">
                          {c.active_class_code}
                        </span>
                      </div>
                      <button
                        type="button"
                        onClick={() => handleCopyCode(c.active_class_code)}
                        className="text-[11px] font-semibold text-blue-600 hover:text-blue-700 flex items-center gap-1 cursor-pointer shrink-0"
                      >
                        <Copy className="w-3 h-3" />
                        <span>{copiedCode === c.active_class_code ? 'Copied' : 'Copy'}</span>
                      </button>
                    </div>
                  )}

                  <div className="flex items-center gap-4 pt-2 text-xs text-slate-500 border-t border-slate-100 tabular-nums">
                    <span className="flex items-center gap-1.5">
                      <Users className="w-3.5 h-3.5 text-blue-600" />
                      {c.enrolled_count || 0} students
                    </span>
                    <span className="flex items-center gap-1.5">
                      <Layers className="w-3.5 h-3.5 text-teal-600" />
                      {c.module_count || 0} modules
                    </span>
                  </div>
                </div>
              </div>

              <div className="p-5 pt-0 grid grid-cols-2 gap-2">
                <button
                  type="button"
                  onClick={() => loadClassCodePanel(c)}
                  className="bg-slate-50 hover:bg-slate-100 text-slate-700 text-xs font-semibold py-2.5 px-3 rounded-xl transition-colors flex items-center justify-center gap-1.5 cursor-pointer border border-slate-200"
                >
                  <KeyRound className="w-3.5 h-3.5 text-teal-600" />
                  <span>Class Codes</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    if (setSelectedCourseId) setSelectedCourseId(c.id);
                    setActivePage('teacher-workspace');
                  }}
                  className="bg-blue-600 hover:bg-blue-700 text-white text-xs font-semibold py-2.5 px-3 rounded-xl transition-colors flex items-center justify-center gap-1.5 cursor-pointer"
                >
                  <span>Workspace</span>
                  <ExternalLink className="w-3.5 h-3.5" />
                </button>
              </div>
            </div>
          ))}
        </div>
      )}

      {/* Create / Edit Course Modal */}
      {courseModalOpen && (
        <div className="fixed inset-0 bg-slate-900/50 backdrop-blur-xs flex items-center justify-center p-4 z-50" role="dialog" aria-modal="true">
          <div className="bg-white rounded-2xl w-full max-w-2xl shadow-xl border border-slate-200 flex flex-col max-h-[90vh] overflow-hidden">
            <div className="px-6 py-4 border-b border-slate-100 flex items-center justify-between">
              <div>
                <h3 className="font-heading font-bold text-base text-slate-900">
                  {editingCourse ? 'Edit Course' : 'Create New Course'}
                </h3>
                <p className="text-[11px] text-slate-500">
                  {editingCourse
                    ? 'Update course information or replace the cover image.'
                    : 'A unique class enrollment code and default grading categories will be created automatically.'}
                </p>
              </div>
              <button type="button" onClick={() => setCourseModalOpen(false)} className="p-1.5 text-slate-400 hover:text-slate-700 rounded-lg cursor-pointer" aria-label="Close modal">
                <X className="w-5 h-5" />
              </button>
            </div>

            <form onSubmit={handleSaveCourse} className="p-6 overflow-y-auto space-y-4 text-xs">
              {/* Cover Image Upload & Preview */}
              <div className="space-y-2">
                <label className="block font-semibold text-slate-700">Course Cover Image</label>
                <div className="grid grid-cols-1 sm:grid-cols-5 gap-4 items-center">
                  <div className="sm:col-span-2 h-28 rounded-xl border border-slate-200 bg-slate-50 overflow-hidden flex items-center justify-center">
                    {coverPreview || coverImageUrl ? (
                      <img
                        src={coverPreview || coverImageUrl}
                        alt="Course thumbnail preview"
                        className="w-full h-full object-cover"
                      />
                    ) : (
                      <div className="text-center text-slate-400 p-3">
                        <ImageIcon className="w-6 h-6 mx-auto mb-1" />
                        <span className="text-[11px]">No image selected</span>
                      </div>
                    )}
                  </div>
                  <div className="sm:col-span-3 space-y-2">
                    <label className="flex items-center justify-center gap-2 px-4 py-2.5 border border-dashed border-blue-300 bg-blue-50/50 hover:bg-blue-50 text-blue-700 font-semibold rounded-xl cursor-pointer transition-colors">
                      <Upload className="w-4 h-4" />
                      <span>{coverFile ? `Selected: ${coverFile.name}` : (editingCourse ? 'Replace cover image (JPG, PNG, WebP)' : 'Upload cover image (JPG, PNG, WebP)')}</span>
                      <input
                        type="file"
                        accept="image/jpeg,image/png,image/webp,image/gif"
                        onChange={handleImageFileSelect}
                        className="hidden"
                      />
                    </label>
                    <input
                      type="url"
                      value={coverFile ? '' : coverImageUrl}
                      disabled={Boolean(coverFile)}
                      onChange={(e) => {
                        setCoverImageUrl(e.target.value);
                        setCoverPreview(e.target.value);
                      }}
                      placeholder="Or paste an external image URL (optional)…"
                      className="w-full px-3 py-2 bg-slate-50 border border-slate-200 rounded-xl text-[11px] font-mono disabled:opacity-50"
                    />
                    {coverFile && (
                      <button
                        type="button"
                        onClick={() => {
                          setCoverFile(null);
                          setCoverPreview(editingCourse?.cover_image || coverImageUrl);
                        }}
                        className="text-[11px] text-rose-600 hover:underline font-semibold cursor-pointer"
                      >
                        Cancel uploaded image
                      </button>
                    )}
                  </div>
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div className="sm:col-span-2">
                  <label className="block font-semibold text-slate-700 mb-1">Course Title *</label>
                  <input
                    type="text"
                    required
                    value={title}
                    onChange={(e) => setTitle(e.target.value)}
                    placeholder="e.g. Modern Web Systems & API Architecture"
                    className="w-full px-3 py-2 bg-slate-50 border border-slate-200 rounded-xl"
                  />
                </div>
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">Course Code</label>
                  <input
                    type="text"
                    value={courseCode}
                    onChange={(e) => setCourseCode(e.target.value)}
                    placeholder="CS-301"
                    spellCheck={false}
                    className="w-full px-3 py-2 bg-slate-50 border border-slate-200 rounded-xl font-mono"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">Subject *</label>
                  <input
                    type="text"
                    required
                    value={subject}
                    onChange={(e) => setSubject(e.target.value)}
                    placeholder="e.g. Computer Science"
                    className="w-full px-3 py-2 bg-slate-50 border border-slate-200 rounded-xl"
                  />
                </div>
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">Assigned Section *</label>
                  <input
                    type="text"
                    required
                    value={sectionName}
                    onChange={(e) => setSectionName(e.target.value)}
                    placeholder="e.g. BSCS-3A"
                    className="w-full px-3 py-2 bg-slate-50 border border-slate-200 rounded-xl"
                  />
                </div>
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">Category</label>
                  <select
                    value={categoryId}
                    onChange={(e) => setCategoryId(e.target.value)}
                    className="w-full px-3 py-2 bg-slate-50 border border-slate-200 rounded-xl font-semibold"
                  >
                    {categories.map((cat) => (
                      <option key={cat.id} value={cat.id}>{cat.name}</option>
                    ))}
                  </select>
                </div>
              </div>

              <div>
                <label className="block font-semibold text-slate-700 mb-1">Short Summary</label>
                <input
                  type="text"
                  value={shortDescription}
                  onChange={(e) => setShortDescription(e.target.value)}
                  placeholder="Concise overview shown on course cards…"
                  className="w-full px-3 py-2 bg-slate-50 border border-slate-200 rounded-xl"
                />
              </div>

              <div>
                <label className="block font-semibold text-slate-700 mb-1">Course Description</label>
                <textarea
                  rows={3}
                  value={description}
                  onChange={(e) => setDescription(e.target.value)}
                  placeholder="Detailed syllabus overview, expectations, and prerequisites…"
                  className="w-full px-3 py-2 bg-slate-50 border border-slate-200 rounded-xl"
                />
              </div>

              <div className="flex items-center justify-between pt-3 border-t border-slate-100">
                <div className="flex items-center gap-2">
                  <label className="font-semibold text-slate-600">Status:</label>
                  <select
                    value={status}
                    onChange={(e) => setStatus(e.target.value)}
                    className="px-2.5 py-1.5 bg-slate-50 border border-slate-200 rounded-lg font-semibold"
                  >
                    <option value="published">Published</option>
                    <option value="draft">Draft</option>
                  </select>
                </div>

                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => setCourseModalOpen(false)}
                    className="px-4 py-2 text-slate-600 font-semibold hover:bg-slate-100 rounded-xl cursor-pointer"
                  >
                    Cancel
                  </button>
                  <button
                    type="submit"
                    disabled={submitting}
                    className="bg-blue-600 hover:bg-blue-700 disabled:opacity-50 text-white font-semibold px-5 py-2 rounded-xl cursor-pointer"
                  >
                    {submitting ? 'Saving…' : (editingCourse ? 'Save changes' : 'Create course')}
                  </button>
                </div>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Class Codes, Sections & Enrolled Roster Modal */}
      {codeModalCourse && (
        <div className="fixed inset-0 bg-slate-900/50 backdrop-blur-xs flex items-center justify-center p-4 z-50" role="dialog" aria-modal="true">
          <div className="bg-white rounded-2xl w-full max-w-2xl shadow-xl border border-slate-200 flex flex-col max-h-[88vh] overflow-hidden">
            <div className="px-6 py-4 border-b border-slate-100 flex items-center justify-between">
              <div>
                <h3 className="font-heading font-bold text-base text-slate-900">
                  Class Codes & Sections — {codeModalCourse.title}
                </h3>
                <p className="text-[11px] text-slate-500">
                  Share an active class code with students so they can join the exact course and section.
                </p>
              </div>
              <button
                type="button"
                onClick={() => { setCodeModalCourse(null); setCodePanelData(null); }}
                className="p-1.5 text-slate-400 hover:text-slate-700 rounded-lg cursor-pointer"
                aria-label="Close class codes modal"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="p-6 overflow-y-auto space-y-5 text-xs">
              {loadingCodes || !codePanelData ? (
                <div className="py-10 text-center text-slate-400">
                  <div className="w-6 h-6 border-2 border-blue-600 border-t-transparent rounded-full animate-spin mx-auto mb-2" />
                  Loading class codes…
                </div>
              ) : (
                <>
                  {/* Active Class Codes List */}
                  <div className="space-y-2.5">
                    <h4 className="font-heading font-bold text-xs text-slate-800">Class Enrollment Codes</h4>
                    {codePanelData.codes.map((cc) => (
                      <div key={cc.id} className="p-3.5 rounded-xl border border-slate-200 bg-slate-50/70 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                        <div className="space-y-1">
                          <div className="flex items-center gap-2">
                            <span className="font-mono font-bold text-base text-slate-900 tracking-wider bg-white px-2.5 py-0.5 rounded-lg border border-slate-200">
                              {cc.code}
                            </span>
                            <span className={`px-2 py-0.5 rounded-full text-[10px] font-bold ${
                              cc.is_active ? 'bg-emerald-50 text-emerald-700 border border-emerald-200' : 'bg-slate-200 text-slate-600'
                            }`}>
                              {cc.is_active ? 'Active' : 'Disabled'}
                            </span>
                          </div>
                          <p className="text-[11px] text-slate-500">
                            Section: <strong className="text-slate-700">{cc.section_name || codeModalCourse.section_name || 'Section A'}</strong> • Used {cc.usage_count || 0} time{cc.usage_count === 1 ? '' : 's'}
                          </p>
                        </div>

                        <div className="flex items-center gap-1.5">
                          <button
                            type="button"
                            onClick={() => handleCopyCode(cc.code)}
                            className="px-2.5 py-1.5 rounded-lg bg-white border border-slate-200 hover:border-blue-400 text-slate-700 hover:text-blue-700 font-semibold flex items-center gap-1 cursor-pointer"
                          >
                            <Copy className="w-3.5 h-3.5" />
                            <span>{copiedCode === cc.code ? 'Copied' : 'Copy'}</span>
                          </button>
                          <button
                            type="button"
                            onClick={() => handleRegenerateCode(cc.id)}
                            className="px-2.5 py-1.5 rounded-lg bg-white border border-slate-200 hover:border-amber-400 text-slate-700 hover:text-amber-700 font-semibold flex items-center gap-1 cursor-pointer"
                            title="Generate a fresh code"
                          >
                            <RefreshCw className="w-3.5 h-3.5" />
                            <span>Regenerate</span>
                          </button>
                          <button
                            type="button"
                            onClick={() => handleToggleCode(cc)}
                            className={`px-2.5 py-1.5 rounded-lg border font-semibold flex items-center gap-1 cursor-pointer ${
                              cc.is_active
                                ? 'bg-white border-rose-200 text-rose-700 hover:bg-rose-50'
                                : 'bg-emerald-600 border-emerald-600 text-white hover:bg-emerald-700'
                            }`}
                          >
                            <Power className="w-3.5 h-3.5" />
                            <span>{cc.is_active ? 'Disable' : 'Enable'}</span>
                          </button>
                        </div>
                      </div>
                    ))}
                  </div>

                  {/* Create New Section + Class Code */}
                  <form onSubmit={handleAddSection} className="p-4 rounded-xl border border-slate-200 bg-white space-y-3">
                    <h4 className="font-heading font-bold text-xs text-slate-800">Add Section & Generate Code</h4>
                    <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                      <input
                        type="text"
                        required
                        value={newSecName}
                        onChange={(e) => setNewSecName(e.target.value)}
                        placeholder="Section name (e.g. BSIT-3B)…"
                        className="px-3 py-2 bg-slate-50 border border-slate-200 rounded-xl"
                      />
                      <input
                        type="text"
                        value={newSecSchedule}
                        onChange={(e) => setNewSecSchedule(e.target.value)}
                        placeholder="Schedule (e.g. MWF 10:00 AM)…"
                        className="px-3 py-2 bg-slate-50 border border-slate-200 rounded-xl"
                      />
                      <button
                        type="submit"
                        className="bg-blue-600 hover:bg-blue-700 text-white font-semibold px-4 py-2 rounded-xl flex items-center justify-center gap-1.5 cursor-pointer"
                      >
                        <Plus className="w-3.5 h-3.5" />
                        <span>Add section</span>
                      </button>
                    </div>
                  </form>

                  {/* Enrolled Students List */}
                  <div className="space-y-2">
                    <div className="flex items-center justify-between">
                      <h4 className="font-heading font-bold text-xs text-slate-800 flex items-center gap-1.5">
                        <UserCheck className="w-4 h-4 text-teal-600" />
                        <span>Enrolled Students ({codePanelData.students.length})</span>
                      </h4>
                    </div>
                    {codePanelData.students.length === 0 ? (
                      <p className="text-slate-400 text-xs py-4 text-center border border-dashed border-slate-200 rounded-xl">
                        No students enrolled yet. Share a class code above to invite students.
                      </p>
                    ) : (
                      <div className="border border-slate-200 rounded-xl divide-y divide-slate-100 max-h-56 overflow-y-auto">
                        {codePanelData.students.map((stu) => (
                          <div key={stu.enrollment_id} className="p-3 flex items-center justify-between gap-3">
                            <div className="min-w-0">
                              <p className="font-semibold text-slate-900 truncate">{stu.name}</p>
                              <p className="text-[11px] text-slate-500 font-mono truncate">{stu.email}</p>
                            </div>
                            <div className="flex items-center gap-2 shrink-0">
                              <span className="px-2 py-0.5 rounded-md bg-slate-100 text-slate-700 text-[10px] font-semibold">
                                {stu.section_name || 'Section A'}
                              </span>
                              {stu.joined_via_code && (
                                <span className="px-2 py-0.5 rounded-md bg-teal-50 text-teal-800 font-mono text-[10px]">
                                  {stu.joined_via_code}
                                </span>
                              )}
                            </div>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                </>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
