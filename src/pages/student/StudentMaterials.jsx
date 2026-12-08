import React, { useState, useEffect, useMemo } from 'react';
import {
  Folder, FolderOpen, FolderTree, List, Download, FileText, Video,
  Link as LinkIcon, Search, Eye, Filter, ArrowUpDown, Clock,
  X, FileCode, Presentation, Lock, ChevronDown, ChevronRight, BookOpen, Layers
} from 'lucide-react';
import { formatPhDate } from '../../utils/dateUtils';
import PdfPreviewModal, { withAuthToken } from '../../components/common/PdfPreviewModal';

function formatFileSize(sizeInKb) {
  if (!sizeInKb || sizeInKb === 0) return '—';
  if (sizeInKb >= 1024) {
    return `${(sizeInKb / 1024).toFixed(1)} MB`;
  }
  return `${Math.round(sizeInKb)} KB`;
}

function getDocTypeMeta(type) {
  switch (type?.toLowerCase()) {
    case 'pdf':
      return {
        icon: FileText,
        color: 'text-rose-600',
        bg: 'bg-rose-50',
        badge: 'bg-rose-50 text-rose-700 border-rose-200/70',
        label: 'PDF'
      };
    case 'pptx':
    case 'ppt':
      return {
        icon: Presentation,
        color: 'text-amber-700',
        bg: 'bg-amber-50',
        badge: 'bg-amber-50 text-amber-800 border-amber-200/70',
        label: 'PPTX'
      };
    case 'doc':
    case 'docx':
    case 'text':
      return {
        icon: FileText,
        color: 'text-blue-600',
        bg: 'bg-blue-50',
        badge: 'bg-blue-50 text-blue-700 border-blue-200/70',
        label: 'DOC'
      };
    case 'video':
      return {
        icon: Video,
        color: 'text-indigo-600',
        bg: 'bg-indigo-50',
        badge: 'bg-indigo-50 text-indigo-700 border-indigo-200/70',
        label: 'VIDEO'
      };
    case 'code':
      return {
        icon: FileCode,
        color: 'text-emerald-600',
        bg: 'bg-emerald-50',
        badge: 'bg-emerald-50 text-emerald-700 border-emerald-200/70',
        label: 'CODE'
      };
    case 'link':
    default:
      return {
        icon: LinkIcon,
        color: 'text-slate-600',
        bg: 'bg-slate-100',
        badge: 'bg-slate-100 text-slate-700 border-slate-200',
        label: 'LINK'
      };
  }
}

export default function StudentMaterials({ setActivePage }) {
  const [materials, setMaterials] = useState([]);
  const [courses, setCourses] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);

  // View mode, filters, search, sort
  const [viewMode, setViewMode] = useState('tree'); // 'tree' | 'list'
  const [selectedCourseFilter, setSelectedCourseFilter] = useState('');
  const [selectedTypeFilter, setSelectedTypeFilter] = useState('all');
  const [searchQuery, setSearchQuery] = useState('');
  const [sortBy, setSortBy] = useState('latest');
  const [collapsedNodes, setCollapsedNodes] = useState({});

  // Preview Modal
  const [previewDoc, setPreviewDoc] = useState(null);

  useEffect(() => {
    let active = true;
    async function loadData() {
      setLoading(true);
      setError(null);
      try {
        const token = localStorage.getItem('learnspace_token');
        const headers = { Authorization: `Bearer ${token}` };
        const [matRes, cRes] = await Promise.all([
          fetch('/api/materials', { headers }),
          fetch('/api/courses?enrolledOnly=true', { headers })
        ]);
        if (!active) return;
        if (matRes.ok) setMaterials(await matRes.json());
        else setError('Could not load learning materials.');
        if (cRes.ok) setCourses(await cRes.json());
      } catch (err) {
        console.error('Failed to load materials data:', err);
        if (active) setError('Network error while loading learning materials.');
      } finally {
        if (active) setLoading(false);
      }
    }
    loadData();
    return () => { active = false; };
  }, []);

  const folderMetrics = useMemo(() => {
    const metrics = {};
    materials.forEach((m) => {
      const cId = String(m.course_id);
      if (!metrics[cId]) metrics[cId] = { count: 0, totalKb: 0 };
      metrics[cId].count += 1;
      metrics[cId].totalKb += Number(m.file_size || 0);
    });
    return metrics;
  }, [materials]);

  const filteredMaterials = useMemo(() => {
    const q = searchQuery.toLowerCase().trim();
    const result = materials.filter((m) => {
      const matchesCourse = !selectedCourseFilter || String(m.course_id) === String(selectedCourseFilter);
      const docType = (m.file_type || 'pdf').toLowerCase();
      const matchesType =
        selectedTypeFilter === 'all' ||
        docType === selectedTypeFilter ||
        (selectedTypeFilter === 'pptx' && (docType === 'pptx' || docType === 'ppt')) ||
        (selectedTypeFilter === 'doc' && (docType === 'doc' || docType === 'docx' || docType === 'text'));
      const matchesSearch =
        !q ||
        m.title.toLowerCase().includes(q) ||
        (m.description && m.description.toLowerCase().includes(q)) ||
        (m.course_title && m.course_title.toLowerCase().includes(q)) ||
        (m.module_title && m.module_title.toLowerCase().includes(q)) ||
        (m.lesson_title && m.lesson_title.toLowerCase().includes(q)) ||
        (m.original_filename && m.original_filename.toLowerCase().includes(q));
      return matchesCourse && matchesType && matchesSearch;
    });

    result.sort((a, b) => {
      if (sortBy === 'latest') return new Date(b.created_at) - new Date(a.created_at);
      if (sortBy === 'oldest') return new Date(a.created_at) - new Date(b.created_at);
      if (sortBy === 'name-asc') return a.title.localeCompare(b.title);
      if (sortBy === 'name-desc') return b.title.localeCompare(a.title);
      if (sortBy === 'size-desc') return (b.file_size || 0) - (a.file_size || 0);
      return 0;
    });

    return result;
  }, [materials, selectedCourseFilter, selectedTypeFilter, searchQuery, sortBy]);

  // Hierarchical Course -> Module -> Lesson tree derived from DB relational metadata
  const hierarchyTree = useMemo(() => {
    const courseMap = new Map();

    filteredMaterials.forEach((doc) => {
      const cKey = String(doc.course_id);
      if (!courseMap.has(cKey)) {
        courseMap.set(cKey, {
          id: doc.course_id,
          title: doc.course_title || 'Course',
          code: doc.course_code || '',
          totalFiles: 0,
          modules: new Map()
        });
      }
      const cNode = courseMap.get(cKey);
      cNode.totalFiles += 1;

      const mKey = doc.module_id ? String(doc.module_id) : 'general';
      if (!cNode.modules.has(mKey)) {
        cNode.modules.set(mKey, {
          id: doc.module_id || null,
          title: doc.module_title || 'Course-Wide Resources',
          position: doc.module_position ?? 999,
          lessons: new Map()
        });
      }
      const mNode = cNode.modules.get(mKey);

      const lKey = doc.lesson_id ? String(doc.lesson_id) : 'module-level';
      if (!mNode.lessons.has(lKey)) {
        mNode.lessons.set(lKey, {
          id: doc.lesson_id || null,
          title: doc.lesson_title || (doc.module_id ? 'Module Overview & References' : 'General Files'),
          position: doc.lesson_position ?? 999,
          files: []
        });
      }
      mNode.lessons.get(lKey).files.push(doc);
    });

    return Array.from(courseMap.values()).map((c) => ({
      ...c,
      modules: Array.from(c.modules.values())
        .sort((a, b) => a.position - b.position)
        .map((m) => ({
          ...m,
          lessons: Array.from(m.lessons.values()).sort((a, b) => a.position - b.position)
        }))
    }));
  }, [filteredMaterials]);

  const recentDocuments = useMemo(() => {
    return [...materials]
      .sort((a, b) => new Date(b.created_at) - new Date(a.created_at))
      .slice(0, 4);
  }, [materials]);

  const toggleNode = (key) => {
    setCollapsedNodes((prev) => ({ ...prev, [key]: !prev[key] }));
  };

  const renderMaterialActions = (doc) => {
    const canDownload = Boolean(doc.allow_download && doc.download_url);
    return (
      <div className="flex items-center justify-end gap-1.5 shrink-0">
        <button
          type="button"
          onClick={() => setPreviewDoc(doc)}
          className="inline-flex items-center gap-1 px-2.5 py-1.5 text-[11px] font-semibold text-blue-700 bg-blue-50 hover:bg-blue-100 rounded-lg transition-colors cursor-pointer"
        >
          <Eye className="w-3.5 h-3.5" />
          <span>Preview</span>
        </button>

        {canDownload ? (
          <a
            href={withAuthToken(doc.download_url)}
            download={doc.original_filename || undefined}
            target={doc.has_uploaded_file ? undefined : '_blank'}
            rel="noreferrer"
            className="inline-flex items-center gap-1 px-2.5 py-1.5 text-[11px] font-semibold text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-lg transition-colors cursor-pointer"
            title="Download material"
          >
            <Download className="w-3.5 h-3.5" />
            <span className="hidden sm:inline">Download</span>
          </a>
        ) : (
          <span
            className="inline-flex items-center gap-1 px-2 py-1.5 text-[10px] font-semibold text-slate-500 bg-slate-100 rounded-lg"
            title="Instructor disabled downloading for this file"
          >
            <Lock className="w-3 h-3" />
            <span>View only</span>
          </span>
        )}
      </div>
    );
  };

  return (
    <div className="space-y-6">
      {/* Page Header */}
      <div className="bg-white rounded-2xl p-6 border border-slate-200/80 shadow-xs">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div>
            <div className="flex items-center gap-2">
              <span className="text-[10px] uppercase font-bold tracking-wider text-blue-700 bg-blue-50 px-2.5 py-1 rounded-md">
                Learning Materials
              </span>
              <span className="text-[11px] text-slate-400 font-medium">
                Organized by Course, Module &amp; Lesson
              </span>
            </div>
            <h1 className="font-heading font-bold text-2xl text-slate-900 mt-2 tracking-tight">
              Course Materials Library
            </h1>
            <p className="text-xs text-slate-500 mt-1 max-w-2xl leading-relaxed">
              Preview PDF readings, slide decks, and study guides published to your enrolled classes directly inside LearnSpace.
            </p>
          </div>

          <div className="flex items-center gap-2.5 self-start sm:self-auto">
            <div className="text-xs font-semibold text-slate-600 bg-slate-50 px-3 py-2 rounded-xl border border-slate-200 tabular-nums">
              <span className="text-blue-700 font-bold">{materials.length}</span> Visible Materials
            </div>
            <div className="inline-flex bg-slate-100 p-1 rounded-xl border border-slate-200">
              <button
                type="button"
                onClick={() => setViewMode('tree')}
                className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold transition-colors cursor-pointer ${
                  viewMode === 'tree' ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-500 hover:text-slate-700'
                }`}
              >
                <FolderTree className="w-3.5 h-3.5" />
                <span>Folders</span>
              </button>
              <button
                type="button"
                onClick={() => setViewMode('list')}
                className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold transition-colors cursor-pointer ${
                  viewMode === 'list' ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-500 hover:text-slate-700'
                }`}
              >
                <List className="w-3.5 h-3.5" />
                <span>Table</span>
              </button>
            </div>
          </div>
        </div>
      </div>

      {error && (
        <div className="p-3.5 bg-rose-50 border border-rose-200 text-rose-800 rounded-xl text-xs font-medium">
          {error}
        </div>
      )}

      {/* Course Folder Quick Filter Cards */}
      {courses.length > 0 && (
        <div className="space-y-2.5">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2">
              <FolderOpen className="w-4 h-4 text-blue-600" />
              <h2 className="font-heading font-bold text-sm text-slate-900">Enrolled Course Folders</h2>
              <span className="text-[11px] text-slate-400">({courses.length})</span>
            </div>
            {selectedCourseFilter && (
              <button
                type="button"
                onClick={() => setSelectedCourseFilter('')}
                className="text-xs text-blue-600 hover:text-blue-700 font-semibold cursor-pointer"
              >
                Show all courses
              </button>
            )}
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
            {courses.map((course) => {
              const isSelected = String(selectedCourseFilter) === String(course.id);
              const metrics = folderMetrics[String(course.id)] || { count: 0, totalKb: 0 };
              return (
                <button
                  key={course.id}
                  type="button"
                  onClick={() => setSelectedCourseFilter(isSelected ? '' : String(course.id))}
                  className={`text-left bg-white rounded-xl p-4 border transition-all cursor-pointer ${
                    isSelected
                      ? 'border-blue-600 ring-2 ring-blue-500/20 bg-blue-50/30'
                      : 'border-slate-200/80 hover:border-slate-300'
                  }`}
                >
                  <div className="flex items-center justify-between gap-2 mb-2">
                    <div className={`p-2 rounded-lg ${isSelected ? 'bg-blue-600 text-white' : 'bg-blue-50 text-blue-600'}`}>
                      <Folder className="w-4 h-4" />
                    </div>
                    <span className="text-[10px] font-mono font-bold text-slate-500 bg-slate-100 px-2 py-0.5 rounded">
                      {course.course_code}
                    </span>
                  </div>
                  <p className="font-heading font-bold text-xs text-slate-900 truncate">{course.title}</p>
                  <div className="flex items-center justify-between text-[11px] text-slate-500 mt-2 pt-2 border-t border-slate-100 tabular-nums">
                    <span>{metrics.count} {metrics.count === 1 ? 'file' : 'files'}</span>
                    <span className="font-mono text-[10px] text-slate-400">{formatFileSize(metrics.totalKb)}</span>
                  </div>
                </button>
              );
            })}
          </div>
        </div>
      )}

      {/* Search & Filter Toolbar */}
      <div className="bg-white rounded-2xl p-4 border border-slate-200/80 shadow-xs flex flex-col lg:flex-row items-stretch lg:items-center justify-between gap-3">
        <div className="relative flex-1 min-w-[220px]">
          <Search className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            aria-label="Search learning materials"
            placeholder="Search by title, module, lesson, or filename..."
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            className="w-full pl-9 pr-8 py-2 text-xs bg-slate-50 border border-slate-200 rounded-xl focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500 text-slate-800"
          />
          {searchQuery && (
            <button
              type="button"
              onClick={() => setSearchQuery('')}
              aria-label="Clear search"
              className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600 cursor-pointer"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          <div className="flex items-center gap-1.5 bg-slate-50 border border-slate-200 rounded-xl px-2.5 py-1.5 text-xs">
            <Filter className="w-3.5 h-3.5 text-slate-400" />
            <select
              aria-label="Filter by course"
              value={selectedCourseFilter}
              onChange={(e) => setSelectedCourseFilter(e.target.value)}
              className="bg-transparent text-slate-800 font-semibold focus:outline-none cursor-pointer pr-1"
            >
              <option value="">All Enrolled Courses</option>
              {courses.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.course_code ? `${c.course_code} — ${c.title}` : c.title}
                </option>
              ))}
            </select>
          </div>

          <div className="flex items-center gap-1.5 bg-slate-50 border border-slate-200 rounded-xl px-2.5 py-1.5 text-xs">
            <select
              aria-label="Filter by format"
              value={selectedTypeFilter}
              onChange={(e) => setSelectedTypeFilter(e.target.value)}
              className="bg-transparent text-slate-800 font-semibold focus:outline-none cursor-pointer pr-1"
            >
              <option value="all">All Formats</option>
              <option value="pdf">PDF Documents</option>
              <option value="pptx">Presentations (.pptx)</option>
              <option value="doc">Word / Text Docs</option>
              <option value="link">Web References</option>
              <option value="video">Video Links</option>
            </select>
          </div>

          <div className="flex items-center gap-1.5 bg-slate-50 border border-slate-200 rounded-xl px-2.5 py-1.5 text-xs">
            <ArrowUpDown className="w-3.5 h-3.5 text-slate-400" />
            <select
              aria-label="Sort materials"
              value={sortBy}
              onChange={(e) => setSortBy(e.target.value)}
              className="bg-transparent text-slate-800 font-semibold focus:outline-none cursor-pointer pr-1"
            >
              <option value="latest">Newest First</option>
              <option value="oldest">Oldest First</option>
              <option value="name-asc">Name (A–Z)</option>
              <option value="name-desc">Name (Z–A)</option>
              <option value="size-desc">Largest Size</option>
            </select>
          </div>

          {(selectedCourseFilter || selectedTypeFilter !== 'all' || searchQuery) && (
            <button
              type="button"
              onClick={() => {
                setSelectedCourseFilter('');
                setSelectedTypeFilter('all');
                setSearchQuery('');
              }}
              className="text-xs text-blue-600 font-semibold hover:underline px-2 py-1 cursor-pointer"
            >
              Reset
            </button>
          )}
        </div>
      </div>

      {/* Recent Additions Strip */}
      {recentDocuments.length > 0 && !searchQuery && !selectedCourseFilter && selectedTypeFilter === 'all' && (
        <div className="space-y-2.5">
          <div className="flex items-center gap-2">
            <Clock className="w-4 h-4 text-slate-500" />
            <h2 className="font-heading font-bold text-sm text-slate-900">Recently Published</h2>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
            {recentDocuments.map((doc) => {
              const meta = getDocTypeMeta(doc.file_type);
              const DocIcon = meta.icon;
              return (
                <button
                  key={doc.id}
                  type="button"
                  onClick={() => setPreviewDoc(doc)}
                  className="text-left bg-white rounded-xl p-4 border border-slate-200/80 hover:border-blue-300 hover:shadow-xs transition-all cursor-pointer flex flex-col justify-between"
                >
                  <div className="flex items-start gap-3">
                    <div className={`p-2 rounded-lg ${meta.bg} ${meta.color} shrink-0`}>
                      <DocIcon className="w-4 h-4" />
                    </div>
                    <div className="min-w-0 flex-1">
                      <p className="font-heading font-bold text-xs text-slate-900 truncate">{doc.title}</p>
                      <p className="text-[11px] text-slate-500 truncate mt-0.5">
                        {doc.lesson_title || doc.module_title || doc.course_title}
                      </p>
                    </div>
                  </div>
                  <div className="flex items-center justify-between text-[10px] text-slate-400 mt-3 pt-2 border-t border-slate-100">
                    <span>{formatPhDate(doc.created_at)}</span>
                    <span className="font-mono">{formatFileSize(doc.file_size)}</span>
                  </div>
                </button>
              );
            })}
          </div>
        </div>
      )}

      {/* Main Content Area: Loading / Empty / Tree View / Table View */}
      {loading ? (
        <div className="bg-white rounded-2xl p-12 text-center text-xs text-slate-400 border border-slate-200/80">
          <div className="w-6 h-6 border-2 border-blue-600 border-t-transparent rounded-full animate-spin mx-auto mb-2" />
          Loading course materials...
        </div>
      ) : courses.length === 0 ? (
        <div className="bg-white rounded-2xl p-12 text-center border border-slate-200/80 space-y-3">
          <FolderOpen className="w-9 h-9 text-slate-300 mx-auto" />
          <p className="text-sm font-bold text-slate-800">You are not enrolled in any classes yet</p>
          <p className="text-xs text-slate-500 max-w-md mx-auto">
            Join a class with your instructor&apos;s class code to view course PDFs, presentations, and lesson references.
          </p>
          {setActivePage && (
            <button
              type="button"
              onClick={() => setActivePage('student-catalog')}
              className="mt-2 inline-flex items-center gap-1.5 px-4 py-2 bg-blue-600 hover:bg-blue-700 text-white text-xs font-semibold rounded-xl cursor-pointer"
            >
              Join Class with Code
            </button>
          )}
        </div>
      ) : filteredMaterials.length === 0 ? (
        <div className="bg-white rounded-2xl p-12 text-center border border-slate-200/80">
          <FileText className="w-8 h-8 text-slate-300 mx-auto mb-2" />
          <p className="text-sm font-semibold text-slate-800">No learning materials found</p>
          <p className="text-xs text-slate-500 mt-1">
            No visible materials match your current filter or search query.
          </p>
        </div>
      ) : viewMode === 'tree' ? (
        <div className="space-y-4">
          {hierarchyTree.map((courseNode) => {
            const cKey = `c-${courseNode.id}`;
            const isCourseCollapsed = Boolean(collapsedNodes[cKey]);
            return (
              <div key={courseNode.id} className="bg-white rounded-2xl border border-slate-200/80 shadow-xs overflow-hidden">
                <button
                  type="button"
                  onClick={() => toggleNode(cKey)}
                  className="w-full px-5 py-3.5 bg-slate-50/90 border-b border-slate-200/80 flex items-center justify-between gap-3 text-left cursor-pointer hover:bg-slate-100/70 transition-colors"
                >
                  <div className="flex items-center gap-2.5 min-w-0">
                    {isCourseCollapsed ? (
                      <ChevronRight className="w-4 h-4 text-slate-500 shrink-0" />
                    ) : (
                      <ChevronDown className="w-4 h-4 text-slate-500 shrink-0" />
                    )}
                    <FolderOpen className="w-4 h-4 text-blue-600 shrink-0" />
                    <span className="text-[10px] font-mono font-bold bg-blue-100 text-blue-800 px-2 py-0.5 rounded shrink-0">
                      {courseNode.code}
                    </span>
                    <span className="font-heading font-bold text-sm text-slate-900 truncate">
                      {courseNode.title}
                    </span>
                  </div>
                  <span className="text-xs font-semibold text-slate-500 shrink-0 tabular-nums">
                    {courseNode.totalFiles} {courseNode.totalFiles === 1 ? 'file' : 'files'}
                  </span>
                </button>

                {!isCourseCollapsed && (
                  <div className="divide-y divide-slate-100">
                    {courseNode.modules.map((modNode, mIdx) => {
                      const mKey = `m-${courseNode.id}-${modNode.id || 'gen'}`;
                      const isModCollapsed = Boolean(collapsedNodes[mKey]);
                      const modCount = modNode.lessons.reduce((sum, l) => sum + l.files.length, 0);

                      return (
                        <div key={`${courseNode.id}-${modNode.id || mIdx}`} className="bg-white">
                          <button
                            type="button"
                            onClick={() => toggleNode(mKey)}
                            className="w-full px-6 py-3 flex items-center justify-between gap-3 text-left hover:bg-slate-50/80 cursor-pointer"
                          >
                            <div className="flex items-center gap-2 min-w-0">
                              {isModCollapsed ? (
                                <ChevronRight className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                              ) : (
                                <ChevronDown className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                              )}
                              <Layers className="w-3.5 h-3.5 text-indigo-600 shrink-0" />
                              <span className="text-xs font-bold text-slate-800 truncate">{modNode.title}</span>
                            </div>
                            <span className="text-[11px] text-slate-400 font-medium shrink-0 tabular-nums">
                              {modCount} {modCount === 1 ? 'item' : 'items'}
                            </span>
                          </button>

                          {!isModCollapsed && (
                            <div className="pl-6 sm:pl-10 pr-4 pb-3 space-y-3">
                              {modNode.lessons.map((lesNode, lIdx) => (
                                <div key={`${mKey}-l-${lesNode.id || lIdx}`} className="border-l-2 border-slate-200 pl-4 space-y-2">
                                  <div className="flex items-center gap-1.5 text-[11px] font-bold text-slate-600 pt-1">
                                    <BookOpen className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                                    <span>{lesNode.title}</span>
                                  </div>

                                  <div className="space-y-1.5">
                                    {lesNode.files.map((doc) => {
                                      const meta = getDocTypeMeta(doc.file_type);
                                      const DocIcon = meta.icon;
                                      return (
                                        <div
                                          key={doc.id}
                                          className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 p-3 rounded-xl border border-slate-200/70 bg-slate-50/40 hover:bg-blue-50/30 hover:border-blue-200/80 transition-colors"
                                        >
                                          <div className="flex items-start gap-3 min-w-0">
                                            <div className={`p-2 rounded-lg ${meta.bg} ${meta.color} shrink-0 mt-0.5`}>
                                              <DocIcon className="w-4 h-4" />
                                            </div>
                                            <div className="min-w-0">
                                              <div className="flex items-center gap-2 flex-wrap">
                                                <button
                                                  type="button"
                                                  onClick={() => setPreviewDoc(doc)}
                                                  className="font-heading font-bold text-xs text-slate-900 hover:text-blue-700 hover:underline text-left cursor-pointer"
                                                >
                                                  {doc.title}
                                                </button>
                                                <span className={`text-[9px] font-mono uppercase font-bold px-1.5 py-0.5 rounded border ${meta.badge}`}>
                                                  {meta.label}
                                                </span>
                                              </div>
                                              {doc.description && (
                                                <p className="text-[11px] text-slate-500 mt-0.5 line-clamp-1">{doc.description}</p>
                                              )}
                                              <div className="flex items-center gap-3 text-[10px] text-slate-400 mt-1 tabular-nums">
                                                <span>{formatFileSize(doc.file_size)}</span>
                                                <span>Added {formatPhDate(doc.created_at)}</span>
                                                {doc.uploader_name && <span>By {doc.uploader_name}</span>}
                                              </div>
                                            </div>
                                          </div>

                                          {renderMaterialActions(doc)}
                                        </div>
                                      );
                                    })}
                                  </div>
                                </div>
                              ))}
                            </div>
                          )}
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      ) : (
        /* Flat Table View */
        <div className="bg-white rounded-2xl border border-slate-200/80 shadow-xs overflow-hidden">
          <div className="px-5 py-3.5 border-b border-slate-200/80 flex items-center justify-between text-xs">
            <span className="font-bold text-slate-900">All Visible Materials</span>
            <span className="text-slate-500 tabular-nums">
              Showing {filteredMaterials.length} of {materials.length}
            </span>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="bg-slate-50 border-b border-slate-200/80 text-[11px] font-bold text-slate-500 uppercase tracking-wider">
                  <th className="py-3 px-4">Document</th>
                  <th className="py-3 px-4">Course / Module / Lesson</th>
                  <th className="py-3 px-4">Date Added</th>
                  <th className="py-3 px-4 text-right">Size</th>
                  <th className="py-3 px-4 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 text-xs text-slate-700">
                {filteredMaterials.map((doc) => {
                  const meta = getDocTypeMeta(doc.file_type);
                  const DocIcon = meta.icon;
                  return (
                    <tr key={doc.id} className="hover:bg-slate-50/70 transition-colors">
                      <td className="py-3.5 px-4">
                        <div className="flex items-center gap-3">
                          <div className={`p-2 rounded-lg ${meta.bg} ${meta.color} shrink-0`}>
                            <DocIcon className="w-4 h-4" />
                          </div>
                          <div className="min-w-0 max-w-xs">
                            <div className="flex items-center gap-2">
                              <button
                                type="button"
                                onClick={() => setPreviewDoc(doc)}
                                className="font-heading font-bold text-xs text-slate-900 hover:text-blue-700 hover:underline truncate text-left cursor-pointer"
                              >
                                {doc.title}
                              </button>
                              <span className={`text-[9px] font-mono uppercase font-bold px-1.5 py-0.5 rounded border ${meta.badge}`}>
                                {meta.label}
                              </span>
                            </div>
                            {doc.description && (
                              <p className="text-[11px] text-slate-400 truncate mt-0.5">{doc.description}</p>
                            )}
                          </div>
                        </div>
                      </td>
                      <td className="py-3.5 px-4">
                        <p className="font-semibold text-slate-800 text-xs">{doc.course_title}</p>
                        <p className="text-[11px] text-slate-500">
                          {[doc.module_title, doc.lesson_title].filter(Boolean).join(' › ') || 'Course-Wide'}
                        </p>
                      </td>
                      <td className="py-3.5 px-4 text-slate-500 text-[11px] whitespace-nowrap">
                        {formatPhDate(doc.created_at)}
                      </td>
                      <td className="py-3.5 px-4 text-right font-mono text-[11px] text-slate-500 tabular-nums whitespace-nowrap">
                        {formatFileSize(doc.file_size)}
                      </td>
                      <td className="py-3.5 px-4 text-right">
                        {renderMaterialActions(doc)}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* Shared Authenticated Inline PDF / Material Preview Modal */}
      <PdfPreviewModal
        isOpen={Boolean(previewDoc)}
        onClose={() => setPreviewDoc(null)}
        title={previewDoc?.title}
        subtitle={
          previewDoc
            ? [
                previewDoc.course_title,
                previewDoc.module_title,
                previewDoc.lesson_title,
                formatFileSize(previewDoc.file_size)
              ]
                .filter(Boolean)
                .join(' • ')
            : ''
        }
        previewUrl={previewDoc?.preview_url}
        downloadUrl={previewDoc?.allow_download ? previewDoc?.download_url : null}
        fileType={previewDoc?.file_type || 'pdf'}
        allowDownload={Boolean(previewDoc?.allow_download)}
      />
    </div>
  );
}
