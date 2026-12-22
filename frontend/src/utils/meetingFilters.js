export const MAX_MEETING_TITLE_LENGTH = 150;

export const DEFAULT_HISTORY_FILTERS = Object.freeze({
  q: '',
  status: 'all',
  date_range: 'all',
  date_from: '',
  date_to: '',
  archived: 'active',
  favorite: 'all',
  pinned: 'all',
});

export const MEETING_STATUS_OPTIONS = Object.freeze([
  { value: 'all', label: 'All statuses' },
  { value: 'completed', label: 'Completed' },
  { value: 'transcribed', label: 'Transcribed' },
  { value: 'uploaded', label: 'Uploaded' },
  { value: 'failed', label: 'Failed' },
]);

export const MEETING_DATE_RANGE_OPTIONS = Object.freeze([
  { value: 'all', label: 'All dates' },
  { value: 'today', label: 'Today' },
  { value: 'yesterday', label: 'Yesterday' },
  { value: 'last_7_days', label: 'Last 7 days' },
  { value: 'this_week', label: 'This week' },
  { value: 'this_month', label: 'This month' },
  { value: 'last_30_days', label: 'Last 30 days' },
  { value: 'custom', label: 'Custom range' },
]);

export function getMeetingDisplayTitle(meeting) {
  if (!meeting) return 'Untitled Meeting';
  const custom = typeof meeting.title === 'string' ? meeting.title.trim() : '';
  if (custom) return custom;
  const derived = typeof meeting.display_title === 'string' ? meeting.display_title.trim() : '';
  if (derived) return derived;
  return meeting.filename || 'Untitled Meeting';
}

export function getLibraryViewKey(filters = {}) {
  if (filters?.archived === 'archived') return 'archived';
  if (filters?.favorite === 'true') return 'favorites';
  if (filters?.pinned === 'true') return 'pinned';
  return 'active';
}

export function hasActiveHistoryFilters(filters = {}) {
  const q = typeof filters?.q === 'string' ? filters.q.trim() : '';
  const status = filters?.status || 'all';
  const dateRange = filters?.date_range || 'all';
  const dateFrom = filters?.date_from || '';
  const dateTo = filters?.date_to || '';
  const archived = filters?.archived || 'active';
  const favorite = filters?.favorite || 'all';
  const pinned = filters?.pinned || 'all';
  return (
    Boolean(q) ||
    status !== 'all' ||
    dateRange !== 'all' ||
    Boolean(dateFrom) ||
    Boolean(dateTo) ||
    archived !== 'active' ||
    favorite !== 'all' ||
    pinned !== 'all'
  );
}

export function hasActiveSearchOrFieldFilters(filters = {}) {
  const q = typeof filters?.q === 'string' ? filters.q.trim() : '';
  const status = filters?.status || 'all';
  const dateRange = filters?.date_range || 'all';
  const dateFrom = filters?.date_from || '';
  const dateTo = filters?.date_to || '';
  return Boolean(q) || status !== 'all' || dateRange !== 'all' || Boolean(dateFrom) || Boolean(dateTo);
}

export function buildMeetingsListUrl(
  baseUrl,
  {
    page = 1,
    per_page,
    q = '',
    status = 'all',
    date_range = 'all',
    date_from = '',
    date_to = '',
    archived = 'active',
    favorite = 'all',
    pinned = 'all',
  } = {}
) {
  const query = new URLSearchParams();
  if (page && Number(page) > 1) {
    query.set('page', String(page));
  }
  if (per_page) {
    query.set('per_page', String(per_page));
  }

  const trimmedQ = typeof q === 'string' ? q.trim() : '';
  if (trimmedQ) {
    query.set('q', trimmedQ);
  }
  if (status && status !== 'all') {
    query.set('status', status);
  }
  if (archived && archived !== 'active') {
    query.set('archived', archived);
  }
  if (favorite && favorite !== 'all') {
    query.set('favorite', favorite);
  }
  if (pinned && pinned !== 'all') {
    query.set('pinned', pinned);
  }

  const trimmedFrom = typeof date_from === 'string' ? date_from.trim() : '';
  const trimmedTo = typeof date_to === 'string' ? date_to.trim() : '';
  if (trimmedFrom || trimmedTo) {
    if (trimmedFrom) query.set('date_from', trimmedFrom);
    if (trimmedTo) query.set('date_to', trimmedTo);
  } else if (date_range && date_range !== 'all' && date_range !== 'custom') {
    query.set('date_range', date_range);
  }

  const qs = query.toString();
  return qs ? `${baseUrl}?${qs}` : baseUrl;
}

export function buildBulkMeetingsUrl(baseMeetingsUrl) {
  return `${baseMeetingsUrl}/bulk`;
}

export function buildMeetingRenameUrl(baseMeetingsUrl, meetingId) {
  return `${baseMeetingsUrl}/${meetingId}/rename`;
}
