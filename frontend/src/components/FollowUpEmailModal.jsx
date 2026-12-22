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
  downloadFilename = null,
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
    const baseName = (downloadFilename || meetingTitle || 'meeting').replace(/\.[^/.]+$/, '');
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
      className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-overlay/75 animate-fade-in"
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="followup-email-title"
        onClick={(e) => e.stopPropagation()}
        className="surface-elevated rounded-xl p-5 sm:p-6 max-w-2xl w-full flex flex-col space-y-4 max-h-[90vh]"
      >
        {/* Header */}
        <div className="flex items-start justify-between gap-3 pb-3 border-b border-line-subtle">
          <div className="flex items-center space-x-2.5 min-w-0">
            <Mail className="w-4 h-4 text-accent flex-shrink-0" />
            <div className="min-w-0">
              <h3 id="followup-email-title" className="text-base font-semibold text-ink tracking-tight">
                Follow-up Email Draft
              </h3>
              <p className="text-xs text-secondary truncate">
                {meetingTitle || 'Meeting'} • {summaryType.charAt(0).toUpperCase() + summaryType.slice(1)} perspective
              </p>
            </div>
          </div>

          <button
            ref={closeButtonRef}
            type="button"
            onClick={onClose}
            aria-label="Close follow-up email editor"
            className="p-1.5 rounded-lg text-secondary hover:text-ink hover:bg-elevated transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/70"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Error banner */}
        {error && (
          <div role="alert" className="px-3.5 py-2.5 rounded-xl bg-status-dangerBg border border-status-danger/35 text-status-danger text-xs flex items-start justify-between gap-3">
            <div className="flex items-start space-x-2">
              <AlertCircle className="w-4 h-4 flex-shrink-0 mt-0.5" />
              <span>{error}</span>
            </div>
            {onRegenerate && (
              <button
                type="button"
                onClick={onRegenerate}
                disabled={isGenerating}
                className="px-2.5 py-1 rounded-lg bg-status-danger/15 hover:bg-status-danger/25 border border-status-danger/35 text-status-danger font-medium flex-shrink-0 disabled:opacity-50"
              >
                Retry
              </button>
            )}
          </div>
        )}

        {/* Body */}
        {isGenerating && !hasContent ? (
          <div className="py-12 flex flex-col items-center justify-center text-center space-y-3">
            <Loader2 className="w-7 h-7 text-accent animate-spin" />
            <div>
              <p className="text-sm font-semibold text-ink">Drafting Follow-up Email</p>
              <p className="text-xs text-secondary mt-1">
                Synthesizing verified decisions, owners, and deadlines from your meeting...
              </p>
            </div>
          </div>
        ) : (
          <div className="space-y-3.5 overflow-y-auto pr-1">
            <div>
              <label htmlFor="followup-email-subject" className="block text-xs font-medium text-secondary mb-1.5">
                Subject
              </label>
              <input
                id="followup-email-subject"
                type="text"
                value={subject}
                disabled={isGenerating}
                onChange={(e) => onChangeDraft?.({ subject: e.target.value, body })}
                placeholder="Email subject..."
                className="w-full bg-input border border-line rounded-lg px-3 py-2 text-xs sm:text-sm text-ink placeholder-muted focus:outline-none focus:border-accent disabled:opacity-60"
              />
            </div>

            <div>
              <label htmlFor="followup-email-body" className="block text-xs font-medium text-secondary mb-1.5">
                Email Body (editable before copying or downloading)
              </label>
              <textarea
                id="followup-email-body"
                rows={12}
                value={body}
                disabled={isGenerating}
                onChange={(e) => onChangeDraft?.({ subject, body: e.target.value })}
                placeholder="Generated follow-up email content..."
                className="w-full bg-input border border-line rounded-lg px-3 py-2.5 text-xs sm:text-sm text-ink leading-6 placeholder-muted focus:outline-none focus:border-accent resize-y disabled:opacity-60"
              />
            </div>
          </div>
        )}

        {/* Footer Controls */}
        <div className="pt-3 border-t border-line-subtle flex flex-wrap items-center justify-between gap-2.5">
          <button
            type="button"
            onClick={onRegenerate}
            disabled={isGenerating}
            className="h-8 px-3 rounded-lg bg-surface hover:bg-elevated border border-line text-body hover:text-ink text-xs font-medium transition-colors inline-flex items-center space-x-1.5 disabled:opacity-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/70"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${isGenerating ? 'animate-spin text-accent' : ''}`} />
            <span>{isGenerating ? 'Regenerating...' : 'Regenerate'}</span>
          </button>

          <div className="flex items-center space-x-2 flex-wrap gap-y-2">
            <button
              type="button"
              onClick={handleCopy}
              disabled={!hasContent || isGenerating}
              className="h-8 px-3 rounded-lg bg-surface hover:bg-elevated border border-line text-body hover:text-ink text-xs font-medium transition-colors inline-flex items-center space-x-1.5 disabled:opacity-40 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/70"
            >
              {copied ? <Check className="w-3.5 h-3.5 text-status-success" /> : <Copy className="w-3.5 h-3.5" />}
              <span>{copied ? 'Copied' : 'Copy Email'}</span>
            </button>

            <button
              type="button"
              onClick={handleDownloadTxt}
              disabled={!hasContent || isGenerating}
              className="h-8 px-4 rounded-lg bg-accent hover:bg-accent-hover text-accent-contrast text-xs font-semibold transition-colors inline-flex items-center space-x-1.5 disabled:opacity-40 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/70"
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
