import React, { useState, useEffect, useRef, useMemo } from 'react';
import {
  Trash2,
  ChevronRight,
  ChevronLeft,
  ChevronDown,
  RefreshCw,
  Inbox,
  AlertTriangle,
  AlertCircle,
  Loader2,
  Search,
  Maximize2,
  Clock,
  RotateCcw,
  X
} from 'lucide-react';
import { formatIST } from '../utils/formatters';
import {
  groupMeetingsByDate,
  getMeetingStatusKey,
  parseMeetingTimestamp,
} from '../utils/dateGrouping';
import {
  DEFAULT_HISTORY_FILTERS,
  MEETING_DATE_RANGE_OPTIONS,
  MEETING_STATUS_OPTIONS,
  hasActiveHistoryFilters,
} from '../utils/meetingFilters';

export const HISTORY_SEARCH_DEBOUNCE_MS = 300;

const STATUS_META = {
  summary_ready: { label: 'Summary Ready', dot: 'bg-accent', text: 'text-secondary' },
  transcribed: { label: 'Transcribed', dot: 'bg-accent-secondary', text: 'text-secondary' },
  failed: { label: 'Failed', dot: 'bg-status-danger', text: 'text-status-danger font-medium' },
  uploaded: { label: 'Uploaded', dot: 'bg-muted', text: 'text-secondary' },
};

function MeetingRow({
  meeting,
  isSelected,
  onSelect,
  onRequestDelete,
  comfortable = false,
}) {
  const statusKey = getMeetingStatusKey(meeting);
  const statusMeta = STATUS_META[statusKey] || STATUS_META.uploaded;
  const insights = meeting?.task_insights;

  return (
    <div
      className={`relative rounded-lg border-l-2 transition-colors duration-150 group ${
        isSelected
          ? 'bg-elevated border-l-accent'
          : 'border-l-transparent hover:bg-elevated/60'
      }`}
    >
      <button
        type="button"
        onClick={() => onSelect(meeting)}
        aria-current={isSelected ? 'true' : undefined}
        title={meeting.filename}
        className={`w-full ${
          comfortable ? 'py-2.5 pl-3 pr-9' : 'py-2 pl-2.5 pr-2'
        } text-left flex flex-col space-y-1 rounded-lg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/70`}
      >
        <p
          className={`text-xs font-medium truncate w-full ${comfortable ? '' : 'pr-6'} ${
            isSelected ? 'text-ink' : 'text-body group-hover:text-ink'
          }`}
        >
          {meeting.filename}
        </p>

        <div className="flex items-center space-x-1.5 text-[11px] text-secondary min-w-0">
          <span className={`w-1.5 h-1.5 rounded-full flex-shrink-0 ${statusMeta.dot}`} />
          <span className={`whitespace-nowrap flex-shrink-0 ${statusMeta.text}`}>
            {statusMeta.label}
          </span>
          <span className="text-muted/60 flex-shrink-0">·</span>
          <span className="truncate tabular-nums">
            {meeting.created_at ? formatIST(meeting.created_at) : 'Undated'}
          </span>
        </div>

        {insights && insights.total > 0 && (
          <div className="flex items-center space-x-1.5 text-[10px] text-secondary tabular-nums">
            <span>
              {insights.completed}/{insights.total} tasks ({insights.completion_percentage}%)
            </span>
            {insights.overdue > 0 && (
              <>
                <span className="text-muted/60">·</span>
                <span className="text-status-danger font-medium">
                  {insights.overdue} overdue
                </span>
              </>
            )}
          </div>
        )}
      </button>

      {onRequestDelete && (
        <button
          type="button"
          onClick={(e) => onRequestDelete(e, meeting)}
          aria-label={`Delete ${meeting.filename}`}
          title="Delete meeting recording"
          className="absolute top-2 right-1.5 opacity-100 sm:opacity-0 sm:group-hover:opacity-100 focus-visible:opacity-100 p-1 text-secondary hover:text-status-danger hover:bg-status-dangerBg/60 rounded transition-colors duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-status-danger/70"
        >
          <Trash2 className="w-3.5 h-3.5" />
        </button>
      )}
    </div>
  );
}

export default function MeetingHistory({
  meetings = [],
  onSelectMeeting,
  activeMeetingId,
  onDeleteMeeting,
  onRefresh,
  isLoading = false,
  error = null,
  pagination = null,
  totalUnfiltered = null,
  filters = null,
  onChangeFilters = null,
  onResetFilters = null,
  onPageChange,
  recentlyOpenedIds = [],
  searchInputRef = null,
  referenceDate,
}) {
  const isServerFiltered = typeof onChangeFilters === 'function';
  const [deleteTargetMeeting, setDeleteTargetMeeting] = useState(null);
  const [localFilters, setLocalFilters] = useState(() => ({ ...DEFAULT_HISTORY_FILTERS }));
  const activeFilters = isServerFiltered ? { ...DEFAULT_HISTORY_FILTERS, ...(filters || {}) } : localFilters;

  const [searchInput, setSearchInput] = useState(activeFilters.q || '');
  const [showCustomDates, setShowCustomDates] = useState(
    activeFilters.date_range === 'custom' || Boolean(activeFilters.date_from || activeFilters.date_to)
  );
  const [draftDateFrom, setDraftDateFrom] = useState(activeFilters.date_from || '');
  const [draftDateTo, setDraftDateTo] = useState(activeFilters.date_to || '');
  const [dateRangeError, setDateRangeError] = useState(null);

  const [sortOrder, setSortOrder] = useState('newest'); // 'newest' | 'oldest' | 'recent'
  const [collapsedGroups, setCollapsedGroups] = useState({});
  const [isRecentCollapsed, setIsRecentCollapsed] = useState(false);
  const [isLibraryModalOpen, setIsLibraryModalOpen] = useState(false);

  const cancelButtonRef = useRef(null);
  const libraryCloseButtonRef = useRef(null);
  const searchDebounceRef = useRef(null);
  const activeFiltersRef = useRef(activeFilters);
  activeFiltersRef.current = activeFilters;

  useEffect(() => {
    setSearchInput(activeFilters.q || '');
  }, [activeFilters.q]);

  useEffect(() => {
    setDraftDateFrom(activeFilters.date_from || '');
    setDraftDateTo(activeFilters.date_to || '');
    if (activeFilters.date_range === 'custom' || activeFilters.date_from || activeFilters.date_to) {
      setShowCustomDates(true);
    } else if (activeFilters.date_range !== 'custom') {
      setShowCustomDates(false);
      setDateRangeError(null);
    }
  }, [activeFilters.date_range, activeFilters.date_from, activeFilters.date_to]);

  useEffect(() => {
    return () => {
      if (searchDebounceRef.current) {
        clearTimeout(searchDebounceRef.current);
      }
    };
  }, []);

  useEffect(() => {
    if (!deleteTargetMeeting) return undefined;
    cancelButtonRef.current?.focus();

    const handleKeyDown = (e) => {
      if (e.key === 'Escape') {
        setDeleteTargetMeeting(null);
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [deleteTargetMeeting]);

  useEffect(() => {
    if (!isLibraryModalOpen) return undefined;
    libraryCloseButtonRef.current?.focus();

    const handleKeyDown = (e) => {
      if (e.key === 'Escape') {
        setIsLibraryModalOpen(false);
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [isLibraryModalOpen]);

  const handleDeleteClick = (e, meeting) => {
    e.stopPropagation();
    setDeleteTargetMeeting(meeting);
  };

  const handleConfirmDelete = () => {
    if (deleteTargetMeeting && onDeleteMeeting) {
      onDeleteMeeting(deleteTargetMeeting.id);
    }
    setDeleteTargetMeeting(null);
  };

  const handleCancelDelete = () => {
    setDeleteTargetMeeting(null);
  };

  const toggleGroup = (groupId) => {
    setCollapsedGroups((prev) => ({
      ...prev,
      [groupId]: !prev[groupId],
    }));
  };

  const commitFilters = (nextFilters) => {
    if (isServerFiltered) {
      onChangeFilters(nextFilters);
    } else {
      setLocalFilters(nextFilters);
    }
  };

  const handleSearchChange = (value) => {
    setSearchInput(value);
    if (searchDebounceRef.current) {
      clearTimeout(searchDebounceRef.current);
    }
    if (!isServerFiltered) {
      setLocalFilters((prev) => ({ ...prev, q: value }));
      return;
    }
    searchDebounceRef.current = setTimeout(() => {
      commitFilters({
        ...activeFiltersRef.current,
        q: value,
      });
    }, HISTORY_SEARCH_DEBOUNCE_MS);
  };

  const handleSearchSubmitNow = () => {
    if (searchDebounceRef.current) {
      clearTimeout(searchDebounceRef.current);
      searchDebounceRef.current = null;
    }
    commitFilters({
      ...activeFiltersRef.current,
      q: searchInput,
    });
  };

  const handleClearSearch = () => {
    setSearchInput('');
    if (searchDebounceRef.current) {
      clearTimeout(searchDebounceRef.current);
      searchDebounceRef.current = null;
    }
    commitFilters({
      ...activeFiltersRef.current,
      q: '',
    });
  };

  const handleStatusChange = (nextStatus) => {
    if (searchDebounceRef.current) {
      clearTimeout(searchDebounceRef.current);
      searchDebounceRef.current = null;
    }
    commitFilters({
      ...activeFiltersRef.current,
      q: searchInput,
      status: nextStatus,
    });
  };

  const handleDateRangeSelect = (nextRange) => {
    if (searchDebounceRef.current) {
      clearTimeout(searchDebounceRef.current);
      searchDebounceRef.current = null;
    }
    setDateRangeError(null);
    if (nextRange === 'custom') {
      setShowCustomDates(true);
      if (draftDateFrom || draftDateTo) {
        commitFilters({
          ...activeFiltersRef.current,
          q: searchInput,
          date_range: 'custom',
          date_from: draftDateFrom,
          date_to: draftDateTo,
        });
      }
      return;
    }

    setShowCustomDates(false);
    setDraftDateFrom('');
    setDraftDateTo('');
    commitFilters({
      ...activeFiltersRef.current,
      q: searchInput,
      date_range: nextRange,
      date_from: '',
      date_to: '',
    });
  };

  const handleCustomDateChange = (field, value) => {
    if (searchDebounceRef.current) {
      clearTimeout(searchDebounceRef.current);
      searchDebounceRef.current = null;
    }
    const nextFrom = field === 'date_from' ? value : draftDateFrom;
    const nextTo = field === 'date_to' ? value : draftDateTo;
    setDraftDateFrom(nextFrom);
    setDraftDateTo(nextTo);

    if (nextFrom && nextTo && nextFrom > nextTo) {
      setDateRangeError('Start date must be on or before end date.');
      return;
    }

    setDateRangeError(null);
    commitFilters({
      ...activeFiltersRef.current,
      q: searchInput,
      date_range: nextFrom || nextTo ? 'custom' : 'all',
      date_from: nextFrom,
      date_to: nextTo,
    });
  };

  const clearLibraryFilters = () => {
    if (searchDebounceRef.current) {
      clearTimeout(searchDebounceRef.current);
      searchDebounceRef.current = null;
    }
    setSearchInput('');
    setShowCustomDates(false);
    setDraftDateFrom('');
    setDraftDateTo('');
    setDateRangeError(null);
    if (sortOrder === 'recent') setSortOrder('newest');

    if (isServerFiltered) {
      if (typeof onResetFilters === 'function') {
        onResetFilters();
      } else {
        onChangeFilters({ ...DEFAULT_HISTORY_FILTERS });
      }
    } else {
      setLocalFilters({ ...DEFAULT_HISTORY_FILTERS });
    }
  };

  const normalizedSearch = searchInput.trim().toLowerCase();
  const hasActiveFilters = hasActiveHistoryFilters({
    ...activeFilters,
    q: searchInput,
    date_range: showCustomDates && activeFilters.date_range === 'all' && !activeFilters.date_from && !activeFilters.date_to
      ? 'all'
      : activeFilters.date_range,
  });

  const recentMeetings = useMemo(() => {
    if (!Array.isArray(recentlyOpenedIds) || recentlyOpenedIds.length === 0) return [];
    const byId = new Map(meetings.map((m) => [m.id, m]));
    return recentlyOpenedIds.map((id) => byId.get(id)).filter(Boolean);
  }, [meetings, recentlyOpenedIds]);

  const filteredAndSortedMeetings = useMemo(() => {
    const filtered = isServerFiltered
      ? meetings
      : meetings.filter((m) => {
          if (normalizedSearch && !(m.filename || '').toLowerCase().includes(normalizedSearch)) {
            return false;
          }
          if (activeFilters.status !== 'all') {
            const rawStatus = (m.status || '').toLowerCase();
            const statusKey = getMeetingStatusKey(m);
            const matchesCompletedAlias =
              activeFilters.status === 'completed' &&
              (rawStatus === 'completed' || rawStatus === 'summarized' || statusKey === 'summary_ready');
            if (rawStatus !== activeFilters.status && statusKey !== activeFilters.status && !matchesCompletedAlias) {
              return false;
            }
          }
          return true;
        });

    if (sortOrder === 'oldest') {
      return [...filtered].sort((a, b) => {
        const ta = parseMeetingTimestamp(a?.created_at)?.getTime() ?? Number.MAX_SAFE_INTEGER;
        const tb = parseMeetingTimestamp(b?.created_at)?.getTime() ?? Number.MAX_SAFE_INTEGER;
        return ta - tb;
      });
    }

    if (sortOrder === 'recent') {
      const rank = new Map(recentlyOpenedIds.map((id, idx) => [id, idx]));
      return [...filtered].sort((a, b) => {
        const ra = rank.has(a.id) ? rank.get(a.id) : Number.MAX_SAFE_INTEGER;
        const rb = rank.has(b.id) ? rank.get(b.id) : Number.MAX_SAFE_INTEGER;
        if (ra !== rb) return ra - rb;
        const ta = parseMeetingTimestamp(a?.created_at)?.getTime() ?? 0;
        const tb = parseMeetingTimestamp(b?.created_at)?.getTime() ?? 0;
        return tb - ta;
      });
    }

    return filtered;
  }, [isServerFiltered, meetings, normalizedSearch, activeFilters.status, sortOrder, recentlyOpenedIds]);

  const refTimeMs = useMemo(
    () => (referenceDate instanceof Date ? referenceDate.getTime() : referenceDate),
    [referenceDate]
  );

  const groupedMeetings = useMemo(() => {
    if (sortOrder === 'recent') return [];
    const ref = refTimeMs !== undefined ? new Date(refTimeMs) : new Date();
    const groups = groupMeetingsByDate(filteredAndSortedMeetings, { referenceDate: ref });
    return sortOrder === 'oldest' ? [...groups].reverse() : groups;
  }, [filteredAndSortedMeetings, sortOrder, refTimeMs]);

  const showPagination = Boolean(pagination && pagination.pages > 1 && onPageChange);
  const showRecentlyOpenedStrip =
    sortOrder === 'newest' && !hasActiveFilters && recentMeetings.length > 0;

  const renderLibrarySections = (comfortable = false) => {
    if (isLoading && meetings.length === 0) {
      return (
        <div className="text-center py-10 px-3 flex flex-col items-center space-y-2">
          <Loader2 className="w-4 h-4 text-accent animate-spin" />
          <p className="text-xs text-secondary">Loading meeting history...</p>
        </div>
      );
    }

    if (meetings.length === 0 && !hasActiveFilters) {
      return (
        <div className="text-center py-10 px-3 flex flex-col items-center">
          <Inbox className="w-5 h-5 text-muted mb-2" />
          <p className="text-xs font-medium text-ink">No meeting recordings yet</p>
          <p className="text-[11px] text-secondary mt-1 max-w-[200px] leading-relaxed">
            Upload an MP3, WAV, or M4A recording to start building your searchable library.
          </p>
        </div>
      );
    }

    if (filteredAndSortedMeetings.length === 0) {
      return (
        <div className="text-center py-8 px-3 flex flex-col items-center space-y-2">
          <Search className="w-5 h-5 text-muted" />
          <p className="text-xs font-medium text-ink">No matching meetings</p>
          <p className="text-[11px] text-secondary max-w-[210px] leading-relaxed">
            {isServerFiltered
              ? 'No meetings across your library match the active search or filters.'
              : 'Try a different filename or clear the active status filter.'}
          </p>
          <button
            type="button"
            onClick={clearLibraryFilters}
            className="mt-1 px-2.5 py-1 rounded-md bg-elevated hover:bg-subtle border border-line text-[11px] font-medium text-ink inline-flex items-center space-x-1 transition-colors duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/70"
          >
            <RotateCcw className="w-3 h-3" />
            <span>Clear filters</span>
          </button>
        </div>
      );
    }

    if (sortOrder === 'recent') {
      return (
        <div className="space-y-0.5">
          {filteredAndSortedMeetings.map((meeting) => (
            <MeetingRow
              key={meeting.id}
              meeting={meeting}
              isSelected={activeMeetingId === meeting.id}
              onSelect={(m) => {
                onSelectMeeting(m);
                setIsLibraryModalOpen(false);
              }}
              onRequestDelete={handleDeleteClick}
              comfortable={comfortable}
            />
          ))}
        </div>
      );
    }

    return (
      <div className="space-y-2.5">
        {showRecentlyOpenedStrip && (
          <section aria-label="Recently opened meetings" className="pb-1.5 border-b border-line-subtle">
            <button
              type="button"
              aria-expanded={!isRecentCollapsed}
              onClick={() => setIsRecentCollapsed((prev) => !prev)}
              className="w-full px-2 py-1 flex items-center justify-between text-left rounded-md hover:bg-elevated/50 transition-colors duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/70"
            >
              <span className="inline-flex items-center space-x-1.5 text-[10px] font-semibold uppercase tracking-wider text-accent">
                <Clock className="w-3 h-3" />
                <span>Recently Opened</span>
              </span>
              <span className="inline-flex items-center space-x-1.5 text-[10px] text-muted tabular-nums">
                <span>{recentMeetings.length}</span>
                <ChevronDown
                  className={`w-3 h-3 transition-transform duration-150 ${
                    isRecentCollapsed ? '-rotate-90' : ''
                  }`}
                />
              </span>
            </button>
            {!isRecentCollapsed && (
              <div className="mt-1 space-y-0.5">
                {recentMeetings.map((meeting) => (
                  <MeetingRow
                    key={`recent-${meeting.id}`}
                    meeting={meeting}
                    isSelected={activeMeetingId === meeting.id}
                    onSelect={(m) => {
                      onSelectMeeting(m);
                      setIsLibraryModalOpen(false);
                    }}
                    onRequestDelete={handleDeleteClick}
                    comfortable={comfortable}
                  />
                ))}
              </div>
            )}
          </section>
        )}

        {groupedMeetings.map((group) => {
          const isCollapsed = Boolean(collapsedGroups[group.id]);
          return (
            <section
              key={group.id}
              aria-label={`${group.label} meetings`}
              className="pt-0.5"
            >
              <button
                type="button"
                aria-expanded={!isCollapsed}
                onClick={() => toggleGroup(group.id)}
                className="w-full px-2 py-1 flex items-center justify-between text-left rounded-md hover:bg-elevated/50 transition-colors duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/70 group/hdr"
              >
                <span className="inline-flex items-center space-x-1.5 min-w-0">
                  <ChevronDown
                    className={`w-3 h-3 text-muted flex-shrink-0 transition-transform duration-150 ${
                      isCollapsed ? '-rotate-90' : ''
                    }`}
                  />
                  <span className="text-[10px] font-semibold uppercase tracking-wider text-secondary group-hover/hdr:text-ink truncate">
                    {group.label}
                  </span>
                </span>
                <span className="text-[10px] font-medium text-muted tabular-nums flex-shrink-0">
                  {group.items.length}
                </span>
              </button>

              {!isCollapsed && (
                <div className="mt-1 space-y-0.5 border-t border-line-subtle/60 pt-1">
                  {group.items.map((meeting) => (
                    <MeetingRow
                      key={meeting.id}
                      meeting={meeting}
                      isSelected={activeMeetingId === meeting.id}
                      onSelect={(m) => {
                        onSelectMeeting(m);
                        setIsLibraryModalOpen(false);
                      }}
                      onRequestDelete={handleDeleteClick}
                      comfortable={comfortable}
                    />
                  ))}
                </div>
              )}
            </section>
          );
        })}
      </div>
    );
  };

  const displayedTotal = totalUnfiltered ?? pagination?.total ?? meetings.length;
  const displayedMatched = pagination?.total ?? filteredAndSortedMeetings.length;
  const selectDateRangeValue = showCustomDates ? 'custom' : (activeFilters.date_range || 'all');

  return (
    <>
      <div className="flex-1 min-h-0 flex flex-col">
        {/* Pinned Library Header & Compact Toolbar */}
        <div className="px-3 pt-2.5 pb-2 space-y-2 border-b border-line-subtle flex-shrink-0">
          <div className="flex items-center justify-between gap-2">
            <h3 className="text-[11px] font-semibold uppercase tracking-wider text-secondary truncate">
              Meeting History
              {displayedTotal > 0 && (
                <span className="ml-1.5 font-medium text-muted tabular-nums">
                  ({displayedTotal})
                </span>
              )}
            </h3>

            <div className="flex items-center space-x-1 flex-shrink-0">
              {(meetings.length > 0 || hasActiveFilters) && (
                <button
                  type="button"
                  onClick={() => setIsLibraryModalOpen(true)}
                  aria-label="View All Meetings"
                  title="Expand Meeting Library"
                  className="px-1.5 py-0.5 rounded text-[11px] font-medium text-secondary hover:text-ink hover:bg-elevated transition-colors duration-150 inline-flex items-center space-x-1 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/70"
                >
                  <Maximize2 className="w-3 h-3" />
                  <span>View all</span>
                </button>
              )}

              {onRefresh && (
                <button
                  type="button"
                  onClick={onRefresh}
                  disabled={isLoading}
                  aria-label="Sync meeting list"
                  className="p-1 rounded-md text-secondary hover:text-ink hover:bg-elevated transition-colors duration-150 disabled:opacity-40 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/70"
                  title="Sync meeting list"
                >
                  <RefreshCw className={`w-3.5 h-3.5 ${isLoading ? 'animate-spin text-accent' : ''}`} />
                </button>
              )}
            </div>
          </div>

          {/* Search & Filters */}
          <div className="space-y-1.5">
            <div className="relative">
              <Search className="w-3.5 h-3.5 text-muted absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                ref={searchInputRef}
                type="search"
                aria-label="Search meeting history"
                placeholder={isServerFiltered ? 'Search all meetings...' : 'Search loaded meetings...'}
                value={searchInput}
                onChange={(e) => handleSearchChange(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    e.preventDefault();
                    handleSearchSubmitNow();
                  }
                }}
                className="w-full h-7 bg-input border border-line rounded-md pl-7 pr-7 text-xs text-ink placeholder-muted focus:outline-none focus:border-accent transition-colors"
              />
              {searchInput ? (
                <button
                  type="button"
                  onClick={handleClearSearch}
                  aria-label="Clear meeting search"
                  className="absolute right-2 top-1/2 -translate-y-1/2 text-secondary hover:text-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/70 rounded"
                >
                  <X className="w-3 h-3" />
                </button>
              ) : (
                <kbd
                  aria-hidden="true"
                  className="hidden sm:inline-flex items-center justify-center absolute right-2 top-1/2 -translate-y-1/2 px-1 text-[10px] font-mono text-muted border border-line-subtle rounded bg-surface pointer-events-none"
                >
                  /
                </kbd>
              )}
            </div>

            <div className="grid grid-cols-2 gap-1.5">
              <select
                aria-label="Filter by processing status"
                value={activeFilters.status}
                onChange={(e) => handleStatusChange(e.target.value)}
                className="w-full min-w-0 h-7 bg-input border border-line rounded-md px-1.5 text-[11px] text-body focus:outline-none focus:border-accent"
              >
                {MEETING_STATUS_OPTIONS.map((opt) => (
                  <option key={opt.value} value={opt.value}>{opt.label}</option>
                ))}
              </select>

              <select
                aria-label="Filter by date range"
                value={selectDateRangeValue}
                onChange={(e) => handleDateRangeSelect(e.target.value)}
                className="w-full min-w-0 h-7 bg-input border border-line rounded-md px-1.5 text-[11px] text-body focus:outline-none focus:border-accent"
              >
                {MEETING_DATE_RANGE_OPTIONS.map((opt) => (
                  <option key={opt.value} value={opt.value}>{opt.label}</option>
                ))}
              </select>
            </div>

            {showCustomDates && (
              <div className="space-y-1">
                <div className="grid grid-cols-2 gap-1.5">
                  <input
                    type="date"
                    aria-label="Filter meetings from date"
                    value={draftDateFrom}
                    onChange={(e) => handleCustomDateChange('date_from', e.target.value)}
                    className="w-full min-w-0 h-7 bg-input border border-line rounded-md px-1.5 text-[10px] text-body focus:outline-none focus:border-accent"
                  />
                  <input
                    type="date"
                    aria-label="Filter meetings to date"
                    value={draftDateTo}
                    onChange={(e) => handleCustomDateChange('date_to', e.target.value)}
                    className="w-full min-w-0 h-7 bg-input border border-line rounded-md px-1.5 text-[10px] text-body focus:outline-none focus:border-accent"
                  />
                </div>
                {dateRangeError && (
                  <p role="alert" className="text-[10px] text-status-danger leading-tight">
                    {dateRangeError}
                  </p>
                )}
              </div>
            )}

            <div className="flex items-center justify-between gap-1.5">
              <select
                aria-label="Sort loaded meetings"
                value={sortOrder}
                onChange={(e) => setSortOrder(e.target.value)}
                className="flex-1 min-w-0 h-6 bg-input border border-line rounded-md px-1.5 text-[11px] text-secondary focus:outline-none focus:border-accent"
              >
                <option value="newest">Sort: Newest</option>
                <option value="oldest">Sort: Oldest</option>
                {recentMeetings.length > 0 && <option value="recent">Sort: Recent</option>}
              </select>

              {hasActiveFilters && (
                <button
                  type="button"
                  onClick={clearLibraryFilters}
                  aria-label="Reset meeting history filters"
                  title="Clear search & filters"
                  className="h-6 px-2 rounded-md bg-elevated hover:bg-subtle border border-line text-[10px] font-medium text-secondary hover:text-ink transition-colors flex-shrink-0 inline-flex items-center space-x-1 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/70"
                >
                  <RotateCcw className="w-2.5 h-2.5" />
                  <span>Clear</span>
                </button>
              )}
            </div>

            {hasActiveFilters && (
              <p className="text-[10px] text-muted leading-tight tabular-nums">
                {isServerFiltered
                  ? `Showing ${displayedMatched} of ${displayedTotal} matching meetings`
                  : `Showing ${filteredAndSortedMeetings.length} of ${meetings.length} loaded meetings`}
              </p>
            )}
          </div>
        </div>

        {/* Inline error with retry (preserves existing loaded records) */}
        {error && (
          <div
            role="alert"
            className="mx-3 mt-2 p-2.5 rounded-lg bg-status-dangerBg border border-status-danger/35 text-status-danger text-xs flex items-center justify-between gap-2 flex-shrink-0"
          >
            <div className="flex items-center space-x-1.5 min-w-0">
              <AlertCircle className="w-3.5 h-3.5 flex-shrink-0" />
              <span className="truncate">{error}</span>
            </div>
            {onRefresh && (
              <button
                type="button"
                onClick={onRefresh}
                className="px-2 py-0.5 rounded bg-status-danger/15 hover:bg-status-danger/25 border border-status-danger/35 text-status-danger text-[11px] font-medium flex-shrink-0 transition-colors"
              >
                Retry
              </button>
            )}
          </div>
        )}

        {/* Single Predictable Scroll Owner */}
        <div
          className="flex-1 min-h-0 overflow-y-auto px-2 py-2"
          style={{ scrollbarGutter: 'stable' }}
        >
          {renderLibrarySections(false)}
        </div>

        {/* Pinned Pagination Controls */}
        {showPagination && (
          <nav
            aria-label="Meeting history pagination"
            className="px-3 py-2 border-t border-line-subtle flex items-center justify-between text-xs flex-shrink-0"
          >
            <button
              type="button"
              onClick={() => onPageChange(pagination.page - 1)}
              disabled={!pagination.has_prev || isLoading}
              aria-label="Previous meetings page"
              className="px-2 py-1 rounded-md bg-surface hover:bg-elevated border border-line text-ink disabled:opacity-40 disabled:cursor-not-allowed inline-flex items-center space-x-1 transition-colors duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/70"
            >
              <ChevronLeft className="w-3.5 h-3.5" />
              <span>Prev</span>
            </button>

            <span className="text-[11px] font-medium text-secondary tabular-nums">
              Page <strong className="text-ink">{pagination.page}</strong> of{' '}
              <strong className="text-ink">{pagination.pages}</strong>
            </span>

            <button
              type="button"
              onClick={() => onPageChange(pagination.page + 1)}
              disabled={!pagination.has_next || isLoading}
              aria-label="Next meetings page"
              className="px-2 py-1 rounded-md bg-surface hover:bg-elevated border border-line text-ink disabled:opacity-40 disabled:cursor-not-allowed inline-flex items-center space-x-1 transition-colors duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/70"
            >
              <span>Next</span>
              <ChevronRight className="w-3.5 h-3.5" />
            </button>
          </nav>
        )}
      </div>

      {/* Expanded View All Meetings Library Modal */}
      {isLibraryModalOpen && (
        <div
          onClick={() => setIsLibraryModalOpen(false)}
          className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-overlay/75 animate-fade-in"
        >
          <div
            role="dialog"
            aria-modal="true"
            aria-labelledby="library-modal-title"
            onClick={(e) => e.stopPropagation()}
            className="surface-elevated rounded-xl max-w-2xl w-full max-h-[85vh] flex flex-col overflow-hidden"
          >
            <div className="px-5 py-4 border-b border-line-subtle flex items-center justify-between gap-3 flex-shrink-0">
              <div>
                <h3 id="library-modal-title" className="text-base font-semibold text-ink tracking-tight">
                  Meeting Library
                  {pagination?.total > 0 && (
                    <span className="ml-2 text-xs font-medium text-muted tabular-nums">
                      ({pagination.total} total)
                    </span>
                  )}
                </h3>
                <p className="text-xs text-secondary mt-0.5">
                  Browse, filter, and open recordings grouped by Asia/Kolkata date
                </p>
              </div>
              <button
                ref={libraryCloseButtonRef}
                type="button"
                onClick={() => setIsLibraryModalOpen(false)}
                aria-label="Close meeting library modal"
                className="p-1.5 rounded-lg text-secondary hover:text-ink hover:bg-elevated transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/70"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="px-5 py-3 border-b border-line-subtle bg-sidebar/50 space-y-2 flex-shrink-0">
              <div className="flex flex-wrap items-center gap-2">
                <div className="relative flex-1 min-w-[180px]">
                  <Search className="w-3.5 h-3.5 text-muted absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                  <input
                    type="search"
                    aria-label="Search meetings in library"
                    placeholder={isServerFiltered ? 'Search all meetings...' : 'Search filenames on current page...'}
                    value={searchInput}
                    onChange={(e) => handleSearchChange(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') {
                        e.preventDefault();
                        handleSearchSubmitNow();
                      }
                    }}
                    className="w-full h-8 bg-input border border-line rounded-lg pl-8 pr-8 text-xs text-ink placeholder-muted focus:outline-none focus:border-accent"
                  />
                  {searchInput && (
                    <button
                      type="button"
                      onClick={handleClearSearch}
                      aria-label="Clear search"
                      className="absolute right-2.5 top-1/2 -translate-y-1/2 text-secondary hover:text-ink"
                    >
                      <X className="w-3.5 h-3.5" />
                    </button>
                  )}
                </div>

                <select
                  aria-label="Library status filter"
                  value={activeFilters.status}
                  onChange={(e) => handleStatusChange(e.target.value)}
                  className="h-8 bg-input border border-line rounded-lg px-2.5 text-xs text-body focus:outline-none focus:border-accent"
                >
                  {MEETING_STATUS_OPTIONS.map((opt) => (
                    <option key={opt.value} value={opt.value}>{opt.label}</option>
                  ))}
                </select>

                <select
                  aria-label="Library date range filter"
                  value={selectDateRangeValue}
                  onChange={(e) => handleDateRangeSelect(e.target.value)}
                  className="h-8 bg-input border border-line rounded-lg px-2.5 text-xs text-body focus:outline-none focus:border-accent"
                >
                  {MEETING_DATE_RANGE_OPTIONS.map((opt) => (
                    <option key={opt.value} value={opt.value}>{opt.label}</option>
                  ))}
                </select>

                <select
                  aria-label="Library sort order"
                  value={sortOrder}
                  onChange={(e) => setSortOrder(e.target.value)}
                  className="h-8 bg-input border border-line rounded-lg px-2.5 text-xs text-body focus:outline-none focus:border-accent"
                >
                  <option value="newest">Newest</option>
                  <option value="oldest">Oldest</option>
                  {recentMeetings.length > 0 && <option value="recent">Recently Opened</option>}
                </select>

                {hasActiveFilters && (
                  <button
                    type="button"
                    onClick={clearLibraryFilters}
                    className="h-8 px-2.5 rounded-lg bg-elevated hover:bg-subtle border border-line text-xs font-medium text-secondary hover:text-ink inline-flex items-center space-x-1 transition-colors"
                  >
                    <RotateCcw className="w-3 h-3" />
                    <span>Clear</span>
                  </button>
                )}
              </div>

              {showCustomDates && (
                <div className="flex flex-wrap items-center gap-2 text-xs">
                  <label className="inline-flex items-center space-x-1.5 text-secondary">
                    <span>From</span>
                    <input
                      type="date"
                      aria-label="Library from date"
                      value={draftDateFrom}
                      onChange={(e) => handleCustomDateChange('date_from', e.target.value)}
                      className="h-7 bg-input border border-line rounded-md px-2 text-xs text-body focus:outline-none focus:border-accent"
                    />
                  </label>
                  <label className="inline-flex items-center space-x-1.5 text-secondary">
                    <span>To</span>
                    <input
                      type="date"
                      aria-label="Library to date"
                      value={draftDateTo}
                      onChange={(e) => handleCustomDateChange('date_to', e.target.value)}
                      className="h-7 bg-input border border-line rounded-md px-2 text-xs text-body focus:outline-none focus:border-accent"
                    />
                  </label>
                  {dateRangeError && (
                    <span role="alert" className="text-status-danger text-[11px]">{dateRangeError}</span>
                  )}
                </div>
              )}
            </div>

            <div className="flex-1 min-h-0 overflow-y-auto p-4" style={{ scrollbarGutter: 'stable' }}>
              {renderLibrarySections(true)}
            </div>

            {showPagination && (
              <div className="px-5 py-3 border-t border-line-subtle flex items-center justify-between text-xs flex-shrink-0">
                <span className="text-secondary tabular-nums">
                  Page <strong className="text-ink">{pagination.page}</strong> of{' '}
                  <strong className="text-ink">{pagination.pages}</strong>
                </span>
                <div className="flex items-center space-x-2">
                  <button
                    type="button"
                    onClick={() => onPageChange(pagination.page - 1)}
                    disabled={!pagination.has_prev || isLoading}
                    className="px-2.5 py-1 rounded-md bg-surface hover:bg-elevated border border-line text-ink disabled:opacity-40 inline-flex items-center space-x-1"
                  >
                    <ChevronLeft className="w-3.5 h-3.5" />
                    <span>Prev</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => onPageChange(pagination.page + 1)}
                    disabled={!pagination.has_next || isLoading}
                    className="px-2.5 py-1 rounded-md bg-surface hover:bg-elevated border border-line text-ink disabled:opacity-40 inline-flex items-center space-x-1"
                  >
                    <span>Next</span>
                    <ChevronRight className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>
            )}
          </div>
        </div>
      )}

      {/* Delete Confirmation Modal */}
      {deleteTargetMeeting && (
        <div
          onClick={handleCancelDelete}
          className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-overlay/75 animate-fade-in"
        >
          <div
            role="dialog"
            aria-modal="true"
            aria-labelledby="delete-modal-title"
            onClick={(e) => e.stopPropagation()}
            className="surface-elevated rounded-xl p-6 max-w-md w-full space-y-5"
          >
            <div className="flex items-start justify-between gap-3">
              <div className="flex items-center space-x-3">
                <div className="w-9 h-9 rounded-lg bg-status-dangerBg border border-status-danger/35 flex items-center justify-center text-status-danger flex-shrink-0">
                  <AlertTriangle className="w-4 h-4" />
                </div>
                <div>
                  <h3 id="delete-modal-title" className="text-base font-semibold text-ink tracking-tight">
                    Delete Meeting Recording?
                  </h3>
                  <p className="text-xs text-secondary mt-0.5">This action cannot be undone.</p>
                </div>
              </div>
              <button
                type="button"
                onClick={handleCancelDelete}
                aria-label="Close confirmation modal"
                className="p-1 rounded-lg text-secondary hover:text-ink hover:bg-elevated transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/70"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-3.5 rounded-lg bg-canvas border border-line-subtle text-xs text-secondary leading-relaxed">
              <p className="font-medium text-ink truncate mb-1">
                {deleteTargetMeeting.filename}
              </p>
              <p>
                Are you sure you want to delete this meeting? The audio file, transcript, and generated summary will be permanently removed.
              </p>
            </div>

            <div className="flex items-center justify-end space-x-2.5">
              <button
                ref={cancelButtonRef}
                type="button"
                onClick={handleCancelDelete}
                className="px-4 py-2 rounded-lg bg-surface hover:bg-elevated text-ink border border-line text-xs font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/70"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={handleConfirmDelete}
                className="px-4 py-2 rounded-lg bg-status-danger hover:opacity-90 text-white text-xs font-semibold transition-opacity focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-status-danger/70"
              >
                Delete Recording
              </button>
            </div>
          </div>
        </div>
      )}
    </>
  );
}
