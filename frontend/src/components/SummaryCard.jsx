import React, { useState, useEffect, useRef } from 'react';
import ReactMarkdown from 'react-markdown';
import {
  Sparkles,
  ShieldCheck,
  FileText,
  Copy,
  Check,
  Download,
  ChevronDown,
  MessageSquare,
  Compass,
  BookmarkCheck,
  Loader2,
  RefreshCw,
  Mail,
  FileType,
  AlertCircle
} from 'lucide-react';

export const SUMMARY_STYLES = [
  { id: 'executive', label: 'Executive' },
  { id: 'technical', label: 'Technical' },
  { id: 'business', label: 'Business' },
  { id: 'academic', label: 'Academic' },
];

const markdownComponents = {
  p: ({ children }) => <p className="mb-3 last:mb-0 leading-relaxed text-slate-300">{children}</p>,
  strong: ({ children }) => <strong className="font-semibold text-slate-100">{children}</strong>,
  em: ({ children }) => <em className="text-indigo-300 italic">{children}</em>,
  ul: ({ children }) => <ul className="list-disc list-outside pl-5 space-y-2 my-2.5">{children}</ul>,
  ol: ({ children }) => <ol className="list-decimal list-outside pl-5 space-y-2 my-2.5">{children}</ol>,
  li: ({ children }) => <li className="text-slate-300 leading-relaxed pl-1">{children}</li>,
  h1: ({ children }) => <h1 className="text-base font-bold text-white mt-3 mb-1.5">{children}</h1>,
  h2: ({ children }) => <h2 className="text-sm font-bold text-white mt-3 mb-1.5">{children}</h2>,
  h3: ({ children }) => <h3 className="text-xs font-semibold text-slate-200 mt-2 mb-1">{children}</h3>,
  blockquote: ({ children }) => (
    <blockquote className="border-l-4 border-indigo-500/60 pl-3.5 py-1.5 my-2.5 text-slate-300 italic bg-indigo-950/20 rounded-r-xl">
      {children}
    </blockquote>
  ),
  code: ({ children }) => (
    <code className="font-mono text-xs bg-obsidian-850 text-indigo-300 px-1.5 py-0.5 rounded-md border border-obsidian-700">
      {children}
    </code>
  )
};

export default function SummaryCard({
  summary,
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
  const activeSummaryText =
    savedForSelectedType || (summary && (!summaries || Object.keys(summaries).length === 0 || summaryType === 'executive') ? summary : null);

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
        icon: <BookmarkCheck className="w-5 h-5 text-indigo-400" />,
        color: 'text-indigo-200',
        bg: 'bg-gradient-to-br from-indigo-950/30 via-obsidian-900 to-obsidian-900 border-indigo-500/35 shadow-lg shadow-indigo-950/30',
        isCollapsible: false,
        badge: `${activeStyleMeta.label} Brief`,
      };
    }
    if (lower.includes('decision')) {
      return {
        icon: <ShieldCheck className="w-5 h-5 text-amber-400" />,
        color: 'text-amber-300',
        bg: 'bg-gradient-to-br from-amber-950/20 via-obsidian-900 to-obsidian-900 border-amber-500/35 shadow-lg shadow-amber-950/20',
        isCollapsible: false,
        badge: 'Key Decisions',
      };
    }
    if (lower.includes('discussion') || lower.includes('highlight') || lower.includes('topic') || lower.includes('architecture') || lower.includes('impact') || lower.includes('theme')) {
      return {
        icon: <MessageSquare className="w-5 h-5 text-violet-400" />,
        color: 'text-violet-300',
        bg: 'bg-obsidian-900/70 border-obsidian-700 hover:border-obsidian-600',
        isCollapsible: true,
        badge: 'Discussion',
      };
    }
    if (lower.includes('next step') || lower.includes('follow')) {
      return {
        icon: <Compass className="w-5 h-5 text-coral-400" />,
        color: 'text-coral-300',
        bg: 'bg-obsidian-900/70 border-obsidian-700 hover:border-obsidian-600',
        isCollapsible: true,
        badge: 'Follow-ups',
      };
    }

    return {
      icon: <FileText className="w-5 h-5 text-slate-400" />,
      color: 'text-slate-200',
      bg: 'bg-obsidian-900/70 border-obsidian-700',
      isCollapsible: false,
      badge: 'Notes',
    };
  };

  return (
    <div className="glass-panel-glow rounded-3xl p-5 sm:p-8 border border-indigo-500/30 flex flex-col space-y-5">
      {/* Top Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 pb-4 border-b border-obsidian-700">
        <div className="flex items-center space-x-3">
          <div className="p-2.5 rounded-2xl bg-gradient-to-tr from-indigo-600/30 to-coral-500/20 text-indigo-300 border border-indigo-500/30 shadow-md">
            <Sparkles className="w-6 h-6 text-indigo-400" />
          </div>
          <div>
            <h2 className="text-xl font-bold text-white tracking-tight">Meeting Synthesis & Decisions</h2>
            <p className="text-xs text-slate-400 mt-0.5">
              Structured summary powered by <span className="text-indigo-300 font-mono">openai/gpt-oss-120b</span>
            </p>
          </div>
        </div>

        {/* Action buttons */}
        <div className="flex items-center space-x-2 flex-wrap gap-y-2">
          {onOpenFollowUpEmail && activeSummaryText && (
            <button
              type="button"
              onClick={onOpenFollowUpEmail}
              disabled={isSummarizing}
              className="flex items-center space-x-1.5 px-3 py-1.5 rounded-xl bg-gradient-to-r from-indigo-600/25 to-coral-500/20 hover:from-indigo-600/35 hover:to-coral-500/30 border border-indigo-500/40 text-indigo-100 text-xs font-medium transition-all active:scale-95 shadow-sm disabled:opacity-50"
            >
              <Mail className="w-3.5 h-3.5 text-coral-400" />
              <span>{hasEmailDraft ? 'View Follow-up Email' : 'Generate Follow-up Email'}</span>
            </button>
          )}

          {onGenerateSummary && activeSummaryText && (
            <button
              type="button"
              onClick={() => onGenerateSummary(summaryType, true)}
              disabled={isSummarizing}
              title={`Regenerate ${activeStyleMeta.label} summary`}
              className="flex items-center space-x-1.5 px-3 py-1.5 rounded-xl bg-obsidian-850 hover:bg-obsidian-700 border border-obsidian-700 text-indigo-300 text-xs font-medium transition-all active:scale-95 shadow-sm disabled:opacity-50"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${isSummarizing ? 'animate-spin' : ''}`} />
              <span>Regenerate</span>
            </button>
          )}

          <button
            type="button"
            onClick={handleCopy}
            disabled={!activeSummaryText}
            className="flex items-center space-x-1.5 px-3 py-1.5 rounded-xl bg-obsidian-850 hover:bg-obsidian-700 border border-obsidian-700 text-slate-200 text-xs font-medium transition-all active:scale-95 shadow-sm disabled:opacity-40"
          >
            {copied ? <Check className="w-3.5 h-3.5 text-emerald-400" /> : <Copy className="w-3.5 h-3.5 text-slate-300" />}
            <span>{copied ? 'Copied' : 'Copy MD'}</span>
          </button>

          <div className="relative" ref={exportMenuRef}>
            <button
              type="button"
              aria-haspopup="menu"
              aria-expanded={exportMenuOpen}
              onClick={() => setExportMenuOpen((prev) => !prev)}
              disabled={!activeSummaryText || Boolean(exportingFormat)}
              className="flex items-center space-x-1.5 px-3 py-1.5 rounded-xl bg-obsidian-850 hover:bg-obsidian-700 border border-obsidian-700 text-slate-200 text-xs font-medium transition-all active:scale-95 shadow-sm disabled:opacity-40"
            >
              {exportingFormat === 'pdf' || exportingFormat === 'docx' ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin text-indigo-400" />
              ) : (
                <Download className="w-3.5 h-3.5 text-slate-300" />
              )}
              <span>{exportingFormat === 'pdf' ? 'Exporting PDF...' : exportingFormat === 'docx' ? 'Exporting DOCX...' : 'Export'}</span>
              <ChevronDown className="w-3 h-3 text-slate-400" />
            </button>

            {exportMenuOpen && (
              <div
                role="menu"
                aria-label="Summary export options"
                className="absolute right-0 mt-2 w-48 rounded-2xl bg-obsidian-900 border border-obsidian-700 shadow-2xl p-1.5 z-30 space-y-1"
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
                    className="w-full text-left px-3 py-2 rounded-xl text-xs text-slate-200 hover:bg-obsidian-800 flex items-center space-x-2 transition-colors disabled:opacity-50"
                  >
                    <FileType className="w-3.5 h-3.5 text-rose-400" />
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
                    className="w-full text-left px-3 py-2 rounded-xl text-xs text-slate-200 hover:bg-obsidian-800 flex items-center space-x-2 transition-colors disabled:opacity-50"
                  >
                    <FileText className="w-3.5 h-3.5 text-indigo-400" />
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
                  className="w-full text-left px-3 py-2 rounded-xl text-xs text-slate-200 hover:bg-obsidian-800 flex items-center space-x-2 transition-colors"
                >
                  <Download className="w-3.5 h-3.5 text-slate-400" />
                  <span>Download Markdown</span>
                </button>
              </div>
            )}
          </div>
        </div>
      </div>

      {exportError && (
        <div role="alert" className="p-3 rounded-2xl bg-rose-950/40 border border-rose-800/60 text-rose-300 text-xs flex items-center space-x-2">
          <AlertCircle className="w-4 h-4 flex-shrink-0 text-rose-400" />
          <span>{exportError}</span>
        </div>
      )}

      {/* Summary Type Selector */}
      {onSelectSummaryType && (
        <div className="flex flex-wrap items-center justify-between gap-2">
          <span className="text-[11px] font-medium uppercase tracking-wider text-slate-400">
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
                  className={`px-3 py-1.5 rounded-xl text-xs font-medium border transition-all flex items-center space-x-1.5 ${
                    isSelected
                      ? 'bg-indigo-600/30 border-indigo-400 text-white shadow-sm'
                      : 'bg-obsidian-900/80 border-obsidian-700 text-slate-400 hover:text-slate-200 hover:border-obsidian-600'
                  }`}
                >
                  <span>{style.label}</span>
                  {isSaved && (
                    <span
                      className={`w-1.5 h-1.5 rounded-full ${isSelected ? 'bg-coral-400' : 'bg-emerald-400/80'}`}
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
        <div className="rounded-2xl border border-obsidian-700 bg-obsidian-900/50 p-8 text-center flex flex-col items-center space-y-3">
          <p className="text-sm font-semibold text-slate-200">
            No {activeStyleMeta.label} summary generated for this meeting yet
          </p>
          <p className="text-xs text-slate-400 max-w-md">
            Generate a {activeStyleMeta.label.toLowerCase()} briefing tailored from the persisted meeting transcript without losing your existing summaries or edited action items.
          </p>
          {onGenerateSummary && (
            <button
              type="button"
              onClick={() => onGenerateSummary(summaryType, false)}
              disabled={isSummarizing}
              className="mt-1 px-5 py-2.5 rounded-xl bg-gradient-to-r from-indigo-600 via-violet-600 to-coral-500 hover:from-indigo-500 hover:to-coral-400 text-white text-xs sm:text-sm font-medium transition-all shadow-md shadow-indigo-500/20 flex items-center space-x-2 disabled:opacity-60"
            >
              {isSummarizing ? (
                <>
                  <Loader2 className="w-4 h-4 animate-spin" />
                  <span>Generating {activeStyleMeta.label} Summary...</span>
                </>
              ) : (
                <>
                  <Sparkles className="w-4 h-4 text-coral-300" />
                  <span>Generate {activeStyleMeta.label} Summary</span>
                </>
              )}
            </button>
          )}
        </div>
      ) : (
        <div className="space-y-4">
          {summarySections.map((section, sIdx) => {
            const sectionContent = section.lines.join('\n').trim();
            if (!sectionContent && section.title === 'Overview') return null;

            const meta = getSectionMetadata(section.title);
            const isExpanded = !!expandedSections[sIdx];

            if (meta.isCollapsible) {
              return (
                <div
                  key={sIdx}
                  className={`rounded-2xl border transition-all overflow-hidden ${meta.bg}`}
                >
                  <button
                    type="button"
                    aria-expanded={isExpanded}
                    onClick={() => toggleSection(sIdx)}
                    className="w-full p-4 sm:p-5 flex items-center justify-between text-left transition-colors hover:bg-obsidian-800/40 select-none"
                  >
                    <div className="flex items-center space-x-3">
                      <div className="p-1.5 rounded-lg bg-obsidian-800 border border-obsidian-700">
                        {meta.icon}
                      </div>
                      <div>
                        <h3 className={`text-sm sm:text-base font-bold tracking-tight ${meta.color}`}>
                          {section.title}
                        </h3>
                        <span className="text-[11px] text-slate-400 font-normal">
                          {isExpanded ? 'Expanded details' : 'Click to reveal full discussion notes'}
                        </span>
                      </div>
                    </div>

                    <div className="flex items-center space-x-2 text-slate-400">
                      <div className={`p-1.5 rounded-lg bg-obsidian-800/80 text-slate-400 border border-obsidian-700 transition-transform duration-200 ${isExpanded ? 'rotate-180 text-indigo-400' : ''
                        }`}>
                        <ChevronDown className="w-4 h-4" />
                      </div>
                    </div>
                  </button>

                  {isExpanded && (
                    <div className="px-5 pb-5 pt-2 border-t border-obsidian-700 text-xs sm:text-sm text-slate-300 leading-relaxed animate-fade-in">
                      <ReactMarkdown components={markdownComponents}>
                        {sectionContent}
                      </ReactMarkdown>
                    </div>
                  )}
                </div>
              );
            }

            return (
              <div
                key={sIdx}
                className={`p-5 sm:p-6 rounded-2xl border transition-all ${meta.bg}`}
              >
                <div className="flex items-center justify-between mb-3.5">
                  <div className="flex items-center space-x-2.5">
                    <div className="p-1.5 rounded-lg bg-obsidian-800 border border-obsidian-700">
                      {meta.icon}
                    </div>
                    <h3 className={`text-base font-bold tracking-tight ${meta.color}`}>
                      {section.title}
                    </h3>
                  </div>
                  <span className="text-[10px] font-semibold uppercase tracking-wider px-2 py-0.5 rounded-full bg-obsidian-800/80 text-slate-400 border border-obsidian-700">
                    {meta.badge}
                  </span>
                </div>

                <div className="text-xs sm:text-sm text-slate-300 leading-relaxed pl-0.5">
                  <ReactMarkdown components={markdownComponents}>
                    {sectionContent}
                  </ReactMarkdown>
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
