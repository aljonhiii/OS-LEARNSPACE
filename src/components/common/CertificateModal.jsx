import React, { useState } from 'react';
import {
  X, Award, Download, Printer, Share2, Check, Copy,
  Sparkles, ShieldCheck, ExternalLink, Calendar, BadgeCheck
} from 'lucide-react';

function wrapCanvasText(ctx, text, maxWidth) {
  const words = String(text || '').split(/\s+/).filter(Boolean);
  const lines = [];
  let line = '';
  for (const w of words) {
    const test = line ? `${line} ${w}` : w;
    if (ctx.measureText(test).width > maxWidth && line) {
      lines.push(line);
      line = w;
    } else {
      line = test;
    }
  }
  if (line) lines.push(line);
  return lines;
}

/**
 * Generates a crisp 1600x1130 high-resolution PNG certificate via HTML5 Canvas
 * for offline saving, Instagram Stories/Feed, and portfolio sharing.
 */
function renderCertificateToPngDataUrl(cert) {
  const width = 1600;
  const height = 1130;
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');

  // Ivory parchment background with subtle warm radial gradient
  const bg = ctx.createLinearGradient(0, 0, width, height);
  bg.addColorStop(0, '#FFFDF7');
  bg.addColorStop(0.5, '#FFFFFF');
  bg.addColorStop(1, '#F8FAFC');
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, width, height);

  // Corner decorative navy triangles
  ctx.fillStyle = '#0F172A';
  ctx.beginPath();
  ctx.moveTo(0, 0);
  ctx.lineTo(185, 0);
  ctx.lineTo(0, 185);
  ctx.closePath();
  ctx.fill();

  ctx.beginPath();
  ctx.moveTo(width, height);
  ctx.lineTo(width - 185, height);
  ctx.lineTo(width, height - 185);
  ctx.closePath();
  ctx.fill();

  // Outer Navy Frame & Inner Gold Accent Frame
  ctx.strokeStyle = '#0F172A';
  ctx.lineWidth = 10;
  ctx.strokeRect(42, 42, width - 84, height - 84);

  ctx.strokeStyle = '#D97706';
  ctx.lineWidth = 3;
  ctx.strokeRect(62, 62, width - 124, height - 124);

  // Subtle watermark grid accent
  ctx.strokeStyle = 'rgba(217, 119, 6, 0.14)';
  ctx.lineWidth = 1.5;
  ctx.strokeRect(74, 74, width - 148, height - 148);

  // Top Institutional Emblem Header
  ctx.textAlign = 'center';
  ctx.fillStyle = '#1D4ED8';
  ctx.font = 'bold 24px system-ui, -apple-system, sans-serif';
  ctx.fillText('LEARNSPACE LEARNING MANAGEMENT SYSTEM', width / 2, 152);

  // Decorative divider
  ctx.strokeStyle = '#D97706';
  ctx.lineWidth = 3;
  ctx.beginPath();
  ctx.moveTo(width / 2 - 140, 174);
  ctx.lineTo(width / 2 + 140, 174);
  ctx.stroke();

  // Certificate Main Title
  ctx.fillStyle = '#0F172A';
  ctx.font = 'bold 54px Georgia, "Times New Roman", serif';
  ctx.fillText(cert.certificate_title || 'Certificate of Achievement', width / 2, 265);

  ctx.fillStyle = '#64748B';
  ctx.font = 'italic 26px Georgia, "Times New Roman", serif';
  ctx.fillText('This official credential is proudly awarded to', width / 2, 330);

  // Recipient Full Name
  ctx.fillStyle = '#1E3A8A';
  ctx.font = 'bold 74px Georgia, "Times New Roman", serif';
  ctx.fillText(cert.student_name || 'LearnSpace Scholar', width / 2, 442);

  // Name underline
  ctx.strokeStyle = '#CBD5E1';
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.moveTo(width / 2 - 360, 470);
  ctx.lineTo(width / 2 + 360, 470);
  ctx.stroke();

  // Milestone Name Pill
  ctx.fillStyle = '#EFF6FF';
  const pillText = `${cert.name || 'Achievement'}  •  +${cert.points || 50} Scholar Points`;
  ctx.font = 'bold 26px system-ui, -apple-system, sans-serif';
  const pillW = Math.min(920, ctx.measureText(pillText).width + 80);
  const pillX = width / 2 - pillW / 2;
  const pillY = 508;
  ctx.beginPath();
  ctx.roundRect(pillX, pillY, pillW, 56, 28);
  ctx.fill();
  ctx.strokeStyle = '#93C5FD';
  ctx.lineWidth = 2;
  ctx.stroke();

  ctx.fillStyle = '#1D4ED8';
  ctx.fillText(pillText, width / 2, pillY + 37);

  // Description Text
  ctx.fillStyle = '#334155';
  ctx.font = '26px system-ui, -apple-system, sans-serif';
  const descLines = wrapCanvasText(cert.description || '', 1100);
  descLines.slice(0, 3).forEach((ln, idx) => {
    ctx.fillText(ln, width / 2, 634 + idx * 38);
  });

  // Course / Context Label
  if (cert.context_label) {
    ctx.fillStyle = '#0F766E';
    ctx.font = 'bold 24px system-ui, -apple-system, sans-serif';
    ctx.fillText(`Milestone Context: ${cert.context_label}`, width / 2, 765);
  }

  // Gold Seal Emblem (Center Bottom)
  const sealX = width / 2;
  const sealY = 915;
  ctx.beginPath();
  ctx.arc(sealX, sealY, 74, 0, Math.PI * 2);
  ctx.fillStyle = '#FEF3C7';
  ctx.fill();
  ctx.lineWidth = 5;
  ctx.strokeStyle = '#D97706';
  ctx.stroke();

  ctx.beginPath();
  ctx.arc(sealX, sealY, 58, 0, Math.PI * 2);
  ctx.lineWidth = 2;
  ctx.strokeStyle = '#B45309';
  ctx.stroke();

  ctx.fillStyle = '#92400E';
  ctx.font = 'bold 20px system-ui, sans-serif';
  ctx.fillText('VERIFIED', sealX, sealY - 4);
  ctx.font = 'bold 16px system-ui, sans-serif';
  ctx.fillText('LEARNSPACE', sealX, sealY + 22);

  // Left Signature Block (Issue Date)
  const dateStr = cert.earned_at
    ? new Date(cert.earned_at).toLocaleDateString('en-US', { year: 'numeric', month: 'long', day: 'numeric' })
    : new Date().toLocaleDateString('en-US', { year: 'numeric', month: 'long', day: 'numeric' });

  ctx.textAlign = 'center';
  ctx.fillStyle = '#0F172A';
  ctx.font = 'bold 24px Georgia, serif';
  ctx.fillText(dateStr, 340, 910);
  ctx.strokeStyle = '#94A3B8';
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.moveTo(180, 926);
  ctx.lineTo(500, 926);
  ctx.stroke();
  ctx.fillStyle = '#64748B';
  ctx.font = 'bold 17px system-ui, sans-serif';
  ctx.fillText('DATE AWARDED', 340, 956);

  // Right Signature Block (Credential ID)
  ctx.fillStyle = '#0F172A';
  ctx.font = 'bold 24px ui-monospace, SFMono-Regular, monospace';
  ctx.fillText(cert.certificate_code || 'LS-CERT-VERIFIED', width - 340, 910);
  ctx.strokeStyle = '#94A3B8';
  ctx.beginPath();
  ctx.moveTo(width - 500, 926);
  ctx.lineTo(width - 180, 926);
  ctx.stroke();
  ctx.fillStyle = '#64748B';
  ctx.font = 'bold 17px system-ui, sans-serif';
  ctx.fillText('CREDENTIAL VERIFICATION ID', width - 340, 956);

  return canvas.toDataURL('image/png');
}

export default function CertificateModal({
  isOpen,
  onClose,
  achievement,
  isNewUnlock = false
}) {
  const [copied, setCopied] = useState(false);
  const [igNotice, setIgNotice] = useState(false);
  const [downloading, setDownloading] = useState(false);

  if (!isOpen || !achievement) return null;

  const earnedDate = achievement.earned_at ? new Date(achievement.earned_at) : new Date();
  const formattedDate = earnedDate.toLocaleDateString('en-US', {
    year: 'numeric',
    month: 'long',
    day: 'numeric'
  });

  const verifyUrl = `${window.location.origin}/api/achievements/verify/${encodeURIComponent(
    achievement.certificate_code || 'VERIFIED'
  )}`;

  const shareText = `I just earned the "${achievement.name}" (${achievement.certificate_title || 'Certificate of Achievement'}) on LearnSpace LMS!${
    achievement.context_label ? ` — ${achievement.context_label}.` : ''
  } Credential ID: ${achievement.certificate_code || 'VERIFIED'} #LearnSpace #AchievementUnlocked #LifelongLearning`;

  const triggerPngDownload = () => {
    setDownloading(true);
    try {
      const dataUrl = renderCertificateToPngDataUrl(achievement);
      const slug = String(achievement.name || 'certificate')
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, '-');
      const link = document.createElement('a');
      link.href = dataUrl;
      link.download = `LearnSpace-${slug}-${achievement.certificate_code || 'cert'}.png`;
      document.body.appendChild(link);
      link.click();
      document.body.removeChild(link);
    } finally {
      setTimeout(() => setDownloading(false), 300);
    }
  };

  const handlePrintPdf = () => {
    const dataUrl = renderCertificateToPngDataUrl(achievement);
    const win = window.open('', '_blank', 'width=1100,height=800');
    if (!win) {
      triggerPngDownload();
      return;
    }
    win.document.write(`
      <!doctype html>
      <html>
        <head>
          <title>${achievement.certificate_title || achievement.name} — LearnSpace</title>
          <style>
            @page { size: landscape; margin: 0.3in; }
            body { margin: 0; display: flex; align-items: center; justify-content: center; min-height: 100vh; background: #fff; }
            img { max-width: 100%; max-height: 96vh; box-shadow: none; }
          </style>
        </head>
        <body>
          <img src="${dataUrl}" alt="LearnSpace Certificate" onload="window.print()" />
        </body>
      </html>
    `);
    win.document.close();
  };

  const handleShareFacebook = () => {
    const url = `https://www.facebook.com/sharer/sharer.php?u=${encodeURIComponent(verifyUrl)}&quote=${encodeURIComponent(shareText)}`;
    window.open(url, '_blank', 'noopener,noreferrer,width=640,height=560');
  };

  const handleShareLinkedInPost = () => {
    const url = `https://www.linkedin.com/feed/?shareActive=true&text=${encodeURIComponent(`${shareText}\n${verifyUrl}`)}`;
    window.open(url, '_blank', 'noopener,noreferrer,width=720,height=640');
  };

  const handleAddLinkedInCert = () => {
    const params = new URLSearchParams({
      startTask: 'CERTIFICATION_NAME',
      name: `${achievement.certificate_title || achievement.name} — ${achievement.name}`,
      organizationName: 'LearnSpace LMS',
      issueYear: String(earnedDate.getFullYear()),
      issueMonth: String(earnedDate.getMonth() + 1),
      certId: achievement.certificate_code || 'LS-VERIFIED',
      certUrl: verifyUrl
    });
    window.open(`https://www.linkedin.com/profile/add?${params.toString()}`, '_blank', 'noopener,noreferrer');
  };

  const handleShareX = () => {
    const url = `https://twitter.com/intent/tweet?text=${encodeURIComponent(shareText)}&url=${encodeURIComponent(verifyUrl)}`;
    window.open(url, '_blank', 'noopener,noreferrer,width=640,height=480');
  };

  const handleShareInstagram = async () => {
    triggerPngDownload();
    try {
      await navigator.clipboard.writeText(shareText);
    } catch {
      // Clipboard fallback ignored cleanly
    }
    setIgNotice(true);
  };

  const handleCopyCaption = async () => {
    try {
      await navigator.clipboard.writeText(`${shareText}\n${verifyUrl}`);
      setCopied(true);
      setTimeout(() => setCopied(false), 2500);
    } catch {
      // Ignore clipboard permission errors
    }
  };

  return (
    <div
      className="fixed inset-0 bg-slate-950/75 backdrop-blur-sm flex items-center justify-center p-3 sm:p-5 z-[60] overflow-y-auto"
      role="dialog"
      aria-modal="true"
      aria-label="Achievement Certificate"
    >
      <div className="bg-white rounded-3xl w-full max-w-3xl shadow-2xl border border-slate-200 overflow-hidden my-auto animate-in fade-in zoom-in-95 duration-200">
        {/* Celebratory Banner */}
        <div
          className={`px-6 py-4 flex items-center justify-between gap-4 ${
            isNewUnlock
              ? 'bg-gradient-to-r from-amber-500 via-orange-500 to-blue-600 text-white'
              : 'bg-slate-900 text-white'
          }`}
        >
          <div className="flex items-center gap-3 min-w-0">
            <div className="w-10 h-10 rounded-2xl bg-white/20 backdrop-blur-xs flex items-center justify-center shrink-0">
              {isNewUnlock ? <Sparkles className="w-5 h-5" /> : <Award className="w-5 h-5 text-amber-300" />}
            </div>
            <div className="min-w-0">
              <span className="text-[10px] font-bold uppercase tracking-widest opacity-90 block">
                {isNewUnlock ? 'New Milestone Unlocked!' : 'Official Verified Credential'}
              </span>
              <h3 className="font-heading font-bold text-base sm:text-lg truncate">
                {achievement.name} (+{achievement.points} pts)
              </h3>
            </div>
          </div>

          <button
            type="button"
            onClick={onClose}
            className="p-2 rounded-xl bg-white/10 hover:bg-white/20 text-white transition-colors cursor-pointer shrink-0"
            aria-label="Close certificate"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Certificate Preview Card */}
        <div className="p-5 sm:p-7 bg-slate-100/80 space-y-5 max-h-[82vh] overflow-y-auto">
          <div className="relative bg-gradient-to-br from-[#FFFDF7] via-white to-slate-50 rounded-2xl p-6 sm:p-9 border-[6px] border-double border-slate-900 shadow-lg text-center overflow-hidden">
            {/* Inner Gold Frame */}
            <div className="absolute inset-2.5 border border-amber-500/70 rounded-xl pointer-events-none" />

            <div className="relative z-10 space-y-4">
              <div className="inline-flex items-center gap-2 px-3 py-1 rounded-full bg-blue-50 border border-blue-200 text-blue-800 text-[10px] font-bold uppercase tracking-widest">
                <ShieldCheck className="w-3.5 h-3.5 text-blue-600" />
                <span>LearnSpace Learning Management System</span>
              </div>

              <div>
                <h2 className="font-serif font-bold text-2xl sm:text-3xl text-slate-900 tracking-tight">
                  {achievement.certificate_title || 'Certificate of Achievement'}
                </h2>
                <p className="text-xs sm:text-sm italic text-slate-500 mt-1.5">
                  This official academic credential is proudly presented to
                </p>
              </div>

              <div className="py-1">
                <p className="font-serif font-bold text-3xl sm:text-4xl text-blue-900 border-b-2 border-slate-200 inline-block px-6 pb-2">
                  {achievement.student_name || 'LearnSpace Scholar'}
                </p>
              </div>

              <div className="inline-flex items-center gap-2 px-4 py-1.5 rounded-full bg-amber-50 border border-amber-200 text-amber-900 text-xs font-bold">
                <BadgeCheck className="w-4 h-4 text-amber-600" />
                <span>{achievement.name}</span>
                <span className="text-amber-500">•</span>
                <span>+{achievement.points} Scholar Points</span>
              </div>

              <p className="text-xs sm:text-sm text-slate-600 max-w-xl mx-auto leading-relaxed">
                {achievement.description}
              </p>

              {achievement.context_label && (
                <p className="text-xs font-semibold text-teal-700">
                  Milestone Context: {achievement.context_label}
                </p>
              )}

              {/* Footer Signatures + Gold Seal */}
              <div className="grid grid-cols-3 items-center gap-3 pt-5 mt-3 border-t border-slate-200/80">
                <div className="text-center">
                  <p className="text-xs sm:text-sm font-serif font-bold text-slate-900 flex items-center justify-center gap-1">
                    <Calendar className="w-3.5 h-3.5 text-slate-400" />
                    <span>{formattedDate}</span>
                  </p>
                  <p className="text-[9px] uppercase font-bold tracking-wider text-slate-400 mt-1">
                    Date Awarded
                  </p>
                </div>

                <div className="flex justify-center">
                  <div className="w-16 h-16 rounded-full bg-amber-50 border-2 border-amber-500 ring-4 ring-amber-100 flex flex-col items-center justify-center shadow-xs">
                    <Award className="w-6 h-6 text-amber-600" />
                    <span className="text-[7px] font-extrabold uppercase tracking-wider text-amber-900">
                      Verified
                    </span>
                  </div>
                </div>

                <div className="text-center">
                  <p className="text-[11px] sm:text-xs font-mono font-bold text-slate-800 truncate">
                    {achievement.certificate_code || 'LS-VERIFIED'}
                  </p>
                  <p className="text-[9px] uppercase font-bold tracking-wider text-slate-400 mt-1">
                    Credential ID
                  </p>
                </div>
              </div>
            </div>
          </div>

          {/* Instagram Guided Banner (shown after clicking Instagram) */}
          {igNotice && (
            <div className="p-3.5 rounded-2xl bg-gradient-to-r from-pink-50 via-rose-50 to-amber-50 border border-pink-200 flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-xs">
              <div className="text-pink-950">
                <p className="font-bold">Ready for Instagram Story or Post!</p>
                <p className="text-[11px] text-pink-800 mt-0.5">
                  Your high-res PNG certificate was downloaded and your celebratory caption was copied to your clipboard.
                </p>
              </div>
              <a
                href="https://www.instagram.com/"
                target="_blank"
                rel="noreferrer"
                className="inline-flex items-center justify-center gap-1.5 px-3.5 py-2 rounded-xl bg-gradient-to-r from-pink-600 to-orange-500 text-white font-semibold shrink-0 hover:opacity-95"
              >
                <span>Open Instagram</span>
                <ExternalLink className="w-3.5 h-3.5" />
              </a>
            </div>
          )}

          {/* Share & Export Controls */}
          <div className="bg-white rounded-2xl border border-slate-200 p-4 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2 text-xs font-bold text-slate-800">
                <Share2 className="w-4 h-4 text-blue-600" />
                <span>Share Your Achievement</span>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={triggerPngDownload}
                  disabled={downloading}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-slate-900 hover:bg-slate-800 text-white text-xs font-semibold cursor-pointer transition-colors"
                >
                  <Download className="w-3.5 h-3.5" />
                  <span>{downloading ? 'Saving...' : 'Download PNG'}</span>
                </button>
                <button
                  type="button"
                  onClick={handlePrintPdf}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-700 text-xs font-semibold cursor-pointer transition-colors"
                >
                  <Printer className="w-3.5 h-3.5" />
                  <span>Print / PDF</span>
                </button>
                <button
                  type="button"
                  onClick={handleCopyCaption}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-700 text-xs font-semibold cursor-pointer transition-colors"
                >
                  {copied ? <Check className="w-3.5 h-3.5 text-emerald-600" /> : <Copy className="w-3.5 h-3.5" />}
                  <span>{copied ? 'Copied!' : 'Copy Caption'}</span>
                </button>
              </div>
            </div>

            {/* Social Media Buttons: Facebook, LinkedIn, X, Instagram */}
            <div className="grid grid-cols-2 sm:grid-cols-5 gap-2.5 text-xs">
              <button
                type="button"
                onClick={handleShareFacebook}
                className="flex items-center justify-center gap-2 px-3 py-2.5 rounded-xl bg-[#1877F2] hover:bg-[#166FE5] text-white font-semibold cursor-pointer transition-colors shadow-xs"
              >
                <span className="font-extrabold text-sm leading-none">f</span>
                <span>Facebook</span>
              </button>

              <button
                type="button"
                onClick={handleShareLinkedInPost}
                className="flex items-center justify-center gap-2 px-3 py-2.5 rounded-xl bg-[#0A66C2] hover:bg-[#0958A8] text-white font-semibold cursor-pointer transition-colors shadow-xs"
              >
                <span className="font-extrabold text-sm leading-none">in</span>
                <span>LinkedIn</span>
              </button>

              <button
                type="button"
                onClick={handleAddLinkedInCert}
                className="flex items-center justify-center gap-1.5 px-3 py-2.5 rounded-xl bg-blue-50 hover:bg-blue-100 text-[#0A66C2] border border-blue-200 font-semibold cursor-pointer transition-colors"
                title="Add directly to your LinkedIn Licenses & Certifications section"
              >
                <BadgeCheck className="w-3.5 h-3.5 shrink-0" />
                <span className="truncate">+ Profile Cert</span>
              </button>

              <button
                type="button"
                onClick={handleShareX}
                className="flex items-center justify-center gap-2 px-3 py-2.5 rounded-xl bg-black hover:bg-slate-800 text-white font-semibold cursor-pointer transition-colors shadow-xs"
              >
                <span className="font-extrabold text-sm leading-none">𝕏</span>
                <span>Post on X</span>
              </button>

              <button
                type="button"
                onClick={handleShareInstagram}
                className="col-span-2 sm:col-span-1 flex items-center justify-center gap-2 px-3 py-2.5 rounded-xl bg-gradient-to-r from-[#F58529] via-[#DD2A7B] to-[#8134AF] hover:opacity-95 text-white font-semibold cursor-pointer transition-opacity shadow-xs"
              >
                <Sparkles className="w-3.5 h-3.5" />
                <span>Instagram</span>
              </button>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
