const MS_PER_DAY = 86400000;

export const DATE_GROUP_ORDER = [
  'today',
  'yesterday',
  'this_week',
  'last_week',
  'earlier_this_month',
  'last_month',
  'earlier_this_year',
  'older',
  'undated',
];

export const DATE_GROUP_LABELS = {
  today: 'Today',
  yesterday: 'Yesterday',
  this_week: 'This Week',
  last_week: 'Last Week',
  earlier_this_month: 'Earlier This Month',
  last_month: 'Last Month',
  earlier_this_year: 'Earlier This Year',
  older: 'Older',
  undated: 'Undated',
};

const IST_CALENDAR_FORMATTER = new Intl.DateTimeFormat('en-CA', {
  timeZone: 'Asia/Kolkata',
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
});

export function parseMeetingTimestamp(value) {
  if (value == null || value === '') return null;
  let date;
  if (value instanceof Date) {
    date = value;
  } else if (typeof value === 'string') {
    const trimmed = value.trim();
    if (!trimmed) return null;
    const normalized = /(Z|[+-]\d{2}:?\d{2})$/i.test(trimmed)
      ? trimmed
      : `${trimmed.replace(' ', 'T')}Z`;
    date = new Date(normalized);
  } else if (typeof value === 'number' && Number.isFinite(value)) {
    date = new Date(value);
  } else {
    return null;
  }

  if (Number.isNaN(date.getTime())) return null;
  return date;
}

export function getIstCalendarParts(value) {
  const date = parseMeetingTimestamp(value);
  if (!date) return null;

  const formatted = IST_CALENDAR_FORMATTER.format(date);
  const [yearStr, monthStr, dayStr] = formatted.split('-');
  const year = Number(yearStr);
  const month = Number(monthStr);
  const day = Number(dayStr);

  if (!Number.isFinite(year) || !Number.isFinite(month) || !Number.isFinite(day)) {
    return null;
  }

  const dayUtcMs = Date.UTC(year, month - 1, day);
  // Monday = 0 ... Sunday = 6
  const dowMon0 = (new Date(dayUtcMs).getUTCDay() + 6) % 7;

  return { year, month, day, dayUtcMs, dowMon0 };
}

export function classifyMeetingDateGroup(createdAt, referenceDate = new Date()) {
  const itemParts = getIstCalendarParts(createdAt);
  if (!itemParts) return 'undated';

  const refParts = getIstCalendarParts(referenceDate) ?? getIstCalendarParts(new Date());
  if (!refParts) return 'undated';

  const diffDays = Math.round((refParts.dayUtcMs - itemParts.dayUtcMs) / MS_PER_DAY);
  if (diffDays <= 0) {
    return 'today';
  }
  if (diffDays === 1) {
    return 'yesterday';
  }

  const thisWeekStartMs = refParts.dayUtcMs - refParts.dowMon0 * MS_PER_DAY;
  if (itemParts.dayUtcMs >= thisWeekStartMs) {
    return 'this_week';
  }

  const lastWeekStartMs = thisWeekStartMs - 7 * MS_PER_DAY;
  if (itemParts.dayUtcMs >= lastWeekStartMs) {
    return 'last_week';
  }

  if (itemParts.year === refParts.year && itemParts.month === refParts.month) {
    return 'earlier_this_month';
  }

  const refTotalMonths = refParts.year * 12 + (refParts.month - 1);
  const itemTotalMonths = itemParts.year * 12 + (itemParts.month - 1);
  if (refTotalMonths - itemTotalMonths === 1) {
    return 'last_month';
  }

  if (itemParts.year === refParts.year) {
    return 'earlier_this_year';
  }

  return 'older';
}

export function groupMeetingsByDate(meetings = [], options = {}) {
  const { referenceDate = new Date(), preserveOrder = true } = options;
  const buckets = Object.fromEntries(DATE_GROUP_ORDER.map((id) => [id, []]));

  for (const meeting of meetings) {
    const groupId = classifyMeetingDateGroup(meeting?.created_at, referenceDate);
    buckets[groupId].push(meeting);
  }

  const groups = [];
  for (const id of DATE_GROUP_ORDER) {
    const items = buckets[id];
    if (items.length === 0) continue;
    groups.push({
      id,
      label: DATE_GROUP_LABELS[id],
      items: preserveOrder ? items : [...items],
    });
  }
  return groups;
}

export function getMeetingStatusKey(meeting) {
  if (!meeting) return 'uploaded';
  const hasSummary = meeting.has_summary ?? Boolean(meeting.summary);
  if (hasSummary) return 'summary_ready';
  const hasTranscript = meeting.has_transcript ?? Boolean(meeting.transcript);
  if (hasTranscript) return 'transcribed';
  if (meeting.status === 'failed') return 'failed';
  return 'uploaded';
}
