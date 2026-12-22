import React, { useState, useEffect, useRef } from 'react';
import ReactMarkdown from 'react-markdown';
import {
  Sparkles,
  Copy,
  Check,
  Download,
  ChevronDown,
  Loader2,
  RefreshCw,
  Mail,
  FileType,
  FileText,
  AlertCircle
} from 'lucide-react';

export const SUMMARY_STYLES = [
  { id: 'executive', label: 'Executive' },
  { id: 'technical', label: 'Technical' },
  { id: 'business', label: 'Business' },
  { id: 'academic', label: 'Academic' },
];

const markdownComponents = {
  p: ({ children }) => <p className="mb-3 last:mb-0 leading-7 text-body">{children}</p>,
  strong: ({ children }) => <strong className="font-semibold text-ink">{children}</strong>,
  em: ({ children }) => <em className="text-secondary italic">{children}</em>,
  ul: ({ children }) => <ul className="list-disc list-outside pl-5 space-y-1.5 my-2.5">{children}</ul>,
  ol: ({ children }) => <ol className="list-decimal list-outside pl-5 space-y-1.5 my-2.5">{children}</ol>,
  li: ({ children }) => <li className="text-body leading-6 pl-0.5">{children}</li>,
  h1: ({ children }) => <h1 className="text-base font-semibold text-ink mt-4 mb-1.5">{children}</h1>,
  h2: ({ children }) => <h2 className="text-sm font-semibold text-ink mt-3.5 mb-1.5">{children}</h2>,
  h3: ({ children }) => <h3 className="text-xs font-semibold text-ink mt-3 mb-1">{children}</h3>,
  blockquote: ({ children }) => (
    <blockquote className="border-l-4 border-accent/60 pl-3.5 py-1.5 my-3 text-body italic bg-canvas/70 rounded-r-lg">
      {children}
    </blockquote>
  ),
  code: ({ children }) => (
    <code className="font-mono text-xs bg-elevated text-accent px-1.5 py-0.5 rounded border border-line">
      {children}
    </code>
  )
};

export default function SummaryCard({
  summary,
  persistedSummaryType = null,
  summaryType = 'executive',
  summaries = {},
  onSelectSummaryType,
  onGenerateSummary,
  onExportPdf,
  onExportDocx,
  onOpenFollowUpEmail,
  hasEmailDraft = false,
  exportingFormat = null,
  exportError = null,
  isSummarizing = false,
  filename,
}) {
  const [copied, setCopied] = useState(false);
  const [expandedSections, setExpandedSections] = useState({});
  const [exportMenuOpen, setExportMenuOpen] = useState(false);
  const exportMenuRef = useRef(null);

  useEffect(() => {
    if (!exportMenuOpen) return undefined;

    const handleClickOutside = (e) => {
      if (exportMenuRef.current && !exportMenuRef.current.contains(e.target)) {
        setExportMenuOpen(false);
      }
    };
    const handleKeyDown = (e) => {
      if (e.key === 'Escape') {
        setExportMenuOpen(false);
      }
    };

    window.addEventListener('mousedown', handleClickOutside);
    window.addEventListener('keydown', handleKeyDown);
    return () => {
      window.removeEventListener('mousedown', handleClickOutside);
      window.removeEventListener('keydown', handleKeyDown);
    };
  }, [exportMenuOpen]);

  const activeStyleMeta = SUMMARY_STYLES.find((s) => s.id === summaryType) || SUMMARY_STYLES[0];
  const savedForSelectedType = summaries?.[summaryType]?.content_markdown;
  const hasSummariesMap = Boolean(summaries && Object.keys(summaries).length > 0);
  const legacySummaryType = persistedSummaryType || 'executive';
  const activeSummaryText =
    savedForSelectedType ||
    (summary && !hasSummariesMap && summaryType === legacySummaryType ? summary : null);

  if (!summary && !Object.keys(summaries || {}).length) return null;

  const handleCopy = async () => {
    if (!activeSummaryText) return;
    try {
      await navigator.clipboard?.writeText(activeSummaryText);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      // Clipboard API unavailable
    }
  };

  const handleDownload = () => {
    if (!activeSummaryText) return;
    const blob = new Blob([activeSummaryText], { type: 'text/markdown;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `${filename || 'meeting'}_${summaryType}_summary.md`;
    link.click();
    URL.revokeObjectURL(url);
  };

  const toggleSection = (sIdx) => {
    setExpandedSections((prev) => ({
      ...prev,
      [sIdx]: !prev[sIdx]
    }));
  };

  const parseSections = (text) => {
    if (!text) return [];
    const lines = text.split('\n');
    const sections = [];
    let currentSection = { title: 'Overview', lines: [] };

    for (const line of lines) {
      if (line.startsWith('## ') || line.startsWith('### ')) {
        if (currentSection.lines.length > 0 || currentSection.title !== 'Overview') {
          sections.push(currentSection);
        }
        currentSection = {
          title: line.replace(/^#+\s*/, '').trim(),
          lines: []
        };
      } else {
        currentSection.lines.push(line);
      }
    }
    sections.push(currentSection);
    return sections;
  };

  const allSections = parseSections(activeSummaryText);
  const summarySections = allSections.filter(
    (s) => !s.title.toLowerCase().includes('action') && !s.title.toLowerCase().includes('task')
  );

  const getSectionMetadata = (title) => {
    const lower = title.toLowerCase();
    if (lower.includes('summary') || lower.includes('overview')) {
      return {
        isCollapsible: false,
        badge: `${activeStyleMeta.label} Brief`,
        accentBorder: 'border-l-2 border-accent/80 pl-4',
        badgeStyle: 'text-accent',
      };
    }
    if (lower.includes('decision')) {
      return {
        isCollapsible: false,
        badge: 'Decisions',
        accentBorder: 'border-l-2 border-status-warning/70 pl-4',
        badgeStyle: 'text-status-warning',
      };
    }
    if (lower.includes('discussion') || lower.includes('highlight') || lower.includes('topic') || lower.includes('architecture') || lower.includes('impact') || lower.includes('theme')) {
      return {
        isCollapsible: true,
        badge: 'Discussion',
        accentBorder: '',
        badgeStyle: 'text-secondary',
      };
    }
    if (lower.includes('next step') || lower.includes('follow')) {
      return {
        isCollapsible: true,
        badge: 'Follow-ups',
        accentBorder: '',
        badgeStyle: 'text-secondary',
      };
    }

    return {
      isCollapsible: false,
      badge: 'Notes',
      accentBorder: '',
      badgeStyle: 'text-secondary',
    };
  };

  return (
    <div className="bg-surface rounded-xl p-5 sm:p-6 border border-line flex flex-col space-y-5">
      {/* Top Header & Action Group */}
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4 pb-4 border-b border-line-subtle">
        <div>
          <h2 className="text-base sm:text-lg font-semibold text-ink tracking-tight">
            Meeting Synthesis & Decisions
          </h2>
          <p className="text-xs text-secondary mt-0.5">
            Structured summary powered by <span className="font-mono text-body">openai/gpt-oss-120b</span>
          </p>
        </div>

        {/* Grouped Action Controls */}
        <div className="flex flex-wrap items-center gap-2">
          {onOpenFollowUpEmail && activeSummaryText && (
            <button
              type="button"
              onClick={onOpenFollowUpEmail}
              disabled={isSummarizing}
              className="h-8 px-3 rounded-lg bg-accent/10 hover:bg-accent/20 border border-accent/35 text-accent text-xs font-medium transition-colors duration-150 inline-flex items-center space-x-1.5 disabled:opacity-40 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/70"
            >
              <Mail className="w-3.5 h-3.5" />
              <span>{hasEmailDraft ? 'View Follow-up Email' : 'Generate Follow-up Email'}</span>
            </button>
          )}

          {onGenerateSummary && activeSummaryText && (
            <button
              type="button"
              onClick={() => onGenerateSummary(summaryType, true)}
              disabled={isSummarizing}
              title={`Regenerate ${activeStyleMeta.label} summary`}
              className="h-8 px-3 rounded-lg bg-canvas hover:bg-elevated border border-line text-body hover:text-ink text-xs font-medium transition-colors duration-150 inline-flex items-center space-x-1.5 disabled:opacity-40 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/70"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${isSummarizing ? 'animate-spin text-accent' : ''}`} />
              <span>Regenerate</span>
            </button>
          )}

          <button
            type="button"
            onClick={handleCopy}
            disabled={!activeSummaryText}
            className="h-8 px-3 rounded-lg bg-canvas hover:bg-elevated border border-line text-body hover:text-ink text-xs font-medium transition-colors duration-150 inline-flex items-center space-x-1.5 disabled:opacity-40 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/70"
          >
            {copied ? <Check className="w-3.5 h-3.5 text-status-success" /> : <Copy className="w-3.5 h-3.5" />}
            <span>{copied ? 'Copied' : 'Copy MD'}</span>
          </button>

          <div className="relative" ref={exportMenuRef}>
            <button
              type="button"
              aria-haspopup="menu"
              aria-expanded={exportMenuOpen}
              onClick={() => setExportMenuOpen((prev) => !prev)}
              disabled={!activeSummaryText || Boolean(exportingFormat)}
              className="h-8 px-3 rounded-lg bg-canvas hover:bg-elevated border border-line text-body hover:text-ink text-xs font-medium transition-colors duration-150 inline-flex items-center space-x-1.5 disabled:opacity-40 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/70"
            >
              {exportingFormat === 'pdf' || exportingFormat === 'docx' ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin text-accent" />
              ) : (
                <Download className="w-3.5 h-3.5" />
              )}
              <span>
                {exportingFormat === 'pdf'
                  ? 'Exporting PDF...'
                  : exportingFormat === 'docx'
                  ? 'Exporting DOCX...'
                  : 'Export'}
              </span>
              <ChevronDown className="w-3 h-3 text-secondary" />
            </button>

            {exportMenuOpen && (
              <div
                role="menu"
                aria-label="Summary export options"
                className="absolute right-0 mt-1.5 w-48 rounded-xl surface-elevated p-1.5 z-30 space-y-0.5"
              >
                {onExportPdf && (
                  <button
                    type="button"
                    role="menuitem"
                    disabled={Boolean(exportingFormat)}
                    onClick={() => {
                      setExportMenuOpen(false);
                      onExportPdf(summaryType);
                    }}
                    className="w-full text-left px-3 py-2 rounded-lg text-xs text-ink hover:bg-elevated flex items-center space-x-2 transition-colors disabled:opacity-50"
                  >
                    <FileType className="w-3.5 h-3.5 text-status-danger" />
                    <span>Download PDF</span>
                  </button>
                )}

                {onExportDocx && (
                  <button
                    type="button"
                    role="menuitem"
                    disabled={Boolean(exportingFormat)}
                    onClick={() => {
                      setExportMenuOpen(false);
                      onExportDocx(summaryType);
                    }}
                    className="w-full text-left px-3 py-2 rounded-lg text-xs text-ink hover:bg-elevated flex items-center space-x-2 transition-colors disabled:opacity-50"
                  >
                    <FileText className="w-3.5 h-3.5 text-accent-secondary" />
                    <span>Download DOCX</span>
                  </button>
                )}

                <button
                  type="button"
                  role="menuitem"
                  onClick={() => {
                    setExportMenuOpen(false);
                    handleDownload();
                  }}
                  className="w-full text-left px-3 py-2 rounded-lg text-xs text-ink hover:bg-elevated flex items-center space-x-2 transition-colors"
                >
                  <Download className="w-3.5 h-3.5 text-secondary" />
                  <span>Download Markdown</span>
                </button>
              </div>
            )}
          </div>
        </div>
      </div>

      {exportError && (
        <div role="alert" className="px-3.5 py-2.5 rounded-lg bg-status-dangerBg border border-status-danger/35 text-status-danger text-xs flex items-center space-x-2">
          <AlertCircle className="w-4 h-4 flex-shrink-0" />
          <span>{exportError}</span>
        </div>
      )}

      {/* Summary Type Selector */}
      {onSelectSummaryType && (
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 pb-1">
          <span className="text-[11px] font-medium uppercase tracking-wider text-secondary">
            Summary Perspective
          </span>
          <div className="flex flex-wrap gap-1.5" role="tablist" aria-label="Summary perspective">
            {SUMMARY_STYLES.map((style) => {
              const isSelected = summaryType === style.id;
              const isSaved = Boolean(summaries?.[style.id]?.content_markdown);
              return (
                <button
                  key={style.id}
                  type="button"
                  role="tab"
                  aria-selected={isSelected}
                  onClick={() => onSelectSummaryType(style.id)}
                  className={`h-8 px-3 rounded-lg text-xs font-medium border transition-colors duration-150 inline-flex items-center space-x-1.5 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/70 ${
                    isSelected
                      ? 'bg-elevated border-accent text-ink'
                      : 'bg-canvas border-line text-secondary hover:text-ink hover:border-line-strong'
                  }`}
                >
                  <span>{style.label}</span>
                  {isSaved && (
                    <span
                      className={`w-1.5 h-1.5 rounded-full ${isSelected ? 'bg-accent' : 'bg-status-success'}`}
                      aria-hidden="true"
                    />
                  )}
                </button>
              );
            })}
          </div>
        </div>
      )}

      {/* Selected Style Content or Generate Prompt */}
      {!activeSummaryText ? (
        <div className="rounded-xl border border-line-subtle bg-canvas/50 p-8 text-center flex flex-col items-center space-y-3">
          <p className="text-sm font-semibold text-ink">
            No {activeStyleMeta.label} summary generated for this meeting yet
          </p>
          <p className="text-xs text-secondary max-w-md leading-relaxed">
            Generate a {activeStyleMeta.label.toLowerCase()} briefing tailored from the persisted meeting transcript without losing your existing summaries or edited action items.
          </p>
          {onGenerateSummary && (
            <button
              type="button"
              onClick={() => onGenerateSummary(summaryType, false)}
              disabled={isSummarizing}
              className="mt-1 h-9 px-4 rounded-lg bg-accent hover:bg-accent-hover text-accent-contrast text-xs font-semibold transition-colors inline-flex items-center space-x-1.5 disabled:opacity-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/70"
            >
              {isSummarizing ? (
                <>
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  <span>Generating {activeStyleMeta.label} Summary...</span>
                </>
              ) : (
                <>
                  <Sparkles className="w-3.5 h-3.5" />
                  <span>Generate {activeStyleMeta.label} Summary</span>
                </>
              )}
            </button>
          )}
        </div>
      ) : (
        <div className="divide-y divide-line-subtle border-t border-line-subtle">
          {summarySections.map((section, sIdx) => {
            const sectionContent = section.lines.join('\n').trim();
            if (!sectionContent && section.title === 'Overview') return null;

            const meta = getSectionMetadata(section.title);
            const isExpanded = !!expandedSections[sIdx];

            if (meta.isCollapsible) {
              return (
                <div key={sIdx} className="py-1">
                  <button
                    type="button"
                    aria-expanded={isExpanded}
                    onClick={() => toggleSection(sIdx)}
                    className="w-full py-3.5 px-2.5 rounded-lg flex items-center justify-between text-left hover:bg-elevated/50 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/70"
                  >
                    <div className="min-w-0 pr-3">
                      <h3 className="text-sm font-semibold text-ink tracking-tight">
                        {section.title}
                      </h3>
                      <span className="text-[11px] text-secondary">
                        {isExpanded ? 'Click to collapse section' : 'Click to expand notes'}
                      </span>
                    </div>

                    <ChevronDown
                      className={`w-4 h-4 text-secondary flex-shrink-0 transition-transform duration-150 ${
                        isExpanded ? 'rotate-180 text-accent' : ''
                      }`}
                    />
                  </button>

                  {isExpanded && (
                    <div className="px-2.5 pb-4 pt-1 text-sm max-w-3xl animate-fade-in">
                      <ReactMarkdown components={markdownComponents}>
                        {sectionContent}
                      </ReactMarkdown>
                    </div>
                  )}
                </div>
              );
            }

            return (
              <section key={sIdx} className="py-5 first:pt-4">
                <div className={meta.accentBorder}>
                  <div className="flex items-center justify-between gap-2 mb-2.5">
                    <h3 className="text-sm sm:text-base font-semibold text-ink tracking-tight">
                      {section.title}
                    </h3>
                    <span className={`text-[11px] font-medium uppercase tracking-wider flex-shrink-0 ${meta.badgeStyle}`}>
                      {meta.badge}
                    </span>
                  </div>

                  <div className="text-sm max-w-3xl">
                    <ReactMarkdown components={markdownComponents}>
                      {sectionContent}
                    </ReactMarkdown>
                  </div>
                </div>
              </section>
            );
          })}
        </div>
      )}
    </div>
  );
}
