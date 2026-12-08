import React, { useState, useEffect, useCallback } from 'react';
import {
  Award, CheckCircle, Lock, Trophy, Flame, GraduationCap, BookOpen,
  TrendingUp, Upload, FileText, Sparkles, Share2, ShieldCheck, Loader2
} from 'lucide-react';
import CertificateModal from '../../components/common/CertificateModal';

const ICON_MAP = {
  Award,
  CheckCircle,
  Trophy,
  Flame,
  GraduationCap,
  BookOpen,
  TrendingUp,
  Upload,
  FileText,
  Sparkles
};

const COLOR_STYLES = {
  blue: { bg: 'bg-blue-50', text: 'text-blue-600', ring: 'ring-blue-200', bar: 'bg-blue-600' },
  teal: { bg: 'bg-teal-50', text: 'text-teal-600', ring: 'ring-teal-200', bar: 'bg-teal-600' },
  amber: { bg: 'bg-amber-50', text: 'text-amber-600', ring: 'ring-amber-200', bar: 'bg-amber-500' },
  indigo: { bg: 'bg-indigo-50', text: 'text-indigo-600', ring: 'ring-indigo-200', bar: 'bg-indigo-600' },
  emerald: { bg: 'bg-emerald-50', text: 'text-emerald-600', ring: 'ring-emerald-200', bar: 'bg-emerald-600' },
  sky: { bg: 'bg-sky-50', text: 'text-sky-600', ring: 'ring-sky-200', bar: 'bg-sky-600' },
  violet: { bg: 'bg-violet-50', text: 'text-violet-600', ring: 'ring-violet-200', bar: 'bg-violet-600' }
};

export default function StudentAchievements() {
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [filter, setFilter] = useState('all'); // 'all' | 'unlocked' | 'locked'
  const [selectedCert, setSelectedCert] = useState(null);
  const [isNewCert, setIsNewCert] = useState(false);

  const loadAchievements = useCallback(async () => {
    setLoading(true);
    try {
      const token = localStorage.getItem('learnspace_token');
      const res = await fetch('/api/achievements/my', {
        headers: { Authorization: `Bearer ${token}` }
      });
      if (res.ok) {
        const json = await res.json();
        setData(json);
        // Automatically pop up the newest unseen certificate if one was just unlocked!
        if (json.pendingPopups?.length > 0) {
          setSelectedCert(json.pendingPopups[0]);
          setIsNewCert(true);
        }
      }
    } catch (err) {
      console.error('Failed to load achievements:', err);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadAchievements();
  }, [loadAchievements]);

  const handleCloseCertificate = async () => {
    if (selectedCert && isNewCert) {
      try {
        const token = localStorage.getItem('learnspace_token');
        await fetch(`/api/achievements/${selectedCert.id}/ack`, {
          method: 'POST',
          headers: { Authorization: `Bearer ${token}` }
        });
      } catch {
        // Ignore ack error
      }
    }
    setSelectedCert(null);
    setIsNewCert(false);
  };

  const achievements = data?.achievements || [];
  const filtered = achievements.filter((a) => {
    if (filter === 'unlocked') return a.unlocked;
    if (filter === 'locked') return !a.unlocked;
    return true;
  });

  const earnedCount = data?.earnedCount || 0;
  const totalCount = data?.totalCount || 0;
  const totalPoints = data?.totalPoints || 0;
  const rank = data?.rank || { title: 'New Learner', tier: 1, nextPoints: 150 };

  return (
    <div className="space-y-6">
      {/* Header Banner */}
      <div className="bg-gradient-to-r from-slate-900 via-blue-950 to-indigo-900 rounded-2xl p-6 sm:p-8 text-white shadow-md flex flex-col md:flex-row md:items-center justify-between gap-6">
        <div className="space-y-2">
          <div className="inline-flex items-center gap-1.5 text-[10px] uppercase font-bold tracking-widest text-amber-300 bg-white/10 px-3 py-1 rounded-full">
            <Trophy className="w-3.5 h-3.5" />
            <span>Verified Credentials & Milestones</span>
          </div>
          <h1 className="font-heading font-bold text-2xl sm:text-3xl tracking-tight">
            Achievements & Certificates
          </h1>
          <p className="text-xs sm:text-sm text-blue-100/85 max-w-xl leading-relaxed">
            Every milestone you reach — completing lessons, submitting assignments, passing quizzes, and finishing courses — automatically unlocks a verified LearnSpace Certificate ready to download and share on Facebook, LinkedIn, X, and Instagram.
          </p>
        </div>

        {/* Scholar Rank & Points */}
        <div className="flex items-center gap-4 bg-white/10 backdrop-blur-xs border border-white/15 rounded-2xl p-4 shrink-0">
          <div className="w-12 h-12 rounded-2xl bg-amber-400/20 border border-amber-300/40 flex items-center justify-center text-amber-300">
            <Award className="w-6 h-6" />
          </div>
          <div>
            <p className="text-[10px] uppercase font-bold tracking-wider text-blue-200">
              Tier {rank.tier} • {rank.title}
            </p>
            <p className="font-heading font-bold text-2xl tabular-nums">
              {totalPoints} <span className="text-xs font-normal text-blue-200">pts</span>
            </p>
            <p className="text-[11px] text-blue-200/80">
              {earnedCount} of {totalCount} Certificates Earned
            </p>
          </div>
        </div>
      </div>

      {/* Live Progress Metrics Strip */}
      {data?.metrics && (
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-3.5">
          <div className="bg-white rounded-2xl border border-slate-100 p-4 shadow-xs">
            <p className="text-[10px] font-bold uppercase tracking-wider text-slate-400">Courses Enrolled</p>
            <p className="font-heading font-bold text-2xl text-slate-900 mt-1 tabular-nums">
              {data.metrics.courses_enrolled}
            </p>
            <p className="text-[11px] text-emerald-600 font-medium mt-0.5">
              {data.metrics.courses_completed} completed (100%)
            </p>
          </div>

          <div className="bg-white rounded-2xl border border-slate-100 p-4 shadow-xs">
            <p className="text-[10px] font-bold uppercase tracking-wider text-slate-400">Lessons Completed</p>
            <p className="font-heading font-bold text-2xl text-slate-900 mt-1 tabular-nums">
              {data.metrics.lessons_completed}
            </p>
            <p className="text-[11px] text-blue-600 font-medium mt-0.5">
              Best course: {data.metrics.max_course_progress}%
            </p>
          </div>

          <div className="bg-white rounded-2xl border border-slate-100 p-4 shadow-xs">
            <p className="text-[10px] font-bold uppercase tracking-wider text-slate-400">Assignments</p>
            <p className="font-heading font-bold text-2xl text-slate-900 mt-1 tabular-nums">
              {data.metrics.assignments_submitted}
            </p>
            <p className="text-[11px] text-indigo-600 font-medium mt-0.5">
              {data.metrics.high_grade_submissions} with 90%+ honors
            </p>
          </div>

          <div className="bg-white rounded-2xl border border-slate-100 p-4 shadow-xs">
            <p className="text-[10px] font-bold uppercase tracking-wider text-slate-400">Quizzes Passed</p>
            <p className="font-heading font-bold text-2xl text-slate-900 mt-1 tabular-nums">
              {data.metrics.quizzes_passed}
            </p>
            <p className="text-[11px] text-amber-600 font-medium mt-0.5">
              {data.metrics.perfect_quizzes} perfect 100% score
            </p>
          </div>
        </div>
      )}

      {/* Filter Bar */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2 text-xs font-semibold">
          {[
            { id: 'all', label: `All Milestones (${totalCount})` },
            { id: 'unlocked', label: `Earned Certificates (${earnedCount})` },
            { id: 'locked', label: `In Progress (${Math.max(0, totalCount - earnedCount)})` }
          ].map((tab) => (
            <button
              key={tab.id}
              type="button"
              onClick={() => setFilter(tab.id)}
              className={`px-3.5 py-2 rounded-xl transition-all cursor-pointer ${
                filter === tab.id
                  ? 'bg-blue-600 text-white shadow-xs'
                  : 'bg-white border border-slate-200 text-slate-600 hover:bg-slate-50'
              }`}
            >
              {tab.label}
            </button>
          ))}
        </div>

        {rank.nextPoints && (
          <span className="text-xs text-slate-500 font-medium">
            {rank.nextPoints - totalPoints} pts to next Scholar Tier
          </span>
        )}
      </div>

      {/* Achievements Grid */}
      {loading ? (
        <div className="bg-white rounded-2xl p-14 text-center text-xs text-slate-400 border border-slate-100">
          <Loader2 className="w-7 h-7 text-blue-600 animate-spin mx-auto mb-2" />
          Evaluating your live course progress and certificates...
        </div>
      ) : (
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-5">
          {filtered.map((ach) => {
            const Icon = ICON_MAP[ach.icon] || Award;
            const theme = COLOR_STYLES[ach.badge_color] || COLOR_STYLES.blue;
            return (
              <div
                key={ach.id}
                className={`bg-white rounded-2xl border p-5 shadow-sm flex flex-col justify-between transition-all ${
                  ach.unlocked
                    ? 'border-slate-200/90 hover:shadow-md hover:border-blue-300'
                    : 'border-slate-100 bg-slate-50/40'
                }`}
              >
                <div className="space-y-4">
                  <div className="flex items-start justify-between gap-3">
                    <div
                      className={`w-12 h-12 rounded-2xl flex items-center justify-center ring-4 ${
                        ach.unlocked
                          ? `${theme.bg} ${theme.text} ${theme.ring}`
                          : 'bg-slate-100 text-slate-400 ring-slate-100'
                      }`}
                    >
                      {ach.unlocked ? <Icon className="w-6 h-6" /> : <Lock className="w-5 h-5" />}
                    </div>

                    <span
                      className={`px-2.5 py-1 rounded-full text-[10px] font-bold uppercase tracking-wider ${
                        ach.unlocked
                          ? 'bg-emerald-50 text-emerald-700 border border-emerald-200'
                          : 'bg-slate-100 text-slate-500'
                      }`}
                    >
                      +{ach.points} pts
                    </span>
                  </div>

                  <div>
                    <h3 className="font-heading font-bold text-base text-slate-900">
                      {ach.name}
                    </h3>
                    <p className="text-xs text-slate-500 leading-relaxed mt-1">
                      {ach.description}
                    </p>
                  </div>

                  {/* Progress Indicator */}
                  {!ach.unlocked ? (
                    <div className="space-y-1.5 pt-1">
                      <div className="flex items-center justify-between text-[11px] font-semibold">
                        <span className="text-slate-500">Progress</span>
                        <span className="font-mono text-slate-700">
                          {ach.current_value} / {ach.target_value} ({ach.progress_pct}%)
                        </span>
                      </div>
                      <div className="w-full h-2 bg-slate-200/80 rounded-full overflow-hidden">
                        <div
                          className={`h-full rounded-full transition-all duration-500 ${theme.bar}`}
                          style={{ width: `${Math.max(4, ach.progress_pct)}%` }}
                        />
                      </div>
                    </div>
                  ) : (
                    <div className="p-2.5 rounded-xl bg-slate-50 border border-slate-100 flex items-center justify-between text-[11px]">
                      <span className="text-emerald-700 font-semibold flex items-center gap-1.5">
                        <ShieldCheck className="w-3.5 h-3.5" />
                        Certificate Issued
                      </span>
                      <span className="font-mono text-slate-500 text-[10px]">
                        {ach.certificate_code}
                      </span>
                    </div>
                  )}
                </div>

                {/* Action Footer */}
                <div className="pt-4 mt-4 border-t border-slate-100">
                  {ach.unlocked ? (
                    <button
                      type="button"
                      onClick={() => {
                        setSelectedCert(ach);
                        setIsNewCert(false);
                      }}
                      className="w-full py-2.5 px-4 rounded-xl bg-blue-600 hover:bg-blue-700 text-white text-xs font-semibold flex items-center justify-center gap-2 transition-colors cursor-pointer shadow-xs"
                    >
                      <Share2 className="w-3.5 h-3.5" />
                      <span>View Certificate & Share</span>
                    </button>
                  ) : (
                    <div className="flex items-center justify-center gap-1.5 py-2 text-[11px] font-semibold text-slate-400">
                      <Lock className="w-3.5 h-3.5" />
                      <span>Complete milestone to unlock certificate</span>
                    </div>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      )}

      {/* Certificate Pop-Up Modal with Social Sharing */}
      <CertificateModal
        isOpen={Boolean(selectedCert)}
        onClose={handleCloseCertificate}
        achievement={selectedCert}
        isNewUnlock={isNewCert}
      />
    </div>
  );
}
