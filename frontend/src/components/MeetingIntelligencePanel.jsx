import React, { useState, useRef, useEffect } from 'react';
import {
  MessageSquare,
  Send,
  Loader2,
  AlertCircle,
  RefreshCw,
  CheckCircle2,
  HelpCircle,
  ShieldAlert,
  Lightbulb,
  Plus,
  Check,
  Clock,
  Play,
  Trash2,
  Info,
  X,
} from 'lucide-react';
import { formatIST } from '../utils/formatters';
import {
  MAX_QA_QUESTION_CHARS,
  STARTER_QUESTIONS,
  buildActionItemFromInsight,
  formatVerifiedTimestamp,
  isInsightAlreadyAdded,
} from '../utils/meetingIntelligence';

const CONFIDENCE_STYLES = {
  high: 'bg-status-success/10 text-status-success border-status-success/25',
  medium: 'bg-accent/10 text-accent border-accent/25',
  low: 'bg-status-warning/10 text-status-warning border-status-warning/25',
  none: 'bg-subtle text-secondary border-line',
};

const SEVERITY_STYLES = {
  high: 'bg-status-danger/10 text-status-danger border-status-danger/25',
  medium: 'bg-status-warning/10 text-status-warning border-status-warning/25',
  low: 'bg-accent-secondary/10 text-accent-secondary border-accent-secondary/25',
};

const CATEGORY_LABELS = {
  follow_up: 'Follow-up',
  risk_mitigation: 'Risk mitigation',
  process: 'Process',
  communication: 'Communication',
  technical: 'Technical',
};

function TimestampJumpButton({ timestamp, seconds, quote = null, onSelectCitation, labelPrefix = 'Jump to transcript' }) {
  const tsLabel = formatVerifiedTimestamp(timestamp, seconds);
  if (!tsLabel && !quote) return null;

  if (!tsLabel) {
    return (
      <button
        type="button"
        onClick={() => onSelectCitation?.({ timestamp: null, seconds: null, quote })}
        className="text-left text-xs text-accent hover:underline inline-flex items-start gap-1.5 max-w-full min-w-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/70 rounded"
      >
        <Clock className="w-3 h-3 mt-0.5 flex-shrink-0" />
        <span className="break-words">&ldquo;{quote}&rdquo;</span>
      </button>
    );
  }

  return (
    <button
      type="button"
      onClick={() =>
        onSelectCitation?.({
          timestamp: tsLabel,
          seconds: seconds !== null && seconds !== undefined && Number.isFinite(Number(seconds))
            ? Number(seconds)
            : null,
          quote,
        })
      }
      aria-label={`${labelPrefix} at ${tsLabel}`}
      title={`Jump to ${tsLabel} in transcript`}
      className="font-mono tabular-nums text-[11px] text-accent hover:text-accent-contrast bg-accent/10 hover:bg-accent px-2 py-0.5 rounded border border-accent/25 inline-flex items-center space-x-1 transition-colors flex-shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/70"
    >
      <Play className="w-2.5 h-2.5 fill-current flex-shrink-0" />
      <span>{tsLabel}</span>
    </button>
  );
}

export default function MeetingIntelligencePanel({
  meetingId,
  qaTurns = [],
  isAsking = false,
  askError = null,
  lastFailedQuestion = '',
  onAskQuestion,
  onClearQaHistory,
  onDismissAskError,
  intelligence = null,
  intelligenceCached = false,
  isIntelligenceLoading = false,
  isIntelligenceRefreshing = false,
  intelligenceError = null,
  onRefreshIntelligence,
  onSelectCitation,
  actionItems = [],
  onAddActionItem,
}) {
  const [questionInput, setQuestionInput] = useState('');
  const [addingKey, setAddingKey] = useState(null);
  const [recentlyAddedKeys, setRecentlyAddedKeys] = useState({});
  const [insightErrors, setInsightErrors] = useState({});
  const [addSuccessBanner, setAddSuccessBanner] = useState(null);

  const addingKeyRef = useRef(null);
  const mountedRef = useRef(true);
  const activeMeetingIdRef = useRef(meetingId);

  activeMeetingIdRef.current = meetingId;

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  // Reset local transient insight UI states when switching meetings
  useEffect(() => {
    setQuestionInput('');
    setAddingKey(null);
    addingKeyRef.current = null;
    setRecentlyAddedKeys({});
    setInsightErrors({});
    setAddSuccessBanner(null);
  }, [meetingId]);

  const trimmedQuestion = questionInput.trim();

  const submitQuestion = async (rawText) => {
    const q = (rawText || '').trim();
    if (!q || isAsking || !onAskQuestion) return;
    const submittedMeetingId = meetingId;
    setQuestionInput('');
    const ok = await onAskQuestion(q);
    if (!ok && mountedRef.current && activeMeetingIdRef.current === submittedMeetingId) {
      setQuestionInput((currentValue) => (currentValue.trim() ? currentValue : q));
    }
  };

  const handleFormSubmit = (e) => {
    e.preventDefault();
    submitQuestion(trimmedQuestion);
  };

  const handleAddInsightAsTask = async (insight, idx) => {
    if (!onAddActionItem || !meetingId) return;
    const key = `${meetingId}-${idx}-${insight.title}`;
    if (addingKeyRef.current !== null || recentlyAddedKeys[key] || isInsightAlreadyAdded(insight, actionItems)) {
      return;
    }

    const description = buildActionItemFromInsight(insight);
    if (!description) return;

    addingKeyRef.current = key;
    setAddingKey(key);
    setInsightErrors((prev) => {
      const next = { ...prev };
      delete next[key];
      return next;
    });
    setAddSuccessBanner(null);

    try {
      await onAddActionItem(meetingId, {
        description,
        assignee: 'TBD',
        priority: 'medium',
        deadline: 'TBD',
        is_completed: false,
      });
      if (!mountedRef.current) return;
      setRecentlyAddedKeys((prev) => ({ ...prev, [key]: true }));
      setAddSuccessBanner(`Added "${insight.title}" to Action Items.`);
    } catch (err) {
      if (!mountedRef.current) return;
      setInsightErrors((prev) => ({
        ...prev,
        [key]: err?.message || 'Failed to add action item. Please try again.',
      }));
    } finally {
      addingKeyRef.current = null;
      if (mountedRef.current) {
        setAddingKey(null);
      }
    }
  };

  const decisions = Array.isArray(intelligence?.decisions) ? intelligence.decisions : [];
  const blockers = Array.isArray(intelligence?.blockers) ? intelligence.blockers : [];
  const unresolvedQuestions = Array.isArray(intelligence?.unresolved_questions)
    ? intelligence.unresolved_questions
    : [];
  const actionableInsights = Array.isArray(intelligence?.actionable_insights)
    ? intelligence.actionable_insights
    : [];

  const updatedLabel = intelligence?.updated_at ? formatIST(intelligence.updated_at) : null;

  return (
    <div className="w-full max-w-4xl mx-auto min-w-0 space-y-6">
      {/* Section A: Ask Your Meeting */}
      <section
        aria-label="Ask Your Meeting"
        className="bg-surface rounded-xl p-4 sm:p-6 border border-line space-y-4 min-w-0"
      >
        <div className="flex flex-wrap items-start justify-between gap-3 pb-3 border-b border-line-subtle">
          <div className="min-w-0">
            <div className="flex items-center space-x-2">
              <MessageSquare className="w-4 h-4 text-accent flex-shrink-0" />
              <h2 className="text-base font-semibold text-ink">Ask Your Meeting</h2>
            </div>
            <p className="text-xs text-secondary mt-1">
              Ask factual questions grounded in this meeting&apos;s transcript, summaries, and action items.
            </p>
          </div>

          {qaTurns.length > 0 && onClearQaHistory && (
            <button
              type="button"
              onClick={onClearQaHistory}
              disabled={isAsking}
              aria-label="Clear Q&A conversation"
              className="h-8 px-2.5 rounded-lg bg-canvas hover:bg-elevated border border-line text-xs font-medium text-secondary hover:text-ink inline-flex items-center space-x-1.5 transition-colors disabled:opacity-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/70"
            >
              <Trash2 className="w-3.5 h-3.5" />
              <span>Clear Session</span>
            </button>
          )}
        </div>

        {/* Starter Question Chips */}
        <div className="space-y-1.5">
          <p className="text-[11px] font-medium uppercase tracking-wider text-muted">
            Starter questions
          </p>
          <div className="flex flex-wrap gap-1.5">
            {STARTER_QUESTIONS.map((prompt) => (
              <button
                key={prompt}
                type="button"
                disabled={isAsking}
                onClick={() => submitQuestion(prompt)}
                className="text-left text-xs px-2.5 py-1.5 rounded-lg bg-canvas hover:bg-elevated border border-line text-body hover:text-ink transition-colors disabled:opacity-50 break-words max-w-full focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/70"
              >
                {prompt}
              </button>
            ))}
          </div>
        </div>

        {/* Q&A Conversation History */}
        {qaTurns.length > 0 ? (
          <div
            aria-label="Meeting Q&A conversation history"
            className="space-y-3 max-h-[420px] overflow-y-auto pr-1"
            style={{ scrollbarGutter: 'stable' }}
          >
            {qaTurns.map((turn, idx) => {
              const found = turn.found_in_meeting !== false;
              const confKey = found ? (turn.confidence || 'medium').toLowerCase() : 'none';
              const confClass = CONFIDENCE_STYLES[confKey] || CONFIDENCE_STYLES.medium;
              const citations = Array.isArray(turn.citations) ? turn.citations : [];
              const followUps = Array.isArray(turn.follow_up_suggestions)
                ? turn.follow_up_suggestions
                : [];

              return (
                <article
                  key={turn.id || `${idx}-${turn.question}`}
                  className="rounded-xl border border-line-subtle bg-canvas/60 p-3.5 sm:p-4 space-y-3 min-w-0"
                >
                  {/* User Question */}
                  <div className="flex items-start justify-between gap-2 pb-2 border-b border-line-subtle">
                    <p className="text-xs sm:text-sm font-medium text-ink break-words min-w-0">
                      {turn.question}
                    </p>
                  </div>

                  {/* Grounded Answer & Confidence */}
                  <div className="space-y-2.5 min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      {found ? (
                        <span className="inline-flex items-center space-x-1 text-[11px] font-medium px-2 py-0.5 rounded-md bg-status-success/10 text-status-success border border-status-success/25">
                          <CheckCircle2 className="w-3 h-3" />
                          <span>Found in meeting</span>
                        </span>
                      ) : (
                        <span className="inline-flex items-center space-x-1 text-[11px] font-medium px-2 py-0.5 rounded-md bg-status-warning/10 text-status-warning border border-status-warning/25">
                          <Info className="w-3 h-3" />
                          <span>Not covered in this meeting</span>
                        </span>
                      )}

                      <span
                        className={`inline-flex items-center text-[11px] font-medium px-2 py-0.5 rounded-md border capitalize ${confClass}`}
                      >
                        Confidence: {confKey}
                      </span>

                      {turn.context_truncated && (
                        <span className="text-[11px] text-muted">
                          Partial long-transcript window
                        </span>
                      )}
                    </div>

                    <p className="text-xs sm:text-sm text-body leading-relaxed whitespace-pre-wrap break-words">
                      {turn.answer}
                    </p>

                    {/* Verified Citations */}
                    {citations.length > 0 && (
                      <div className="pt-1 space-y-1.5">
                        <p className="text-[11px] font-medium uppercase tracking-wider text-muted">
                          Verified Citations
                        </p>
                        <ul className="space-y-1.5">
                          {citations.map((cite, cIdx) => {
                            const hasTs = Boolean(
                              formatVerifiedTimestamp(cite.timestamp, cite.seconds)
                            );
                            return (
                              <li
                                key={cIdx}
                                className="flex flex-wrap items-start gap-2 text-xs bg-surface border border-line-subtle rounded-lg px-2.5 py-2 min-w-0"
                              >
                                <TimestampJumpButton
                                  timestamp={cite.timestamp}
                                  seconds={cite.seconds}
                                  quote={cite.quote}
                                  onSelectCitation={onSelectCitation}
                                />
                                {hasTs && cite.quote && (
                                  <span className="text-body italic break-words flex-1 min-w-0">
                                    &ldquo;{cite.quote}&rdquo;
                                  </span>
                                )}
                              </li>
                            );
                          })}
                        </ul>
                      </div>
                    )}

                    {/* Follow-up suggestions */}
                    {followUps.length > 0 && (
                      <div className="pt-1 flex flex-wrap gap-1.5">
                        {followUps.map((sug) => (
                          <button
                            key={sug}
                            type="button"
                            disabled={isAsking}
                            onClick={() => submitQuestion(sug)}
                            className="text-left text-[11px] px-2 py-1 rounded-md bg-elevated hover:bg-subtle border border-line text-secondary hover:text-ink transition-colors disabled:opacity-50 break-words max-w-full"
                          >
                            {sug}
                          </button>
                        ))}
                      </div>
                    )}
                  </div>
                </article>
              );
            })}
          </div>
        ) : (
          !isAsking && (
            <div className="rounded-lg bg-canvas/50 border border-line-subtle px-4 py-5 text-center">
              <p className="text-xs text-secondary">
                No questions asked yet in this session. Choose a starter prompt or ask your own question below.
              </p>
            </div>
          )
        )}

        {/* Loading indicator */}
        {isAsking && (
          <div
            role="status"
            className="px-3.5 py-2.5 rounded-lg bg-elevated/70 border border-line text-xs text-secondary flex items-center space-x-2"
          >
            <Loader2 className="w-3.5 h-3.5 text-accent animate-spin flex-shrink-0" />
            <span>Searching transcript and meeting records...</span>
          </div>
        )}

        {/* Q&A Error + Retry */}
        {askError && (
          <div
            role="alert"
            className="px-3.5 py-2.5 rounded-lg bg-status-dangerBg border border-status-danger/35 text-status-danger text-xs flex flex-wrap items-center justify-between gap-2"
          >
            <div className="flex items-start space-x-2 min-w-0 flex-1">
              <AlertCircle className="w-4 h-4 flex-shrink-0 mt-0.5" />
              <span className="break-words">{askError}</span>
            </div>
            <div className="flex items-center space-x-1.5 flex-shrink-0">
              {lastFailedQuestion && (
                <button
                  type="button"
                  disabled={isAsking}
                  onClick={() => submitQuestion(lastFailedQuestion)}
                  className="px-2.5 py-1 rounded-md bg-status-danger/15 hover:bg-status-danger/25 border border-status-danger/35 text-ink font-medium inline-flex items-center space-x-1 disabled:opacity-50"
                >
                  <RefreshCw className="w-3 h-3" />
                  <span>Retry</span>
                </button>
              )}
              {onDismissAskError && (
                <button
                  type="button"
                  onClick={onDismissAskError}
                  aria-label="Dismiss Q&A error"
                  className="p-1 rounded hover:bg-elevated text-secondary hover:text-ink"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              )}
            </div>
          </div>
        )}

        {/* Question Form */}
        <form onSubmit={handleFormSubmit} className="space-y-1.5">
          <div className="flex flex-col sm:flex-row gap-2">
            <input
              type="text"
              aria-label="Ask a question about this meeting"
              placeholder="Ask about decisions, blockers, timelines, or topics discussed..."
              maxLength={MAX_QA_QUESTION_CHARS}
              value={questionInput}
              onChange={(e) => setQuestionInput(e.target.value)}
              disabled={isAsking}
              className="flex-1 min-w-0 h-9 bg-input border border-line rounded-lg px-3 text-xs sm:text-sm text-ink placeholder-muted focus:outline-none focus:border-accent disabled:opacity-60"
            />
            <button
              type="submit"
              disabled={!trimmedQuestion || isAsking}
              aria-label="Submit question"
              className="h-9 px-4 rounded-lg bg-accent hover:bg-accent-hover text-accent-contrast text-xs sm:text-sm font-semibold inline-flex items-center justify-center space-x-1.5 transition-colors disabled:opacity-50 disabled:cursor-not-allowed flex-shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/70"
            >
              {isAsking ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <Send className="w-3.5 h-3.5" />
              )}
              <span>{isAsking ? 'Asking...' : 'Ask'}</span>
            </button>
          </div>
          {questionInput.length >= MAX_QA_QUESTION_CHARS - 80 && (
            <p className="text-[11px] text-muted text-right tabular-nums">
              {questionInput.length}/{MAX_QA_QUESTION_CHARS}
            </p>
          )}
        </form>
      </section>

      {/* Section B & C: Meeting Intelligence */}
      <section
        aria-label="Meeting Intelligence"
        className="bg-surface rounded-xl p-4 sm:p-6 border border-line space-y-5 min-w-0"
      >
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-4 border-b border-line-subtle">
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <Lightbulb className="w-4 h-4 text-accent flex-shrink-0" />
              <h2 className="text-base font-semibold text-ink">Meeting Intelligence</h2>
              {intelligence && (
                <span
                  className={`text-[11px] font-medium px-2 py-0.5 rounded-md border ${
                    intelligenceCached === 'stale'
                      ? 'bg-status-warning/10 border-status-warning/25 text-status-warning'
                      : 'bg-canvas border-line text-secondary'
                  }`}
                >
                  {intelligenceCached === 'stale'
                    ? 'Refresh recommended'
                    : intelligenceCached
                    ? 'Cached'
                    : 'Fresh'}
                </span>
              )}
            </div>
            <p className="text-xs text-secondary mt-1">
              Transcript-backed decisions, blockers, open questions, and deduplicated AI next-step recommendations.
              {updatedLabel ? ` Updated ${updatedLabel}.` : ''}
            </p>
            {intelligence?.context_truncated && (
              <p className="text-[11px] text-status-warning mt-1">
                Long transcript: intelligence was extracted using head/tail context windowing.
              </p>
            )}
          </div>

          <button
            type="button"
            onClick={() => onRefreshIntelligence?.()}
            disabled={isIntelligenceLoading || isIntelligenceRefreshing}
            aria-label="Refresh meeting intelligence"
            className="h-8 px-3 rounded-lg bg-canvas hover:bg-elevated border border-line text-xs font-medium text-ink inline-flex items-center justify-center space-x-1.5 transition-colors disabled:opacity-50 flex-shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/70"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${isIntelligenceRefreshing ? 'animate-spin text-accent' : ''}`} />
            <span>{isIntelligenceRefreshing ? 'Refreshing...' : 'Refresh'}</span>
          </button>
        </div>

        {/* Non-destructive error banner when refresh fails with preserved cache, or initial load error */}
        {intelligenceError && (
          <div
            role="alert"
            className="px-3.5 py-2.5 rounded-lg bg-status-dangerBg border border-status-danger/35 text-status-danger text-xs flex flex-wrap items-center justify-between gap-2"
          >
            <div className="flex items-start space-x-2 min-w-0 flex-1">
              <AlertCircle className="w-4 h-4 flex-shrink-0 mt-0.5" />
              <span className="break-words">
                {intelligence
                  ? `Refresh failed (${intelligenceError}). Showing previously saved intelligence.`
                  : intelligenceError}
              </span>
            </div>
            {onRefreshIntelligence && (
              <button
                type="button"
                disabled={isIntelligenceLoading || isIntelligenceRefreshing}
                onClick={() => onRefreshIntelligence()}
                className="px-2.5 py-1 rounded-md bg-status-danger/15 hover:bg-status-danger/25 border border-status-danger/35 text-ink font-medium inline-flex items-center space-x-1 flex-shrink-0"
              >
                <RefreshCw className="w-3 h-3" />
                <span>{intelligence ? 'Retry Refresh' : 'Try Again'}</span>
              </button>
            )}
          </div>
        )}

        {/* Action Item Add Success Feedback */}
        {addSuccessBanner && (
          <div
            role="status"
            className="px-3.5 py-2 rounded-lg bg-canvas border border-status-success/40 text-xs text-ink flex items-center justify-between gap-2"
          >
            <div className="flex items-center space-x-2 min-w-0">
              <CheckCircle2 className="w-4 h-4 text-status-success flex-shrink-0" />
              <span className="truncate">{addSuccessBanner}</span>
            </div>
            <button
              type="button"
              onClick={() => setAddSuccessBanner(null)}
              aria-label="Dismiss notification"
              className="text-secondary hover:text-ink"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
        )}

        {/* Initial loading state */}
        {isIntelligenceLoading && !intelligence ? (
          <div className="py-10 text-center flex flex-col items-center justify-center space-y-2.5">
            <Loader2 className="w-6 h-6 text-accent animate-spin" />
            <p className="text-xs sm:text-sm font-medium text-ink">Analyzing meeting intelligence...</p>
            <p className="text-xs text-secondary max-w-md">
              Extracting decisions, blockers, open questions, and distinct next-step recommendations.
            </p>
          </div>
        ) : !intelligence ? (
          <div className="py-8 text-center space-y-3">
            <p className="text-xs sm:text-sm text-secondary">
              No meeting intelligence has been generated for this recording yet.
            </p>
            {onRefreshIntelligence && (
              <button
                type="button"
                onClick={() => onRefreshIntelligence()}
                className="px-3.5 py-2 rounded-lg bg-accent hover:bg-accent-hover text-accent-contrast text-xs font-semibold inline-flex items-center space-x-1.5"
              >
                <Lightbulb className="w-3.5 h-3.5" />
                <span>Generate Insights</span>
              </button>
            )}
          </div>
        ) : (
          <div className="space-y-6">
            {/* 1. Key Decisions */}
            <div className="space-y-2.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center space-x-2">
                  <CheckCircle2 className="w-4 h-4 text-status-success flex-shrink-0" />
                  <h3 className="text-sm font-semibold text-ink">
                    Key Decisions ({decisions.length})
                  </h3>
                </div>
                <span className="text-[11px] px-2 py-0.5 rounded bg-canvas border border-line-subtle text-secondary">
                  Transcript-grounded
                </span>
              </div>

              {decisions.length === 0 ? (
                <p className="text-xs text-secondary px-3 py-2.5 rounded-lg bg-canvas/50 border border-line-subtle">
                  No net-new decisions beyond your existing summaries were found.
                </p>
              ) : (
                <div className="divide-y divide-line-subtle rounded-lg border border-line-subtle bg-canvas/40">
                  {decisions.map((dec, idx) => (
                    <div key={idx} className="p-3.5 space-y-1.5 min-w-0">
                      <div className="flex flex-wrap items-start justify-between gap-2">
                        <p className="text-xs sm:text-sm font-medium text-ink break-words flex-1 min-w-0">
                          {dec.decision}
                        </p>
                        <TimestampJumpButton
                          timestamp={dec.timestamp}
                          seconds={dec.seconds}
                          quote={dec.decision}
                          onSelectCitation={onSelectCitation}
                          labelPrefix="Jump to decision"
                        />
                      </div>
                      {(dec.owner || dec.context) && (
                        <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-secondary">
                          {dec.owner && (
                            <span>
                              Owner: <strong className="text-body font-medium">{dec.owner}</strong>
                            </span>
                          )}
                          {dec.context && <span className="break-words">{dec.context}</span>}
                        </div>
                      )}
                    </div>
                  ))}
                </div>
              )}
            </div>

            {/* 2. Blockers & Risks */}
            <div className="space-y-2.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center space-x-2">
                  <ShieldAlert className="w-4 h-4 text-status-warning flex-shrink-0" />
                  <h3 className="text-sm font-semibold text-ink">
                    Blockers &amp; Risks ({blockers.length})
                  </h3>
                </div>
                <span className="text-[11px] px-2 py-0.5 rounded bg-canvas border border-line-subtle text-secondary">
                  Transcript-grounded
                </span>
              </div>

              {blockers.length === 0 ? (
                <p className="text-xs text-secondary px-3 py-2.5 rounded-lg bg-canvas/50 border border-line-subtle">
                  No explicit blockers or risks were identified in the transcript.
                </p>
              ) : (
                <div className="divide-y divide-line-subtle rounded-lg border border-line-subtle bg-canvas/40">
                  {blockers.map((blk, idx) => {
                    const sev = (blk.severity || 'medium').toLowerCase();
                    const sevClass = SEVERITY_STYLES[sev] || SEVERITY_STYLES.medium;
                    return (
                      <div key={idx} className="p-3.5 space-y-1.5 min-w-0">
                        <div className="flex flex-wrap items-start justify-between gap-2">
                          <div className="flex flex-wrap items-center gap-2 flex-1 min-w-0">
                            <span
                              className={`text-[11px] font-medium px-2 py-0.5 rounded border capitalize flex-shrink-0 ${sevClass}`}
                            >
                              {sev} severity
                            </span>
                            <p className="text-xs sm:text-sm font-medium text-ink break-words min-w-0">
                              {blk.blocker}
                            </p>
                          </div>
                          <TimestampJumpButton
                            timestamp={blk.timestamp}
                            seconds={blk.seconds}
                            quote={blk.blocker}
                            onSelectCitation={onSelectCitation}
                            labelPrefix="Jump to blocker"
                          />
                        </div>
                        {(blk.owner || blk.impact) && (
                          <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-secondary">
                            {blk.owner && (
                              <span>
                                Owner: <strong className="text-body font-medium">{blk.owner}</strong>
                              </span>
                            )}
                            {blk.impact && <span className="break-words">Impact: {blk.impact}</span>}
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              )}
            </div>

            {/* 3. Unresolved Questions */}
            <div className="space-y-2.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center space-x-2">
                  <HelpCircle className="w-4 h-4 text-accent-secondary flex-shrink-0" />
                  <h3 className="text-sm font-semibold text-ink">
                    Unresolved Questions ({unresolvedQuestions.length})
                  </h3>
                </div>
                <span className="text-[11px] px-2 py-0.5 rounded bg-canvas border border-line-subtle text-secondary">
                  Transcript-grounded
                </span>
              </div>

              {unresolvedQuestions.length === 0 ? (
                <p className="text-xs text-secondary px-3 py-2.5 rounded-lg bg-canvas/50 border border-line-subtle">
                  No unanswered open questions were detected.
                </p>
              ) : (
                <div className="divide-y divide-line-subtle rounded-lg border border-line-subtle bg-canvas/40">
                  {unresolvedQuestions.map((uq, idx) => (
                    <div key={idx} className="p-3.5 space-y-1.5 min-w-0">
                      <div className="flex flex-wrap items-start justify-between gap-2">
                        <p className="text-xs sm:text-sm font-medium text-ink break-words flex-1 min-w-0">
                          {uq.question}
                        </p>
                        <TimestampJumpButton
                          timestamp={uq.timestamp}
                          seconds={uq.seconds}
                          quote={uq.question}
                          onSelectCitation={onSelectCitation}
                          labelPrefix="Jump to unresolved question"
                        />
                      </div>
                      {(uq.raised_by || uq.context) && (
                        <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-secondary">
                          {uq.raised_by && (
                            <span>
                              Raised by: <strong className="text-body font-medium">{uq.raised_by}</strong>
                            </span>
                          )}
                          {uq.context && <span className="break-words">{uq.context}</span>}
                        </div>
                      )}
                    </div>
                  ))}
                </div>
              )}
            </div>

            {/* 4. Actionable Insights (AI Recommendations) */}
            <div className="space-y-2.5 pt-2 border-t border-line-subtle">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center space-x-2">
                  <Lightbulb className="w-4 h-4 text-accent flex-shrink-0" />
                  <h3 className="text-sm font-semibold text-ink">
                    Actionable Insights ({actionableInsights.length})
                  </h3>
                </div>
                <span className="text-[11px] px-2 py-0.5 rounded bg-accent/10 border border-accent/25 text-accent font-medium">
                  AI Recommendation
                </span>
              </div>

              {actionableInsights.length === 0 ? (
                <p className="text-xs text-secondary px-3 py-2.5 rounded-lg bg-canvas/50 border border-line-subtle">
                  No additional recommendations beyond your existing action items.
                </p>
              ) : (
                <div className="space-y-2.5">
                  {actionableInsights.map((ins, idx) => {
                    const key = `${meetingId}-${idx}-${ins.title}`;
                    const isAdding = addingKey === key;
                    const alreadyAdded = Boolean(
                      recentlyAddedKeys[key] || isInsightAlreadyAdded(ins, actionItems)
                    );
                    const rowError = insightErrors[key];
                    const catLabel = CATEGORY_LABELS[ins.category] || 'Follow-up';

                    return (
                      <div
                        key={key}
                        className="rounded-lg border border-line-subtle bg-canvas/50 p-3.5 space-y-2 min-w-0"
                      >
                        <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-2.5">
                          <div className="space-y-1 min-w-0 flex-1">
                            <div className="flex flex-wrap items-center gap-2">
                              <span className="text-xs sm:text-sm font-semibold text-ink break-words">
                                {ins.title}
                              </span>
                              <span className="text-[11px] px-2 py-0.5 rounded bg-surface border border-line text-secondary">
                                {catLabel}
                              </span>
                            </div>
                            <p className="text-xs sm:text-sm text-body leading-relaxed break-words">
                              {ins.recommendation}
                            </p>
                            {ins.rationale && (
                              <p className="text-xs text-secondary break-words">
                                Why: {ins.rationale}
                              </p>
                            )}
                          </div>

                          {onAddActionItem && (
                            <button
                              type="button"
                              disabled={alreadyAdded || addingKey !== null}
                              onClick={() => handleAddInsightAsTask(ins, idx)}
                              aria-label={
                                alreadyAdded
                                  ? `${ins.title} already added as action item`
                                  : `Add ${ins.title} as Action Item`
                              }
                              className={`h-8 px-3 rounded-lg text-xs font-medium inline-flex items-center justify-center space-x-1.5 flex-shrink-0 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/70 ${
                                alreadyAdded
                                  ? 'bg-status-success/10 text-status-success border border-status-success/25 cursor-default'
                                  : 'bg-elevated hover:bg-subtle text-ink border border-line disabled:opacity-50 disabled:cursor-not-allowed'
                              }`}
                            >
                              {isAdding ? (
                                <>
                                  <Loader2 className="w-3.5 h-3.5 animate-spin text-accent" />
                                  <span>Adding...</span>
                                </>
                              ) : alreadyAdded ? (
                                <>
                                  <Check className="w-3.5 h-3.5" />
                                  <span>Added</span>
                                </>
                              ) : (
                                <>
                                  <Plus className="w-3.5 h-3.5 text-accent" />
                                  <span>Add as Action Item</span>
                                </>
                              )}
                            </button>
                          )}
                        </div>

                        {rowError && (
                          <div
                            role="alert"
                            className="px-2.5 py-1.5 rounded bg-status-dangerBg border border-status-danger/35 text-status-danger text-xs flex items-center space-x-1.5"
                          >
                            <AlertCircle className="w-3.5 h-3.5 flex-shrink-0" />
                            <span className="break-words">{rowError}</span>
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          </div>
        )}
      </section>
    </div>
  );
}
