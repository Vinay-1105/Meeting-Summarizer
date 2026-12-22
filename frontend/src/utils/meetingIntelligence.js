export const MAX_QA_QUESTION_CHARS = 500;
export const MAX_QA_HISTORY_TURNS = 4;
export const MAX_QA_HISTORY_ANSWER_CHARS = 1500;
export const MAX_QA_HISTORY_TOTAL_CHARS = 4000;

export const STARTER_QUESTIONS = Object.freeze([
  'What were the main decisions made in this meeting?',
  'What blockers or risks were raised?',
  'What deadlines or target dates were mentioned?',
  'Who owns the agreed follow-up steps?',
]);

/**
 * Build the Phase 8 Q&A endpoint URL without altering frontend/src/config.js.
 */
export function buildMeetingAskUrl(meetingsBaseUrl, meetingId) {
  return `${meetingsBaseUrl}/${meetingId}/ask`;
}

/**
 * Build the Phase 8 structured intelligence endpoint URL without altering frontend/src/config.js.
 */
export function buildMeetingIntelligenceUrl(meetingsBaseUrl, meetingId) {
  return `${meetingsBaseUrl}/${meetingId}/intelligence`;
}

/**
 * Trim session Q&A history strictly within backend limits (<= 4 turns,
 * <= 500 chars/question, <= 1500 chars/answer, <= 4000 chars total).
 */
export function trimQaHistoryForApi(turns = []) {
  if (!Array.isArray(turns) || turns.length === 0) {
    return [];
  }

  const normalized = [];
  for (const turn of turns) {
    if (!turn || typeof turn !== 'object') continue;
    const q = typeof turn.question === 'string' ? turn.question.trim() : '';
    const a = typeof turn.answer === 'string' ? turn.answer.trim() : '';
    if (!q || !a) continue;
    normalized.push({
      question: q.slice(0, MAX_QA_QUESTION_CHARS),
      answer: a.slice(0, MAX_QA_HISTORY_ANSWER_CHARS),
    });
  }

  const cappedTurns = normalized.slice(-MAX_QA_HISTORY_TURNS);
  let totalChars = cappedTurns.reduce(
    (sum, item) => sum + item.question.length + item.answer.length,
    0
  );

  while (cappedTurns.length > 0 && totalChars > MAX_QA_HISTORY_TOTAL_CHARS) {
    const removed = cappedTurns.shift();
    totalChars -= removed.question.length + removed.answer.length;
  }

  return cappedTurns;
}

/**
 * Normalize text for deterministic action-item duplicate detection.
 */
export function normalizeTaskComparisonText(text) {
  return String(text || '')
    .toLowerCase()
    .replace(/[^\w\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * Format an ActionableInsight into a clean <= 600-char ActionItem description.
 */
export function buildActionItemFromInsight(insight) {
  if (!insight || typeof insight !== 'object') {
    return '';
  }
  const title = typeof insight.title === 'string' ? insight.title.trim() : '';
  const recommendation = typeof insight.recommendation === 'string' ? insight.recommendation.trim() : '';
  if (!recommendation) {
    return title.slice(0, 600);
  }
  if (!title || recommendation.toLowerCase().startsWith(title.toLowerCase())) {
    return recommendation.slice(0, 600);
  }
  const combined = `${title}: ${recommendation}`;
  return combined.length <= 600 ? combined : recommendation.slice(0, 600);
}

/**
 * Check whether an actionable insight already matches a persisted ActionItem in the meeting.
 */
export function isInsightAlreadyAdded(insight, actionItems = []) {
  if (!insight || !Array.isArray(actionItems) || actionItems.length === 0) {
    return false;
  }
  const normRec = normalizeTaskComparisonText(insight.recommendation);
  const normCombined = normalizeTaskComparisonText(buildActionItemFromInsight(insight));
  if (!normRec && !normCombined) {
    return false;
  }

  return actionItems.some((item) => {
    const normExisting = normalizeTaskComparisonText(item?.description);
    if (!normExisting) return false;
    return (
      normExisting === normRec ||
      normExisting === normCombined ||
      (normRec.length >= 16 && normExisting.includes(normRec)) ||
      (normExisting.length >= 16 && normCombined.includes(normExisting))
    );
  });
}

/**
 * Find the best matching transcript segment index for a verified citation timestamp or quote.
 * Never fabricates timestamps; returns -1 if segments are absent or unmatchable.
 */
export function findTargetSegmentIndex(segments = [], targetSeconds = null, fallbackQuote = null) {
  if (!Array.isArray(segments) || segments.length === 0) {
    return -1;
  }

  if (
    targetSeconds !== null &&
    targetSeconds !== undefined &&
    targetSeconds !== '' &&
    Number.isFinite(Number(targetSeconds))
  ) {
    const numericTarget = Number(targetSeconds);
    const containingIdx = segments.findIndex((seg) => {
      const start = Number(seg?.start ?? 0);
      const end = Number(seg?.end ?? start);
      return numericTarget >= start - 0.5 && numericTarget <= Math.max(start, end) + 0.5;
    });
    if (containingIdx !== -1) {
      return containingIdx;
    }

    let nearestIdx = 0;
    let bestDiff = Infinity;
    segments.forEach((seg, idx) => {
      const start = Number(seg?.start ?? 0);
      const diff = Math.abs(numericTarget - start);
      if (diff < bestDiff) {
        bestDiff = diff;
        nearestIdx = idx;
      }
    });
    return nearestIdx;
  }

  const normalizedQuote = normalizeTaskComparisonText(fallbackQuote);
  if (normalizedQuote.length >= 4) {
    const quoteMatchIdx = segments.findIndex((seg) =>
      normalizeTaskComparisonText(seg?.text).includes(normalizedQuote)
    );
    if (quoteMatchIdx !== -1) {
      return quoteMatchIdx;
    }
  }

  return -1;
}

/**
 * Format verified timestamp seconds or label consistently as MM:SS without inventing missing values.
 */
export function formatVerifiedTimestamp(timestampLabel = null, seconds = null) {
  if (typeof timestampLabel === 'string' && timestampLabel.trim()) {
    return timestampLabel.trim();
  }
  if (seconds !== null && seconds !== undefined && Number.isFinite(Number(seconds))) {
    const safeSec = Math.max(0, Math.floor(Number(seconds)));
    const mins = Math.floor(safeSec / 60);
    const secs = safeSec % 60;
    return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
  }
  return null;
}

/**
 * Create a state handler that ignores stale or aborted async updates across meeting switches.
 */
export function isCurrentMeetingResponse({
  isMounted,
  aborted,
  requestId,
  latestRequestId,
  targetMeetingId,
  activeMeetingId,
}) {
  return Boolean(
    isMounted &&
      !aborted &&
      requestId === latestRequestId &&
      targetMeetingId === activeMeetingId
  );
}
