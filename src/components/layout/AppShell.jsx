import React, { useState, useEffect, useCallback } from 'react';
import {
  GraduationCap, Bell, MessageSquare, MessageCircle,
  LayoutDashboard, BookMarked, FolderGit2, Users, Star,
  Sparkles, Settings, Menu, X, CheckCircle,
  Award, FileText, ChevronRight, LogOut,
  Layers, CheckSquare, Calendar, BarChart2, ShieldAlert,
  Search, Trophy, BookOpen, Flame, TrendingUp, Upload
} from 'lucide-react';
import { useAuth } from '../../context/AuthContext';
import { useRealtime } from '../../context/RealtimeContext';
import BadgeShield from '../common/BadgeShield';
import BrandLogo from '../common/BrandLogo';
import GlobalSearchModal from '../common/GlobalSearchModal';
import { getPhNow } from '../../utils/dateUtils';

const BADGE_ICONS = {
  GraduationCap,
  Award,
  FileText,
  Trophy,
  BookOpen,
  Flame,
  TrendingUp,
  Upload,
  CheckCircle,
  Sparkles
};

const BADGE_VARIANTS = {
  blue: 'blue',
  amber: 'yellow',
  teal: 'teal',
  emerald: 'teal',
  indigo: 'blue',
  sky: 'blue',
  violet: 'yellow'
};

export default function AppShell({ activePage, setActivePage, children }) {
  const { currentUser, logout } = useAuth();
  const { unreadMessagesCount, notificationPulse } = useRealtime();
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [notifDropdown, setNotifDropdown] = useState(false);
  const [searchModalOpen, setSearchModalOpen] = useState(false);
  const [phClock, setPhClock] = useState(() => getPhNow().timeStr);

  // Live notifications & student earned badges
  const [notifications, setNotifications] = useState([]);
  const [earnedBadges, setEarnedBadges] = useState([]);

  const role = currentUser?.role || 'teacher';

  // Live Philippine Standard Time ticker
  useEffect(() => {
    const timer = setInterval(() => {
      setPhClock(getPhNow().timeStr);
    }, 1000);
    return () => clearInterval(timer);
  }, []);

  // Load real in-app notifications from MariaDB
  const loadNotifications = useCallback(async () => {
    const token = localStorage.getItem('learnspace_token');
    if (!token) return;
    try {
      const res = await fetch('/api/notifications', {
        headers: { Authorization: `Bearer ${token}` }
      });
      if (res.ok) {
        setNotifications(await res.json());
      }
    } catch {
      // ignore transient error
    }
  }, []);

  useEffect(() => {
    if (currentUser?.id) {
      loadNotifications();
    }
  }, [currentUser?.id, notificationPulse, loadNotifications]);

  // Load real earned student badges for sidebar mini-showcase
  useEffect(() => {
    if (role !== 'student' || !currentUser?.id) return;
    const token = localStorage.getItem('learnspace_token');
    if (!token) return;
    fetch('/api/achievements/my', {
      headers: { Authorization: `Bearer ${token}` }
    })
      .then((r) => (r.ok ? r.json() : null))
      .then((data) => {
        if (data?.achievements) {
          setEarnedBadges(data.achievements.filter((a) => a.unlocked).slice(0, 4));
        }
      })
      .catch(() => {});
  }, [role, currentUser?.id, notificationPulse]);

  const handleMarkNotifRead = async (id) => {
    const token = localStorage.getItem('learnspace_token');
    if (!token) return;
    try {
      const res = await fetch(`/api/notifications/${id}/read`, {
        method: 'PATCH',
        headers: { Authorization: `Bearer ${token}` }
      });
      if (res.ok) {
        setNotifications((prev) =>
          prev.map((n) => (n.id === id ? { ...n, read_at: new Date().toISOString() } : n))
        );
      }
    } catch {
      // ignore
    }
  };

  const handleMarkAllNotifsRead = async () => {
    const token = localStorage.getItem('learnspace_token');
    if (!token) return;
    try {
      const res = await fetch('/api/notifications/read-all', {
        method: 'PATCH',
        headers: { Authorization: `Bearer ${token}` }
      });
      if (res.ok) {
        const now = new Date().toISOString();
        setNotifications((prev) => prev.map((n) => ({ ...n, read_at: n.read_at || now })));
      }
    } catch {
      // ignore
    }
  };

  // Global Command+K / Ctrl+K shortcut listener
  useEffect(() => {
    const handleKeyDown = (e) => {
      if ((e.metaKey || e.ctrlKey) && e.key === 'k') {
        e.preventDefault();
        setSearchModalOpen(true);
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, []);

  const unreadNotifsCount = notifications.filter((n) => !n.read_at).length;

  // Navigation Items per Role
  const getNavItems = () => {
    if (role === 'admin') {
      return [
        { id: 'admin-dashboard', label: 'Dashboard', icon: LayoutDashboard },
        { id: 'admin-users', label: 'User Management', icon: Users },
        { id: 'admin-students', label: 'Student Management', icon: GraduationCap },
        { id: 'admin-teachers', label: 'Teacher Management', icon: Award },
        { id: 'admin-courses', label: 'Course Management', icon: BookMarked },
        { id: 'admin-categories', label: 'Course Categories', icon: Layers },
        { id: 'admin-enrollments', label: 'Enrollment Management', icon: CheckSquare },
        { id: 'admin-announcements', label: 'Announcements', icon: Bell },
        { id: 'admin-reports', label: 'Reports & Analytics', icon: BarChart2 },
        { id: 'admin-settings', label: 'System Settings', icon: Settings },
        { id: 'admin-audit', label: 'Audit Logs', icon: ShieldAlert }
      ];
    }
    if (role === 'student') {
      return [
        { id: 'student-dashboard', label: 'Dashboard', icon: LayoutDashboard },
        { id: 'student-catalog', label: 'Course Catalog', icon: BookMarked },
        { id: 'student-courses', label: 'My Courses', icon: GraduationCap },
        { id: 'student-materials', label: 'Learning Materials', icon: FolderGit2 },
        { id: 'student-assignments', label: 'Assignments', icon: FileText },
        { id: 'student-quizzes', label: 'Quizzes', icon: Award },
        { id: 'student-grades', label: 'Grades & Feedback', icon: Star },
        { id: 'student-progress', label: 'Learning Progress', icon: CheckSquare },
        { id: 'student-messages', label: 'Messages', icon: MessageCircle, badge: unreadMessagesCount },
        { id: 'student-calendar', label: 'Calendar', icon: Calendar },
        { id: 'student-announcements', label: 'Announcements', icon: Bell },
        { id: 'student-notifications', label: 'Notifications', icon: Bell, badge: unreadNotifsCount },
        { id: 'student-achievements', label: 'Achievements', icon: Sparkles },
        { id: 'student-profile', label: 'Profile', icon: Settings }
      ];
    }
    // Teacher
    return [
      { id: 'teacher-dashboard', label: 'Dashboard', icon: LayoutDashboard },
      { id: 'teacher-courses', label: 'My Courses', icon: BookMarked },
      { id: 'teacher-workspace', label: 'Course Workspace', icon: Layers },
      { id: 'teacher-modules', label: 'Module Management', icon: FolderGit2 },
      { id: 'teacher-lessons', label: 'Lesson Management', icon: FileText },
      { id: 'teacher-materials', label: 'Learning Materials', icon: FolderGit2 },
      { id: 'teacher-roster', label: 'Student Roster', icon: Users },
      { id: 'teacher-assignments', label: 'Assignment Management', icon: FileText },
      { id: 'teacher-submissions', label: 'Submission Management', icon: CheckSquare },
      { id: 'teacher-quizzes', label: 'Quiz Management', icon: Award },
      { id: 'teacher-gradebook', label: 'Gradebook', icon: Star },
      { id: 'teacher-messages', label: 'Messages', icon: MessageCircle, badge: unreadMessagesCount },
      { id: 'teacher-announcements', label: 'Announcements', icon: Bell },
      { id: 'teacher-discussions', label: 'Discussions', icon: MessageSquare },
      { id: 'teacher-analytics', label: 'Course Analytics', icon: BarChart2 }
    ];
  };

  const navItems = getNavItems();
  const activeItem = navItems.find((item) => item.id === activePage);
  const activePageLabel = activeItem ? activeItem.label : 'Overview';

  return (
    <div className="w-full min-h-screen bg-[#F0F4FA] flex flex-col font-sans selection:bg-blue-200">
      {/* FULL-WIDTH TOPBAR NAVIGATION */}
      <header className="w-full bg-white border-b border-slate-200/80 px-4 sm:px-6 py-2.5 flex items-center justify-between gap-4 sticky top-0 z-40">
        {/* Brand & Breadcrumb */}
        <div className="flex items-center gap-3">
          <button
            onClick={() => setMobileMenuOpen(!mobileMenuOpen)}
            className="md:hidden p-1.5 text-slate-600 hover:bg-slate-100 rounded-lg"
            aria-label="Toggle Navigation"
          >
            {mobileMenuOpen ? <X className="w-5 h-5" /> : <Menu className="w-5 h-5" />}
          </button>

          <BrandLogo
            variant="dark"
            className="h-8.5"
            interactive
            onClick={() =>
              setActivePage(
                role === 'admin' ? 'admin-dashboard' : role === 'student' ? 'student-dashboard' : 'teacher-dashboard'
              )
            }
          />

          <div className="hidden sm:flex items-center gap-2 pl-3 border-l border-slate-200/80 text-xs">
            <span className="text-slate-400">/</span>
            <span className="text-slate-600 font-medium truncate max-w-[180px] sm:max-w-none">
              {activePageLabel}
            </span>
          </div>
        </div>

        {/* Interactive Quick Search Trigger */}
        <div
          onClick={() => setSearchModalOpen(true)}
          className="hidden md:flex items-center relative w-60 xl:w-72 cursor-pointer group"
          role="button"
          tabIndex={0}
          onKeyDown={(e) => {
            if (e.key === 'Enter' || e.key === ' ') setSearchModalOpen(true);
          }}
        >
          <Search className="w-3.5 h-3.5 text-slate-400 group-hover:text-blue-500 absolute left-3 pointer-events-none transition-colors" />
          <input
            type="text"
            readOnly
            placeholder="Search coursework... ⌘K"
            className="w-full pl-8.5 pr-3 py-1.5 bg-slate-50 hover:bg-slate-100/90 border border-slate-200/80 rounded-xl text-xs text-slate-600 placeholder-slate-400 transition-colors cursor-pointer select-none focus:outline-none"
          />
        </div>

        {/* Right Topbar Actions */}
        <div className="flex items-center gap-2 sm:gap-2.5">
          {role === 'teacher' && (
            <div
              className="hidden lg:flex items-center gap-1.5 px-2.5 py-1 bg-slate-50 border border-slate-200/80 rounded-xl text-xs font-mono text-slate-700 select-none"
              title="Philippine Standard Time (PST / PHT • UTC+8)"
            >
              <span className="relative flex h-2 w-2">
                <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-emerald-400 opacity-75"></span>
                <span className="relative inline-flex rounded-full h-2 w-2 bg-emerald-500"></span>
              </span>
              <span className="text-[10px] font-sans font-bold text-slate-400 uppercase">PHT</span>
              <span className="font-bold text-slate-800">{phClock}</span>
            </div>
          )}

          {/* Mobile Quick Search Button */}
          <button
            onClick={() => setSearchModalOpen(true)}
            className="md:hidden p-2 text-slate-500 hover:text-slate-800 hover:bg-slate-50 rounded-lg transition-colors cursor-pointer"
            aria-label="Search"
          >
            <Search className="w-4 h-4" />
          </button>

          {/* Real-time Messenger Shortcut (Student & Teacher) */}
          {role !== 'admin' && (
            <button
              onClick={() => setActivePage(role === 'teacher' ? 'teacher-messages' : 'student-messages')}
              className={`relative flex items-center gap-1.5 text-xs font-semibold px-2.5 py-1.5 rounded-lg transition-colors cursor-pointer ${
                activePage === 'student-messages' || activePage === 'teacher-messages'
                  ? 'bg-blue-50 text-[#0084FF]'
                  : 'text-slate-600 hover:text-[#0084FF] hover:bg-slate-50'
              }`}
              title="Open Messenger"
            >
              <MessageCircle className="w-4 h-4" />
              <span className="hidden sm:inline">Messages</span>
              {unreadMessagesCount > 0 && (
                <span className="min-w-[18px] h-[18px] px-1 rounded-full bg-[#0084FF] text-white text-[10px] font-bold flex items-center justify-center">
                  {unreadMessagesCount > 99 ? '99+' : unreadMessagesCount}
                </span>
              )}
            </button>
          )}

          {/* Live Notifications Bell Dropdown */}
          <div className="relative">
            <button
              onClick={() => {
                setNotifDropdown(!notifDropdown);
                if (!notifDropdown) loadNotifications();
              }}
              className="relative p-2 text-slate-500 hover:text-slate-800 hover:bg-slate-50 rounded-lg transition-colors cursor-pointer"
              aria-label="Notifications"
            >
              <Bell className="w-4 h-4" />
              {unreadNotifsCount > 0 && (
                <span className="absolute -top-0.5 -right-0.5 min-w-[16px] h-4 px-1 bg-blue-600 text-white text-[9px] font-bold rounded-full flex items-center justify-center ring-2 ring-white">
                  {unreadNotifsCount > 9 ? '9+' : unreadNotifsCount}
                </span>
              )}
            </button>

            {notifDropdown && (
              <div className="absolute right-0 mt-2 w-80 sm:w-96 bg-white rounded-2xl shadow-xl border border-slate-200/80 p-4 z-50 animate-in fade-in zoom-in-95">
                <div className="flex items-center justify-between pb-2.5 mb-2.5 border-b border-slate-100">
                  <span className="font-heading text-xs font-bold text-slate-900">
                    Notifications ({unreadNotifsCount} unread)
                  </span>
                  {unreadNotifsCount > 0 && (
                    <button
                      type="button"
                      onClick={handleMarkAllNotifsRead}
                      className="text-[11px] text-blue-600 hover:underline font-semibold cursor-pointer"
                    >
                      Mark all read
                    </button>
                  )}
                </div>

                {notifications.length === 0 ? (
                  <p className="text-xs text-slate-400 text-center py-6">
                    You're all caught up — no notifications yet.
                  </p>
                ) : (
                  <div className="space-y-2 max-h-72 overflow-y-auto pr-1 text-xs">
                    {notifications.slice(0, 6).map((n) => {
                      const isRead = Boolean(n.read_at);
                      return (
                        <div
                          key={n.id}
                          onClick={() => {
                            if (!isRead) handleMarkNotifRead(n.id);
                          }}
                          className={`p-2.5 rounded-xl transition-colors cursor-pointer ${
                            isRead ? 'bg-slate-50/70 text-slate-600' : 'bg-blue-50/70 border border-blue-100 text-slate-900'
                          }`}
                        >
                          <div className="flex items-center justify-between gap-2">
                            <p className="font-semibold truncate">{n.title}</p>
                            {!isRead && <span className="w-2 h-2 rounded-full bg-blue-600 shrink-0" />}
                          </div>
                          <p className="text-slate-500 text-[11px] mt-0.5 line-clamp-2">
                            {n.message || n.body}
                          </p>
                        </div>
                      );
                    })}
                  </div>
                )}

                {role === 'student' && (
                  <button
                    type="button"
                    onClick={() => {
                      setNotifDropdown(false);
                      setActivePage('student-notifications');
                    }}
                    className="w-full mt-3 pt-2.5 border-t border-slate-100 text-center text-xs font-semibold text-blue-600 hover:underline cursor-pointer"
                  >
                    Open Notifications Center
                  </button>
                )}
              </div>
            )}
          </div>

          {/* User Profile & Logout */}
          <div className="flex items-center gap-2 pl-2 border-l border-slate-200/80">
            <img
              src={currentUser?.avatar_url || currentUser?.avatarUrl || 'https://images.unsplash.com/photo-1507003211169-0a1dd7228f2d?w=150'}
              alt={currentUser?.first_name || currentUser?.firstName}
              className="w-8 h-8 rounded-full object-cover ring-1 ring-slate-200"
            />
            <div className="hidden sm:block text-left pr-1">
              <p className="text-xs font-semibold text-slate-800 leading-tight">
                {currentUser?.first_name || currentUser?.firstName}{' '}
                {(currentUser?.last_name || currentUser?.lastName)?.[0]}.
              </p>
              <p className="text-[10px] text-slate-400 leading-tight capitalize">{role}</p>
            </div>
            <button
              onClick={logout}
              title="Logout"
              className="p-1.5 text-slate-400 hover:text-rose-600 hover:bg-rose-50 rounded-lg transition-colors cursor-pointer"
            >
              <LogOut className="w-4 h-4" />
            </button>
          </div>
        </div>
      </header>

      {/* BODY WORKSPACE */}
      <div className="w-full flex-1 flex overflow-hidden">
        {/* LEFT SIDEBAR */}
        <aside
          className={`
          w-64 lg:w-72 bg-white border-r border-slate-200 p-5 flex flex-col justify-between shrink-0 overflow-y-auto z-30
          ${mobileMenuOpen ? 'fixed inset-y-0 left-0 pt-16' : 'hidden md:flex'}
        `}
        >
          <div className="space-y-5">
            {/* Profile Mini-Card */}
            <div className="flex items-start gap-3">
              <div className="relative">
                <img
                  src={currentUser?.avatar_url || currentUser?.avatarUrl || 'https://images.unsplash.com/photo-1507003211169-0a1dd7228f2d?w=150'}
                  alt="Avatar"
                  className="w-12 h-12 rounded-full object-cover ring-2 ring-slate-100"
                />
                <span className="absolute bottom-0 right-0 w-3 h-3 bg-emerald-500 border-2 border-white rounded-full"></span>
              </div>
              <div className="flex-1 min-w-0">
                <h4 className="font-heading font-semibold text-slate-800 text-sm truncate">
                  {currentUser?.first_name || currentUser?.firstName} {currentUser?.last_name || currentUser?.lastName}
                </h4>
                <p className="text-[11px] text-slate-400 truncate">
                  {currentUser?.location || 'LearnSpace Campus • PHT'}
                </p>
              </div>
            </div>

            {/* Role & Status Row */}
            <div className="flex items-center justify-between text-xs pt-1 border-t border-slate-100">
              <div>
                <span className="text-slate-400 text-[10px] block font-medium">Role Identity:</span>
                <span className="font-bold text-slate-800 text-xs">
                  {role === 'teacher' ? 'Faculty Instructor' : role === 'student' ? 'Student Scholar' : 'Administrator'}
                </span>
              </div>
              <span className="px-2 py-0.5 rounded-full text-[10px] font-bold uppercase bg-blue-50 text-blue-700 border border-blue-200/60">
                Active
              </span>
            </div>

            {/* Live Student Badges Showcase */}
            {role === 'student' && (
              <div className="pt-1">
                <div className="flex items-center justify-between mb-2">
                  <span className="text-[11px] font-semibold text-slate-700">
                    My Badges ({earnedBadges.length}):
                  </span>
                  <button
                    onClick={() => setActivePage('student-achievements')}
                    className="text-[10px] text-blue-600 font-semibold hover:underline cursor-pointer"
                  >
                    View all
                  </button>
                </div>
                {earnedBadges.length > 0 ? (
                  <div className="flex items-center gap-2">
                    {earnedBadges.map((b) => (
                      <button
                        key={b.id}
                        type="button"
                        onClick={() => setActivePage('student-achievements')}
                        className="cursor-pointer hover:scale-105 transition-transform"
                        title={`${b.name} (+${b.points} pts)`}
                      >
                        <BadgeShield
                          variant={BADGE_VARIANTS[b.badge_color] || 'blue'}
                          icon={BADGE_ICONS[b.icon] || Award}
                          title={b.name}
                        />
                      </button>
                    ))}
                  </div>
                ) : (
                  <p className="text-[11px] text-slate-400">
                    Complete a lesson or quiz to earn your first certificate!
                  </p>
                )}
              </div>
            )}

            {/* Section Header */}
            <div className="pt-2">
              <span className="text-[11px] font-bold uppercase tracking-wider text-slate-400">
                {role === 'admin' ? 'Administration' : role === 'student' ? 'Student Portal' : 'Faculty Portal'}
              </span>
            </div>

            {/* Navigation Items */}
            <nav className="space-y-1">
              {navItems.map((item) => {
                const Icon = item.icon;
                const isActive = activePage === item.id;
                return (
                  <button
                    key={item.id}
                    onClick={() => {
                      setActivePage(item.id);
                      setMobileMenuOpen(false);
                    }}
                    className={`
                      w-full flex items-center justify-between px-3 py-2 rounded-xl text-xs font-semibold transition-all cursor-pointer
                      ${isActive
                        ? 'bg-blue-50 text-blue-600 font-bold shadow-xs'
                        : 'text-slate-600 hover:bg-slate-50 hover:text-slate-900'}
                    `}
                  >
                    <div className="flex items-center gap-2.5 min-w-0">
                      <Icon className={`w-4 h-4 shrink-0 ${isActive ? 'text-blue-600' : 'text-slate-400'}`} />
                      <span className="truncate">{item.label}</span>
                    </div>
                    <div className="flex items-center gap-1.5 shrink-0">
                      {item.badge > 0 && (
                        <span className="min-w-[18px] h-[18px] px-1 rounded-full bg-[#0084FF] text-white text-[10px] font-bold flex items-center justify-center">
                          {item.badge > 99 ? '99+' : item.badge}
                        </span>
                      )}
                      <ChevronRight className={`w-3.5 h-3.5 ${isActive ? 'text-blue-500' : 'text-slate-300'}`} />
                    </div>
                  </button>
                );
              })}
            </nav>
          </div>

          {/* Bottom Version Indicator */}
          <div className="pt-4 border-t border-slate-100 flex items-center justify-between text-[11px] text-slate-400">
            <span>LearnSpace LMS</span>
            <span className="font-mono text-[10px] text-slate-300">v3.0</span>
          </div>
        </aside>

        {/* MAIN FULL-WIDTH WORKSPACE CANVAS */}
        <main className="flex-1 bg-[#F0F4FA] p-4 sm:p-6 lg:p-8 overflow-y-auto">
          {children}
        </main>
      </div>

      {/* GLOBAL COMMAND PALETTE SEARCH MODAL (⌘K / Ctrl+K) */}
      <GlobalSearchModal
        isOpen={searchModalOpen}
        onClose={() => setSearchModalOpen(false)}
        onNavigate={setActivePage}
        role={role}
      />
    </div>
  );
}
