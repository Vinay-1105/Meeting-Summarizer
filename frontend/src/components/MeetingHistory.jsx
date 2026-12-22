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
  X,
  Pin,
  Star,
  Archive,
  ArchiveRestore,
  Pencil,
  Check,
  CheckSquare,
  Square,
  MoreHorizontal
} from 'lucide-react';
import { formatIST } from '../utils/formatters';
import {
  groupMeetingsByDate,
  getMeetingStatusKey,
  parseMeetingTimestamp,
} from '../utils/dateGrouping';
import {
  DEFAULT_HISTORY_FILTERS,
  MAX_MEETING_TITLE_LENGTH,
  MEETING_DATE_RANGE_OPTIONS,
  MEETING_STATUS_OPTIONS,
  getLibraryViewKey,
  getMeetingDisplayTitle,
  hasActiveHistoryFilters,
  hasActiveSearchOrFieldFilters,
} from '../utils/meetingFilters';

export const HISTORY_SEARCH_DEBOUNCE_MS = 300;

const STATUS_META = {
  summary_ready: { label: 'Summary Ready', dot: 'bg-accent', text: 'text-secondary' },
  transcribed: { label: 'Transcribed', dot: 'bg-accent-secondary', text: 'text-secondary' },
  failed: { label: 'Failed', dot: 'bg-status-danger', text: 'text-status-danger font-medium' },
  uploaded: { label: 'Uploaded', dot: 'bg-muted', text: 'text-secondary' },
};

const LIBRARY_VIEWS = [
  { id: 'active', shortLabel: 'Active', label: 'Active', ariaLabel: 'Active meetings' },
  { id: 'favorites', shortLabel: 'Favs', label: 'Favourites', ariaLabel: 'Favourite meetings' },
  { id: 'pinned', shortLabel: 'Pinned', label: 'Pinned', ariaLabel: 'Pinned meetings' },
  { id: 'archived', shortLabel: 'Archive', label: 'Archived', ariaLabel: 'Archived meetings' },
];

function MeetingRow({
  meeting,
  isSelected,
  isChecked = false,
  isSelectionMode = false,
  isRenaming = false,
  onToggleSelect,
  onSelect,
  onTogglePin,
  onToggleFavorite,
  onToggleArchive,
  onStartRename,
  onCancelRename,
  onSaveRename,
  onRequestDelete,
  comfortable = false,
}) {
  const [menuOpen, setMenuOpen] = useState(false);
  const [draftTitle, setDraftTitle] = useState('');
  const [renameError, setRenameError] = useState(null);
  const [isSavingRename, setIsSavingRename] = useState(false);
  const menuContainerRef = useRef(null);

  const statusKey = getMeetingStatusKey(meeting);
  const statusMeta = STATUS_META[statusKey] || STATUS_META.uploaded;
  const insights = meeting?.task_insights;
  const displayTitle = getMeetingDisplayTitle(meeting);
  const tooltipText =
    meeting?.title && meeting?.filename && meeting.title !== meeting.filename
      ? `${displayTitle} (${meeting.filename})`
      : displayTitle;

  useEffect(() => {
    if (isRenaming) {
      setDraftTitle(displayTitle);
      setRenameError(null);
      setMenuOpen(false);
    }
  }, [isRenaming, displayTitle]);

  useEffect(() => {
    if (!menuOpen) return undefined;
    const handleOutside = (e) => {
      if (menuContainerRef.current && !menuContainerRef.current.contains(e.target)) {
        setMenuOpen(false);
      }
    };
    const handleEsc = (e) => {
      if (e.key === 'Escape') {
        setMenuOpen(false);
      }
    };
    window.addEventListener('mousedown', handleOutside);
    window.addEventListener('keydown', handleEsc);
    return () => {
      window.removeEventListener('mousedown', handleOutside);
      window.removeEventListener('keydown', handleEsc);
    };
  }, [menuOpen]);

  const handleRenameSubmit = async (e) => {
    e.preventDefault();
    e.stopPropagation();
    if (!onSaveRename || isSavingRename) return;
    const trimmed = draftTitle.replace(/[\r\n\t]+/g, ' ').trim();
    if (!trimmed) {
      setRenameError('Title cannot be blank.');
      return;
    }
    if (trimmed.length > MAX_MEETING_TITLE_LENGTH) {
      setRenameError(`Max ${MAX_MEETING_TITLE_LENGTH} characters.`);
      return;
    }
    setIsSavingRename(true);
    setRenameError(null);
    try {
      await onSaveRename(meeting.id, trimmed);
    } catch (err) {
      setRenameError(err?.message || 'Rename failed.');
    } finally {
      setIsSavingRename(false);
    }
  };

  if (isRenaming) {
    return (
      <div
        onClick={(e) => e.stopPropagation()}
        className="rounded-lg bg-elevated border border-accent/60 p-2 space-y-1.5"
      >
        <form onSubmit={handleRenameSubmit} className="flex items-center gap-1">
          <input
            type="text"
            autoFocus
            maxLength={MAX_MEETING_TITLE_LENGTH}
            aria-label={`Edit title for ${displayTitle}`}
            value={draftTitle}
            onChange={(e) => {
              setDraftTitle(e.target.value);
              if (renameError) setRenameError(null);
            }}
            onKeyDown={(e) => {
              if (e.key === 'Escape') {
                e.stopPropagation();
                onCancelRename?.();
              }
            }}
            className="flex-1 min-w-0 h-7 bg-input border border-line rounded px-2 text-xs text-ink focus:outline-none focus:border-accent"
          />
          <button
            type="submit"
            disabled={isSavingRename}
            aria-label="Save title"
            title="Save title"
            className="h-7 w-7 rounded bg-accent hover:bg-accent-hover text-accent-contrast inline-flex items-center justify-center flex-shrink-0 disabled:opacity-50"
          >
            <Check className="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
            onClick={() => onCancelRename?.()}
            aria-label="Cancel rename"
            title="Cancel"
            className="h-7 w-7 rounded bg-surface hover:bg-subtle border border-line text-secondary hover:text-ink inline-flex items-center justify-center flex-shrink-0"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </form>
        {renameError && (
          <p role="alert" className="text-[10px] text-status-danger leading-tight">
            {renameError}
          </p>
        )}
      </div>
    );
  }

  return (
    <div
      className={`relative rounded-lg border-l-2 transition-colors duration-150 group ${
        isChecked
          ? 'bg-accent/10 border-l-accent'
          : isSelected
          ? 'bg-elevated border-l-accent'
          : 'border-l-transparent hover:bg-elevated/60'
      }`}
    >
      <div className="flex items-start min-w-0">
        {onToggleSelect && (
          <button
            type="button"
            role="checkbox"
            aria-checked={isChecked}
            aria-label={`Select ${displayTitle}`}
            title={isChecked ? 'Deselect meeting' : 'Select meeting'}
            onClick={(e) => {
              e.stopPropagation();
              onToggleSelect(meeting.id);
            }}
            className={`mt-2 ml-1.5 p-0.5 rounded transition-opacity duration-150 flex-shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/70 ${
              isSelectionMode || isChecked
                ? 'opacity-100'
                : 'opacity-100 sm:opacity-0 sm:group-hover:opacity-100 sm:group-focus-within:opacity-100 focus-visible:opacity-100'
            } ${isChecked ? 'text-accent' : 'text-muted hover:text-ink'}`}
          >
            {isChecked ? <CheckSquare className="w-3.5 h-3.5" /> : <Square className="w-3.5 h-3.5" />}
          </button>
        )}

        <button
          type="button"
          onClick={() => onSelect(meeting)}
          aria-current={isSelected ? 'true' : undefined}
          title={tooltipText}
          className={`flex-1 min-w-0 ${
            comfortable ? 'py-2.5 pl-2 pr-20' : 'py-2 pl-2 pr-[4.5rem]'
          } text-left flex flex-col space-y-1 rounded-lg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/70`}
        >
          <div className="flex items-center space-x-1.5 min-w-0 w-full">
            {meeting.is_pinned && (
              <Pin
                className="w-3 h-3 text-accent flex-shrink-0"
                aria-label="Pinned"
                title="Pinned meeting"
              />
            )}
            <p
              className={`text-xs font-medium truncate min-w-0 flex-1 ${
                isSelected ? 'text-ink' : 'text-body group-hover:text-ink'
              }`}
            >
              {displayTitle}
            </p>
          </div>

          <div className="flex items-center space-x-1.5 text-[11px] text-secondary min-w-0">
            <span className={`w-1.5 h-1.5 rounded-full flex-shrink-0 ${statusMeta.dot}`} />
            <span className={`whitespace-nowrap flex-shrink-0 ${statusMeta.text}`}>
              {statusMeta.label}
            </span>
            <span className="text-muted/60 flex-shrink-0">·</span>
            <span className="truncate tabular-nums">
              {meeting.created_at ? formatIST(meeting.created_at) : 'Undated'}
            </span>
            {meeting.is_archived && (
              <>
                <span className="text-muted/60 flex-shrink-0">·</span>
                <span className="text-[10px] font-medium text-muted flex-shrink-0">Archived</span>
              </>
            )}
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
      </div>

      {/* Compact Row Organization Actions */}
      <div
        ref={menuContainerRef}
        className="absolute top-1.5 right-1.5 flex items-center space-x-0.5"
      >
        {onToggleFavorite && (
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              onToggleFavorite(meeting);
            }}
            aria-label={
              meeting.is_favorite
                ? `Remove ${displayTitle} from favourites`
                : `Add ${displayTitle} to favourites`
            }
            title={meeting.is_favorite ? 'Remove favourite' : 'Add to favourites'}
            className={`p-1 rounded transition-colors duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/70 ${
              meeting.is_favorite
                ? 'opacity-100 text-status-warning hover:bg-elevated'
                : 'opacity-100 sm:opacity-0 sm:group-hover:opacity-100 sm:group-focus-within:opacity-100 focus-visible:opacity-100 text-secondary hover:text-status-warning hover:bg-elevated'
            }`}
          >
            <Star className={`w-3.5 h-3.5 ${meeting.is_favorite ? 'fill-current' : ''}`} />
          </button>
        )}

        {(onTogglePin || onStartRename || onToggleArchive || onRequestDelete) && (
          <div className="relative">
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                setMenuOpen((prev) => !prev);
              }}
              aria-label={`More actions for ${displayTitle}`}
              aria-expanded={menuOpen}
              title="Meeting actions"
              className={`p-1 rounded text-secondary hover:text-ink hover:bg-elevated transition-colors duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/70 ${
                menuOpen
                  ? 'opacity-100 bg-elevated text-ink'
                  : 'opacity-100 sm:opacity-0 sm:group-hover:opacity-100 sm:group-focus-within:opacity-100 focus-visible:opacity-100'
              }`}
            >
              <MoreHorizontal className="w-3.5 h-3.5" />
            </button>

            {menuOpen && (
              <div
                role="menu"
                aria-label={`Actions for ${displayTitle}`}
                onClick={(e) => e.stopPropagation()}
                className="absolute right-0 mt-1 w-44 rounded-lg surface-elevated py-1 z-30 text-xs"
              >
                {onTogglePin && (
                  <button
                    type="button"
                    role="menuitem"
                    onClick={() => {
                      setMenuOpen(false);
                      onTogglePin(meeting);
                    }}
                    className="w-full px-3 py-1.5 text-left text-body hover:text-ink hover:bg-elevated flex items-center space-x-2"
                  >
                    <Pin className="w-3.5 h-3.5 text-accent" />
                    <span>{meeting.is_pinned ? 'Unpin meeting' : 'Pin meeting'}</span>
                  </button>
                )}

                {onToggleFavorite && (
                  <button
                    type="button"
                    role="menuitem"
                    onClick={() => {
                      setMenuOpen(false);
                      onToggleFavorite(meeting);
                    }}
                    className="w-full px-3 py-1.5 text-left text-body hover:text-ink hover:bg-elevated flex items-center space-x-2"
                  >
                    <Star className={`w-3.5 h-3.5 text-status-warning ${meeting.is_favorite ? 'fill-current' : ''}`} />
                    <span>{meeting.is_favorite ? 'Remove favourite' : 'Add to favourites'}</span>
                  </button>
                )}

                {onStartRename && (
                  <button
                    type="button"
                    role="menuitem"
                    onClick={() => {
                      setMenuOpen(false);
                      onStartRename(meeting.id);
                    }}
                    className="w-full px-3 py-1.5 text-left text-body hover:text-ink hover:bg-elevated flex items-center space-x-2"
                  >
                    <Pencil className="w-3.5 h-3.5 text-secondary" />
                    <span>Rename</span>
                  </button>
                )}

                {onToggleArchive && (
                  <button
                    type="button"
                    role="menuitem"
                    onClick={() => {
                      setMenuOpen(false);
                      onToggleArchive(meeting);
                    }}
                    className="w-full px-3 py-1.5 text-left text-body hover:text-ink hover:bg-elevated flex items-center space-x-2"
                  >
                    {meeting.is_archived ? (
                      <>
                        <ArchiveRestore className="w-3.5 h-3.5 text-accent" />
                        <span>Restore meeting</span>
                      </>
                    ) : (
                      <>
                        <Archive className="w-3.5 h-3.5 text-secondary" />
                        <span>Archive meeting</span>
                      </>
                    )}
                  </button>
                )}

                {onRequestDelete && (
                  <div className="mt-1 pt-1 border-t border-line-subtle">
                    <button
                      type="button"
                      role="menuitem"
                      onClick={(e) => {
                        setMenuOpen(false);
                        onRequestDelete(e, meeting);
                      }}
                      className="w-full px-3 py-1.5 text-left text-status-danger hover:bg-status-dangerBg flex items-center space-x-2"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                      <span>Delete permanently</span>
                    </button>
                  </div>
                )}
              </div>
            )}
          </div>
        )}

        {onRequestDelete && (
          <button
            type="button"
            onClick={(e) => onRequestDelete(e, meeting)}
            aria-label={`Delete ${displayTitle}`}
            title="Delete meeting recording"
            className="opacity-100 sm:opacity-0 sm:group-hover:opacity-100 sm:group-focus-within:opacity-100 focus-visible:opacity-100 p-1 text-secondary hover:text-status-danger hover:bg-status-dangerBg/60 rounded transition-colors duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-status-danger/70"
          >
            <Trash2 className="w-3.5 h-3.5" />
          </button>
        )}
      </div>
    </div>
  );
}

export default function MeetingHistory({
  meetings = [],
  onSelectMeeting,
  activeMeetingId,
  onDeleteMeeting,
  onUpdateMeetingOrg = null,
  onRenameMeeting = null,
  onBulkAction = null,
  onRefresh,
  isLoading = false,
  error = null,
  pagination = null,
  totalUnfiltered = null,
  libraryCounts = null,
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
  const activeFilters = isServerFiltered
    ? { ...DEFAULT_HISTORY_FILTERS, ...(filters || {}) }
    : localFilters;

  const [searchInput, setSearchInput] = useState(activeFilters.q || '');
  const [showCustomDates, setShowCustomDates] = useState(
    activeFilters.date_range === 'custom' || Boolean(activeFilters.date_from || activeFilters.date_to)
  );
  const [draftDateFrom, setDraftDateFrom] = useState(activeFilters.date_from || '');
  const [draftDateTo, setDraftDateTo] = useState(activeFilters.date_to || '');
  const [dateRangeError, setDateRangeError] = useState(null);

  const [sortOrder, setSortOrder] = useState('newest'); // 'newest' | 'oldest' | 'recent'
  const [collapsedGroups, setCollapsedGroups] = useState({});
  const [isPinnedCollapsed, setIsPinnedCollapsed] = useState(false);
  const [isRecentCollapsed, setIsRecentCollapsed] = useState(false);
  const [isLibraryModalOpen, setIsLibraryModalOpen] = useState(false);

  const [renamingMeetingId, setRenamingMeetingId] = useState(null);
  const [isSelectionMode, setIsSelectionMode] = useState(false);
  const [selectedIds, setSelectedIds] = useState([]);
  const [isBulkPending, setIsBulkPending] = useState(false);
  const [bulkConfirmArchiveIds, setBulkConfirmArchiveIds] = useState(null);
  const [bulkArchiveError, setBulkArchiveError] = useState(null);
  const [orgFeedback, setOrgFeedback] = useState(null);
  const [orgActionError, setOrgActionError] = useState(null);

  const cancelButtonRef = useRef(null);
  const libraryCloseButtonRef = useRef(null);
  const archiveCancelRef = useRef(null);
  const searchDebounceRef = useRef(null);
  const bulkInFlightRef = useRef(false);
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

  // Reconcile selection when visible page changes
  useEffect(() => {
    const visibleIds = new Set(meetings.map((m) => m.id));
    setSelectedIds((prev) => {
      const next = prev.filter((id) => visibleIds.has(id));
      return next.length === prev.length ? prev : next;
    });
  }, [meetings]);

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
    if (!bulkConfirmArchiveIds) return undefined;
    archiveCancelRef.current?.focus();

    const handleKeyDown = (e) => {
      if (e.key === 'Escape' && !isBulkPending) {
        setBulkConfirmArchiveIds(null);
        setBulkArchiveError(null);
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [bulkConfirmArchiveIds, isBulkPending]);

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

  const showTransientFeedback = (msg) => {
    setOrgActionError(null);
    setOrgFeedback(msg);
    setTimeout(() => {
      setOrgFeedback((cur) => (cur === msg ? null : cur));
    }, 2500);
  };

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

  const handleSelectLibraryView = (viewId) => {
    if (searchDebounceRef.current) {
      clearTimeout(searchDebounceRef.current);
      searchDebounceRef.current = null;
    }
    setSelectedIds([]);
    const base = {
      ...activeFiltersRef.current,
      q: searchInput,
      archived: 'active',
      favorite: 'all',
      pinned: 'all',
    };
    if (viewId === 'archived') base.archived = 'archived';
    else if (viewId === 'favorites') base.favorite = 'true';
    else if (viewId === 'pinned') base.pinned = 'true';
    commitFilters(base);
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

  const handleTogglePin = async (meeting) => {
    if (!onUpdateMeetingOrg) return;
    setOrgActionError(null);
    try {
      await onUpdateMeetingOrg(meeting.id, { is_pinned: !meeting.is_pinned });
      showTransientFeedback(!meeting.is_pinned ? 'Meeting pinned.' : 'Meeting unpinned.');
    } catch (err) {
      setOrgActionError(err?.message || 'Failed to update pin status.');
    }
  };

  const handleToggleFavorite = async (meeting) => {
    if (!onUpdateMeetingOrg) return;
    setOrgActionError(null);
    try {
      await onUpdateMeetingOrg(meeting.id, { is_favorite: !meeting.is_favorite });
      showTransientFeedback(!meeting.is_favorite ? 'Added to favourites.' : 'Removed from favourites.');
    } catch (err) {
      setOrgActionError(err?.message || 'Failed to update favourite status.');
    }
  };

  const handleToggleArchive = async (meeting) => {
    if (!onUpdateMeetingOrg) return;
    setOrgActionError(null);
    try {
      await onUpdateMeetingOrg(meeting.id, { is_archived: !meeting.is_archived });
      showTransientFeedback(!meeting.is_archived ? 'Meeting archived.' : 'Meeting restored to library.');
    } catch (err) {
      setOrgActionError(err?.message || 'Failed to update archive status.');
    }
  };

  const handleSaveRename = async (meetingId, trimmedTitle) => {
    if (!onRenameMeeting) return;
    setOrgActionError(null);
    await onRenameMeeting(meetingId, trimmedTitle);
    setRenamingMeetingId(null);
    showTransientFeedback('Meeting renamed.');
  };

  const handleToggleSelectRow = (meetingId) => {
    setSelectedIds((prev) =>
      prev.includes(meetingId) ? prev.filter((id) => id !== meetingId) : [...prev, meetingId]
    );
  };

  const executeBulkAction = async (idsToApply, action) => {
    if (!onBulkAction || !idsToApply?.length || bulkInFlightRef.current) return;
    bulkInFlightRef.current = true;
    setIsBulkPending(true);
    setOrgActionError(null);
    setBulkArchiveError(null);
    try {
      await onBulkAction(idsToApply, action);
      setSelectedIds([]);
      setBulkConfirmArchiveIds(null);
      setBulkArchiveError(null);
      setIsSelectionMode(false);
      showTransientFeedback(`Updated ${idsToApply.length} meeting(s).`);
    } catch (err) {
      const msg = err?.message || 'Bulk action failed.';
      if (action === 'archive') {
        setBulkArchiveError(msg);
      } else {
        setOrgActionError(msg);
      }
    } finally {
      bulkInFlightRef.current = false;
      setIsBulkPending(false);
    }
  };

  const handleCloseBulkArchiveModal = () => {
    if (isBulkPending) return;
    setBulkConfirmArchiveIds(null);
    setBulkArchiveError(null);
  };

  const handleTriggerBulkAction = (action) => {
    if (selectedIds.length === 0 || isBulkPending) return;
    if (action === 'archive') {
      setBulkArchiveError(null);
      setBulkConfirmArchiveIds([...selectedIds]);
      return;
    }
    executeBulkAction(selectedIds, action);
  };

  const normalizedSearch = searchInput.trim().toLowerCase();
  const activeViewKey = getLibraryViewKey(activeFilters);
  const hasFieldFilters = hasActiveSearchOrFieldFilters({
    ...activeFilters,
    q: searchInput,
    date_range: showCustomDates && activeFilters.date_range === 'all' && !activeFilters.date_from && !activeFilters.date_to
      ? 'all'
      : activeFilters.date_range,
  });
  const hasAnyFilterOrView = hasActiveHistoryFilters({
    ...activeFilters,
    q: searchInput,
    date_range: showCustomDates && activeFilters.date_range === 'all' && !activeFilters.date_from && !activeFilters.date_to
      ? 'all'
      : activeFilters.date_range,
  });

  const allRecentMeetings = useMemo(() => {
    if (!Array.isArray(recentlyOpenedIds) || recentlyOpenedIds.length === 0) return [];
    const byId = new Map(meetings.map((m) => [m.id, m]));
    return recentlyOpenedIds.map((id) => byId.get(id)).filter(Boolean);
  }, [meetings, recentlyOpenedIds]);

  // Exclude pinned meetings from Recently Opened strip so pinned records never duplicate
  const recentMeetings = useMemo(
    () => allRecentMeetings.filter((m) => !m.is_pinned),
    [allRecentMeetings]
  );

  const filteredAndSortedMeetings = useMemo(() => {
    const filtered = isServerFiltered
      ? meetings
      : meetings.filter((m) => {
          if (activeFilters.archived === 'active' && m.is_archived) return false;
          if (activeFilters.archived === 'archived' && !m.is_archived) return false;
          if (activeFilters.favorite === 'true' && !m.is_favorite) return false;
          if (activeFilters.pinned === 'true' && !m.is_pinned) return false;
          if (normalizedSearch) {
            const titleMatch = getMeetingDisplayTitle(m).toLowerCase().includes(normalizedSearch);
            const filenameMatch = (m.filename || '').toLowerCase().includes(normalizedSearch);
            if (!titleMatch && !filenameMatch) return false;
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

    const sortSubset = (list) => {
      if (sortOrder === 'oldest') {
        return [...list].sort((a, b) => {
          const ta = parseMeetingTimestamp(a?.created_at)?.getTime() ?? Number.MAX_SAFE_INTEGER;
          const tb = parseMeetingTimestamp(b?.created_at)?.getTime() ?? Number.MAX_SAFE_INTEGER;
          return ta - tb;
        });
      }
      if (sortOrder === 'recent') {
        const rank = new Map(recentlyOpenedIds.map((id, idx) => [id, idx]));
        return [...list].sort((a, b) => {
          const ra = rank.has(a.id) ? rank.get(a.id) : Number.MAX_SAFE_INTEGER;
          const rb = rank.has(b.id) ? rank.get(b.id) : Number.MAX_SAFE_INTEGER;
          if (ra !== rb) return ra - rb;
          const ta = parseMeetingTimestamp(a?.created_at)?.getTime() ?? 0;
          const tb = parseMeetingTimestamp(b?.created_at)?.getTime() ?? 0;
          return tb - ta;
        });
      }
      return list;
    };

    if (sortOrder === 'recent') {
      return sortSubset(filtered);
    }

    // Keep pinned meetings ahead of unpinned meetings while preserving sortOrder within each group
    const pinnedPart = sortSubset(filtered.filter((m) => m.is_pinned));
    const unpinnedPart = sortSubset(filtered.filter((m) => !m.is_pinned));
    return [...pinnedPart, ...unpinnedPart];
  }, [
    isServerFiltered,
    meetings,
    normalizedSearch,
    activeFilters.archived,
    activeFilters.favorite,
    activeFilters.pinned,
    activeFilters.status,
    sortOrder,
    recentlyOpenedIds,
  ]);

  const refTimeMs = useMemo(
    () => (referenceDate instanceof Date ? referenceDate.getTime() : referenceDate),
    [referenceDate]
  );

  const pinnedMeetings = useMemo(
    () => (sortOrder === 'recent' ? [] : filteredAndSortedMeetings.filter((m) => m.is_pinned)),
    [filteredAndSortedMeetings, sortOrder]
  );

  const unpinnedMeetings = useMemo(
    () => (sortOrder === 'recent' ? [] : filteredAndSortedMeetings.filter((m) => !m.is_pinned)),
    [filteredAndSortedMeetings, sortOrder]
  );

  const groupedUnpinnedMeetings = useMemo(() => {
    if (sortOrder === 'recent') return [];
    const ref = refTimeMs !== undefined ? new Date(refTimeMs) : new Date();
    const groups = groupMeetingsByDate(unpinnedMeetings, { referenceDate: ref });
    return sortOrder === 'oldest' ? [...groups].reverse() : groups;
  }, [unpinnedMeetings, sortOrder, refTimeMs]);

  const showPagination = Boolean(pagination && pagination.pages > 1 && onPageChange);
  const showRecentlyOpenedStrip =
    sortOrder === 'newest' && !hasAnyFilterOrView && recentMeetings.length > 0;

  const selectedSet = useMemo(() => new Set(selectedIds), [selectedIds]);
  const visibleRowIds = useMemo(() => filteredAndSortedMeetings.map((m) => m.id), [filteredAndSortedMeetings]);
  const allVisibleSelected =
    visibleRowIds.length > 0 && visibleRowIds.every((id) => selectedSet.has(id));

  const renderRow = (meeting, comfortable, keyPrefix = '') => (
    <MeetingRow
      key={`${keyPrefix}${meeting.id}`}
      meeting={meeting}
      isSelected={activeMeetingId === meeting.id}
      isChecked={selectedSet.has(meeting.id)}
      isSelectionMode={isSelectionMode || selectedIds.length > 0}
      isRenaming={renamingMeetingId === meeting.id}
      onToggleSelect={onBulkAction ? handleToggleSelectRow : null}
      onSelect={(m) => {
        onSelectMeeting(m);
        setIsLibraryModalOpen(false);
      }}
      onTogglePin={onUpdateMeetingOrg ? handleTogglePin : null}
      onToggleFavorite={onUpdateMeetingOrg ? handleToggleFavorite : null}
      onToggleArchive={onUpdateMeetingOrg ? handleToggleArchive : null}
      onStartRename={onRenameMeeting ? (id) => setRenamingMeetingId(id) : null}
      onCancelRename={() => setRenamingMeetingId(null)}
      onSaveRename={onRenameMeeting ? handleSaveRename : null}
      onRequestDelete={handleDeleteClick}
      comfortable={comfortable}
    />
  );

  const renderLibrarySections = (comfortable = false) => {
    if (isLoading && meetings.length === 0) {
      return (
        <div className="text-center py-10 px-3 flex flex-col items-center space-y-2">
          <Loader2 className="w-4 h-4 text-accent animate-spin" />
          <p className="text-xs text-secondary">Loading meeting history...</p>
        </div>
      );
    }

    if (meetings.length === 0 && !hasAnyFilterOrView) {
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
      if (!hasFieldFilters && activeViewKey === 'archived') {
        return (
          <div className="text-center py-10 px-3 flex flex-col items-center space-y-2">
            <Archive className="w-5 h-5 text-muted" />
            <p className="text-xs font-medium text-ink">No archived meetings</p>
            <p className="text-[11px] text-secondary max-w-[210px] leading-relaxed">
              Archived recordings keep their transcripts, summaries, and tasks and can be restored anytime.
            </p>
            <button
              type="button"
              onClick={() => handleSelectLibraryView('active')}
              className="mt-1 px-2.5 py-1 rounded-md bg-elevated hover:bg-subtle border border-line text-[11px] font-medium text-ink transition-colors"
            >
              Back to Active
            </button>
          </div>
        );
      }

      if (!hasFieldFilters && (activeViewKey === 'favorites' || activeViewKey === 'pinned')) {
        return (
          <div className="text-center py-10 px-3 flex flex-col items-center space-y-2">
            {activeViewKey === 'favorites' ? (
              <Star className="w-5 h-5 text-muted" />
            ) : (
              <Pin className="w-5 h-5 text-muted" />
            )}
            <p className="text-xs font-medium text-ink">
              {activeViewKey === 'favorites' ? 'No favourite meetings' : 'No pinned meetings'}
            </p>
            <p className="text-[11px] text-secondary max-w-[210px] leading-relaxed">
              {activeViewKey === 'favorites'
                ? 'Star meetings from the library to reach them quickly here.'
                : 'Pin important meetings to keep them at the top of your library.'}
            </p>
            <button
              type="button"
              onClick={() => handleSelectLibraryView('active')}
              className="mt-1 px-2.5 py-1 rounded-md bg-elevated hover:bg-subtle border border-line text-[11px] font-medium text-ink transition-colors"
            >
              Show Active Meetings
            </button>
          </div>
        );
      }

      return (
        <div className="text-center py-8 px-3 flex flex-col items-center space-y-2">
          <Search className="w-5 h-5 text-muted" />
          <p className="text-xs font-medium text-ink">No matching meetings</p>
          <p className="text-[11px] text-secondary max-w-[210px] leading-relaxed">
            {isServerFiltered
              ? 'No meetings in this view match the active search or filters.'
              : 'Try a different search query or clear active filters.'}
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
          {filteredAndSortedMeetings.map((meeting) => renderRow(meeting, comfortable))}
        </div>
      );
    }

    return (
      <div className="space-y-2.5">
        {pinnedMeetings.length > 0 && (
          <section aria-label="Pinned meetings" className="pb-1.5 border-b border-line-subtle">
            <button
              type="button"
              aria-expanded={!isPinnedCollapsed}
              onClick={() => setIsPinnedCollapsed((prev) => !prev)}
              className="w-full px-2 py-1 flex items-center justify-between text-left rounded-md hover:bg-elevated/50 transition-colors duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/70"
            >
              <span className="inline-flex items-center space-x-1.5 text-[10px] font-semibold uppercase tracking-wider text-accent">
                <Pin className="w-3 h-3" />
                <span>Pinned</span>
              </span>
              <span className="inline-flex items-center space-x-1.5 text-[10px] text-muted tabular-nums">
                <span>{pinnedMeetings.length}</span>
                <ChevronDown
                  className={`w-3 h-3 transition-transform duration-150 ${
                    isPinnedCollapsed ? '-rotate-90' : ''
                  }`}
                />
              </span>
            </button>
            {!isPinnedCollapsed && (
              <div className="mt-1 space-y-0.5">
                {pinnedMeetings.map((meeting) => renderRow(meeting, comfortable, 'pinned-'))}
              </div>
            )}
          </section>
        )}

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
                {recentMeetings.map((meeting) => renderRow(meeting, comfortable, 'recent-'))}
              </div>
            )}
          </section>
        )}

        {groupedUnpinnedMeetings.map((group) => {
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
                  {group.items.map((meeting) => renderRow(meeting, comfortable))}
                </div>
              )}
            </section>
          );
        })}
      </div>
    );
  };

  const renderBulkToolbar = () => {
    if (selectedIds.length === 0 || !onBulkAction) return null;
    const isArchivedView = activeViewKey === 'archived';
    return (
      <div
        role="region"
        aria-label="Bulk meeting actions"
        className="mx-3 mt-2 p-2 rounded-lg bg-elevated border border-accent/40 space-y-1.5 flex-shrink-0"
      >
        <div className="flex items-center justify-between gap-2 text-[11px]">
          <span className="font-semibold text-ink tabular-nums">
            {selectedIds.length} selected
          </span>
          <div className="flex items-center space-x-2">
            {!allVisibleSelected && visibleRowIds.length > 0 && (
              <button
                type="button"
                disabled={isBulkPending}
                onClick={() => setSelectedIds([...visibleRowIds])}
                className="text-accent hover:underline font-medium disabled:opacity-50"
              >
                Select page ({visibleRowIds.length})
              </button>
            )}
            <button
              type="button"
              disabled={isBulkPending}
              onClick={() => {
                setSelectedIds([]);
                setIsSelectionMode(false);
              }}
              className="text-secondary hover:text-ink font-medium disabled:opacity-50"
            >
              Clear
            </button>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-1">
          <button
            type="button"
            disabled={isBulkPending}
            onClick={() => handleTriggerBulkAction('pin')}
            className="px-2 py-1 rounded bg-surface hover:bg-subtle border border-line text-[10px] font-medium text-ink disabled:opacity-50"
          >
            Pin
          </button>
          <button
            type="button"
            disabled={isBulkPending}
            onClick={() => handleTriggerBulkAction('unpin')}
            className="px-2 py-1 rounded bg-surface hover:bg-subtle border border-line text-[10px] font-medium text-secondary hover:text-ink disabled:opacity-50"
          >
            Unpin
          </button>
          <button
            type="button"
            disabled={isBulkPending}
            onClick={() => handleTriggerBulkAction('favorite')}
            className="px-2 py-1 rounded bg-surface hover:bg-subtle border border-line text-[10px] font-medium text-ink disabled:opacity-50"
          >
            Favourite
          </button>
          <button
            type="button"
            disabled={isBulkPending}
            onClick={() => handleTriggerBulkAction('unfavorite')}
            className="px-2 py-1 rounded bg-surface hover:bg-subtle border border-line text-[10px] font-medium text-secondary hover:text-ink disabled:opacity-50"
          >
            Unfavourite
          </button>
          {isArchivedView ? (
            <button
              type="button"
              disabled={isBulkPending}
              onClick={() => handleTriggerBulkAction('restore')}
              className="px-2 py-1 rounded bg-accent hover:bg-accent-hover text-accent-contrast text-[10px] font-semibold disabled:opacity-50"
            >
              Restore
            </button>
          ) : (
            <button
              type="button"
              disabled={isBulkPending}
              onClick={() => handleTriggerBulkAction('archive')}
              className="px-2 py-1 rounded bg-status-dangerBg hover:bg-status-danger/20 border border-status-danger/35 text-status-danger text-[10px] font-semibold disabled:opacity-50"
            >
              Archive
            </button>
          )}
        </div>
      </div>
    );
  };

  const displayedTotal =
    totalUnfiltered ??
    (activeViewKey === 'archived'
      ? libraryCounts?.archived
      : libraryCounts?.active) ??
    pagination?.total ??
    meetings.length;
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
              {onBulkAction && meetings.length > 0 && (
                <button
                  type="button"
                  aria-pressed={isSelectionMode || selectedIds.length > 0}
                  aria-label="Toggle multi-select"
                  title="Select multiple meetings"
                  onClick={() => {
                    if (isSelectionMode || selectedIds.length > 0) {
                      setIsSelectionMode(false);
                      setSelectedIds([]);
                    } else {
                      setIsSelectionMode(true);
                    }
                  }}
                  className={`p-1 rounded-md transition-colors duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/70 ${
                    isSelectionMode || selectedIds.length > 0
                      ? 'bg-elevated text-accent border border-accent/40'
                      : 'text-secondary hover:text-ink hover:bg-elevated'
                  }`}
                >
                  <CheckSquare className="w-3.5 h-3.5" />
                </button>
              )}

              {(meetings.length > 0 || hasAnyFilterOrView) && (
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

          {/* Compact Library Scope Views (Active / Favs / Pinned / Archived) */}
          <div
            role="tablist"
            aria-label="Library view"
            className="grid grid-cols-4 gap-0.5 p-0.5 rounded-md bg-canvas border border-line"
          >
            {LIBRARY_VIEWS.map((view) => {
              const isSelectedView = activeViewKey === view.id;
              return (
                <button
                  key={view.id}
                  type="button"
                  role="tab"
                  aria-selected={isSelectedView}
                  aria-label={view.ariaLabel}
                  onClick={() => handleSelectLibraryView(view.id)}
                  className={`py-1 px-1 rounded text-[10px] font-medium text-center truncate transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/70 ${
                    isSelectedView
                      ? 'bg-elevated text-ink border border-line'
                      : 'text-secondary hover:text-ink border border-transparent'
                  }`}
                >
                  {view.shortLabel}
                </button>
              );
            })}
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
                {allRecentMeetings.length > 0 && <option value="recent">Sort: Recent</option>}
              </select>

              {hasAnyFilterOrView && (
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

            {hasFieldFilters && (
              <p className="text-[10px] text-muted leading-tight tabular-nums">
                {isServerFiltered
                  ? `Showing ${displayedMatched} of ${displayedTotal} matching meetings`
                  : `Showing ${filteredAndSortedMeetings.length} of ${meetings.length} loaded meetings`}
              </p>
            )}
          </div>
        </div>

        {/* Transient organization feedback / error */}
        {orgFeedback && (
          <div role="status" className="mx-3 mt-2 px-2.5 py-1.5 rounded-md bg-elevated border border-accent/40 text-ink text-[11px] flex-shrink-0">
            {orgFeedback}
          </div>
        )}
        {orgActionError && (
          <div role="alert" className="mx-3 mt-2 px-2.5 py-1.5 rounded-md bg-status-dangerBg border border-status-danger/35 text-status-danger text-[11px] flex items-center justify-between gap-2 flex-shrink-0">
            <span className="truncate">{orgActionError}</span>
            <button type="button" onClick={() => setOrgActionError(null)} aria-label="Dismiss action error">
              <X className="w-3 h-3" />
            </button>
          </div>
        )}

        {/* Bulk Action Toolbar */}
        {renderBulkToolbar()}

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
                  {displayedTotal > 0 && (
                    <span className="ml-2 text-xs font-medium text-muted tabular-nums">
                      ({displayedTotal} in view)
                    </span>
                  )}
                </h3>
                <p className="text-xs text-secondary mt-0.5">
                  Organize, pin, favourite, rename, archive, and open recordings grouped by Asia/Kolkata date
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

            <div className="px-5 py-3 border-b border-line-subtle bg-sidebar/50 space-y-2.5 flex-shrink-0">
              <div className="inline-flex flex-wrap gap-1 p-1 rounded-lg bg-canvas border border-line" role="tablist" aria-label="Library modal view">
                {LIBRARY_VIEWS.map((view) => {
                  const isSelectedView = activeViewKey === view.id;
                  const countVal = libraryCounts?.[view.id];
                  return (
                    <button
                      key={view.id}
                      type="button"
                      role="tab"
                      aria-selected={isSelectedView}
                      onClick={() => handleSelectLibraryView(view.id)}
                      className={`px-3 py-1 rounded-md text-xs font-medium transition-colors inline-flex items-center space-x-1.5 ${
                        isSelectedView
                          ? 'bg-elevated text-ink border border-line'
                          : 'text-secondary hover:text-ink border border-transparent'
                      }`}
                    >
                      <span>{view.label}</span>
                      {typeof countVal === 'number' && (
                        <span className="text-[11px] text-muted tabular-nums">{countVal}</span>
                      )}
                    </button>
                  );
                })}
              </div>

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
                  {allRecentMeetings.length > 0 && <option value="recent">Recently Opened</option>}
                </select>

                {hasAnyFilterOrView && (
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

            {renderBulkToolbar()}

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

      {/* Bulk Archive Confirmation Modal */}
      {bulkConfirmArchiveIds && (
        <div
          onClick={handleCloseBulkArchiveModal}
          className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-overlay/75 animate-fade-in"
        >
          <div
            role="dialog"
            aria-modal="true"
            aria-labelledby="bulk-archive-modal-title"
            onClick={(e) => e.stopPropagation()}
            className="surface-elevated rounded-xl p-6 max-w-md w-full space-y-5"
          >
            <div className="flex items-start justify-between gap-3">
              <div className="flex items-center space-x-3">
                <div className="w-9 h-9 rounded-lg bg-elevated border border-line flex items-center justify-center text-accent flex-shrink-0">
                  <Archive className="w-4 h-4" />
                </div>
                <div>
                  <h3 id="bulk-archive-modal-title" className="text-base font-semibold text-ink tracking-tight">
                    Archive {bulkConfirmArchiveIds.length} Selected {bulkConfirmArchiveIds.length === 1 ? 'Meeting' : 'Meetings'}?
                  </h3>
                  <p className="text-xs text-secondary mt-0.5">
                    Transcripts, summaries, audio files, and action items remain intact.
                  </p>
                </div>
              </div>
              <button
                type="button"
                disabled={isBulkPending}
                onClick={handleCloseBulkArchiveModal}
                aria-label="Close bulk archive dialog"
                className="p-1 rounded-lg text-secondary hover:text-ink hover:bg-elevated transition-colors"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {bulkArchiveError && (
              <div
                role="alert"
                className="px-3.5 py-2.5 rounded-lg bg-status-dangerBg border border-status-danger/35 text-status-danger text-xs flex items-start space-x-2"
              >
                <AlertCircle className="w-4 h-4 flex-shrink-0 mt-0.5" />
                <span>{bulkArchiveError}</span>
              </div>
            )}

            <div className="flex items-center justify-end space-x-2.5">
              <button
                ref={archiveCancelRef}
                type="button"
                disabled={isBulkPending}
                onClick={handleCloseBulkArchiveModal}
                className="px-4 py-2 rounded-lg bg-surface hover:bg-elevated text-ink border border-line text-xs font-medium transition-colors"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={isBulkPending}
                onClick={() => executeBulkAction(bulkConfirmArchiveIds, 'archive')}
                className="px-4 py-2 rounded-lg bg-accent hover:bg-accent-hover text-accent-contrast text-xs font-semibold transition-colors disabled:opacity-50"
              >
                {isBulkPending ? 'Archiving...' : 'Archive Selected'}
              </button>
            </div>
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
                {getMeetingDisplayTitle(deleteTargetMeeting)}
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
