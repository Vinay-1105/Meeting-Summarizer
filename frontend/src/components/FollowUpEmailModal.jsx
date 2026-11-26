import React, { useState, useEffect, useRef } from 'react';
import {
  Mail,
  X,
  Copy,
  Check,
  Download,
  RefreshCw,
  Loader2,
  AlertCircle
} from 'lucide-react';

export default function FollowUpEmailModal({
  isOpen,
  meetingTitle,
  summaryType = 'executive',
  draft,
  isGenerating = false,
  error = null,
  onChangeDraft,
  onRegenerate,
  onClose,
}) {
  const [copied, setCopied] = useState(false);
  const closeButtonRef = useRef(null);

  useEffect(() => {
    if (!isOpen) return undefined;
    closeButtonRef.current?.focus();

    const handleKeyDown = (e) => {
      if (e.key === 'Escape') {
        onClose?.();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [isOpen, onClose]);

  if (!isOpen) return null;

  const subject = draft?.subject || '';
  const body = draft?.body || '';
  const hasContent = Boolean(subject.trim() || body.trim());
  const fullEmailText = `Subject: ${subject}\n\n${body}`.trim();

  const handleCopy = async () => {
    if (!hasContent) return;
    try {
      await navigator.clipboard?.writeText(fullEmailText);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      // Clipboard API unavailable
    }
  };

  const handleDownloadTxt = () => {
    if (!hasContent) return;
    const baseName = (meetingTitle || 'meeting').replace(/\.[^/.]+$/, '');
    const blob = new Blob([`${fullEmailText}\n`], { type: 'text/plain;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `${baseName}_follow_up_email.txt`;
    document.body.appendChild(link);
    link.click();
    link.remove();
    URL.revokeObjectURL(url);
  };

  return (
    <div
      onClick={onClose}
      className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-obsidian-950/80 backdrop-blur-sm animate-fade-in"
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="followup-email-title"
        onClick={(e) => e.stopPropagation()}
        className="glass-panel-glow rounded-3xl p-5 sm:p-7 max-w-2xl w-full border border-indigo-500/40 shadow-2xl shadow-obsidian-950 flex flex-col space-y-4 max-h-[90vh]"
      >
        {/* Header */}
        <div className="flex items-start justify-between gap-3 pb-3 border-b border-obsidian-700">
          <div className="flex items-center space-x-3 min-w-0">
            <div className="p-2.5 rounded-2xl bg-gradient-to-tr from-indigo-600/30 to-coral-500/20 text-indigo-300 border border-indigo-500/30">
              <Mail className="w-5 h-5 text-coral-400" />
            </div>
            <div className="min-w-0">
              <h3 id="followup-email-title" className="text-lg font-bold text-white tracking-tight">
                Follow-up Email Draft
              </h3>
              <p className="text-xs text-slate-400 truncate">
                {meetingTitle || 'Meeting'} • {summaryType.charAt(0).toUpperCase() + summaryType.slice(1)} perspective
              </p>
            </div>
          </div>

          <button
            ref={closeButtonRef}
            type="button"
            onClick={onClose}
            aria-label="Close follow-up email editor"
            className="p-1.5 rounded-xl text-slate-400 hover:text-slate-100 hover:bg-obsidian-800 transition-colors"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Error banner */}
        {error && (
          <div role="alert" className="p-3.5 rounded-2xl bg-rose-950/40 border border-rose-800/60 text-rose-300 text-xs flex items-start justify-between gap-3">
            <div className="flex items-start space-x-2">
              <AlertCircle className="w-4 h-4 flex-shrink-0 mt-0.5 text-rose-400" />
              <span>{error}</span>
            </div>
            {onRegenerate && (
              <button
                type="button"
                onClick={onRegenerate}
                disabled={isGenerating}
                className="px-2.5 py-1 rounded-lg bg-rose-500/20 hover:bg-rose-500/30 border border-rose-500/40 text-rose-200 font-medium flex-shrink-0 disabled:opacity-50"
              >
                Retry
              </button>
            )}
          </div>
        )}

        {/* Body */}
        {isGenerating && !hasContent ? (
          <div className="py-12 flex flex-col items-center justify-center text-center space-y-3">
            <Loader2 className="w-8 h-8 text-indigo-400 animate-spin" />
            <div>
              <p className="text-sm font-semibold text-white">Drafting Follow-up Email</p>
              <p className="text-xs text-slate-400 mt-1">
                Synthesizing verified decisions, owners, and deadlines from your meeting...
              </p>
            </div>
          </div>
        ) : (
          <div className="space-y-3.5 overflow-y-auto pr-1">
            <div>
              <label htmlFor="followup-email-subject" className="block text-xs font-medium text-slate-300 mb-1.5">
                Subject
              </label>
              <input
                id="followup-email-subject"
                type="text"
                value={subject}
                disabled={isGenerating}
                onChange={(e) => onChangeDraft?.({ subject: e.target.value, body })}
                placeholder="Email subject..."
                className="w-full bg-obsidian-950 border border-obsidian-700 rounded-xl px-3.5 py-2 text-xs sm:text-sm text-slate-100 placeholder-slate-500 focus:outline-none focus:border-indigo-500 disabled:opacity-60"
              />
            </div>

            <div>
              <label htmlFor="followup-email-body" className="block text-xs font-medium text-slate-300 mb-1.5">
                Email Body (editable before copying or downloading)
              </label>
              <textarea
                id="followup-email-body"
                rows={12}
                value={body}
                disabled={isGenerating}
                onChange={(e) => onChangeDraft?.({ subject, body: e.target.value })}
                placeholder="Generated follow-up email content..."
                className="w-full bg-obsidian-950 border border-obsidian-700 rounded-xl px-3.5 py-2.5 text-xs sm:text-sm text-slate-200 leading-relaxed placeholder-slate-500 focus:outline-none focus:border-indigo-500 resize-y disabled:opacity-60"
              />
            </div>
          </div>
        )}

        {/* Footer Controls */}
        <div className="pt-3 border-t border-obsidian-700 flex flex-wrap items-center justify-between gap-2.5">
          <button
            type="button"
            onClick={onRegenerate}
            disabled={isGenerating}
            className="flex items-center space-x-1.5 px-3.5 py-2 rounded-xl bg-obsidian-850 hover:bg-obsidian-800 border border-obsidian-700 text-indigo-300 text-xs font-medium transition-all disabled:opacity-50"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${isGenerating ? 'animate-spin' : ''}`} />
            <span>{isGenerating ? 'Regenerating...' : 'Regenerate'}</span>
          </button>

          <div className="flex items-center space-x-2 flex-wrap gap-y-2">
            <button
              type="button"
              onClick={handleCopy}
              disabled={!hasContent || isGenerating}
              className="flex items-center space-x-1.5 px-3.5 py-2 rounded-xl bg-obsidian-850 hover:bg-obsidian-700 border border-obsidian-700 text-slate-200 text-xs font-medium transition-all disabled:opacity-40"
            >
              {copied ? <Check className="w-3.5 h-3.5 text-emerald-400" /> : <Copy className="w-3.5 h-3.5" />}
              <span>{copied ? 'Copied' : 'Copy Email'}</span>
            </button>

            <button
              type="button"
              onClick={handleDownloadTxt}
              disabled={!hasContent || isGenerating}
              className="flex items-center space-x-1.5 px-4 py-2 rounded-xl bg-gradient-to-r from-indigo-600 via-violet-600 to-coral-500 hover:from-indigo-500 hover:to-coral-400 text-white text-xs font-medium shadow-md shadow-indigo-500/20 transition-all disabled:opacity-40"
            >
              <Download className="w-3.5 h-3.5" />
              <span>Download TXT</span>
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
