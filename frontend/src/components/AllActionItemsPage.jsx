import React, { useState, useEffect, useRef } from 'react';
import {
  ListChecks,
  Search,
  Check,
  Pencil,
  Loader2,
  AlertCircle,
  CheckCircle2,
  RefreshCw,
  ArrowUpRight,
  ChevronLeft,
  ChevronRight,
  RotateCcw,
  X
} from 'lucide-react';

const PRIORITY_STYLES = {
  high: 'bg-status-danger/10 text-status-danger border-status-danger/25',
  medium: 'bg-status-warning/10 text-status-warning border-status-warning/25',
  low: 'bg-accent-secondary/10 text-accent-secondary border-accent-secondary/25',
};

const DEADLINE_STATUS_BADGES = {
  overdue: { label: 'Overdue', className: 'bg-status-danger/10 text-status-danger border-status-danger/25' },
  due_today: { label: 'Due Today', className: 'bg-status-warning/10 text-status-warning border-status-warning/25' },
  upcoming: { label: 'Upcoming', className: 'bg-accent-secondary/10 text-accent-secondary border-accent-secondary/25' },
};

export default function AllActionItemsPage({
  items = [],
  totalCount = 0,
  filteredCount = null,
  assignees = [],
  filters = { status: 'all', priority: 'all', assignee: 'all', deadline: 'all', q: '' },
  pagination = null,
  isLoading = false,
  error = null,
  onChangeFilters,
  onResetFilters,
  onPageChange,
  onRefresh,
  onUpdateActionItem,
  onOpenMeeting,
}) {
  const [pendingIds, setPendingIds] = useState({});
  const [editingId, setEditingId] = useState(null);
  const [editForm, setEditForm] = useState({
    description: '',
    assignee: 'TBD',
    priority: 'medium',
    deadline: 'TBD',
  });
  const [feedbackMessage, setFeedbackMessage] = useState(null);
  const [localError, setLocalError] = useState(null);
  const [searchText, setSearchText] = useState(filters.q || '');

  const searchTimerRef = useRef(null);
  const latestFiltersRef = useRef(filters);
  latestFiltersRef.current = filters;

  useEffect(() => {
    setSearchText(filters.q || '');
  }, [filters.q]);

  useEffect(() => {
    return () => {
      if (searchTimerRef.current) {
        clearTimeout(searchTimerRef.current);
      }
    };
  }, []);

  const hasActiveFilters =
    filters.status !== 'all' ||
    filters.priority !== 'all' ||
    filters.assignee !== 'all' ||
    filters.deadline !== 'all' ||
    Boolean((filters.q || '').trim());

  const displayedMatchCount = filteredCount !== null && filteredCount !== undefined
    ? filteredCount
    : (pagination?.total ?? items.length);

  const showPagination = Boolean(pagination && pagination.pages > 1 && onPageChange);

  const setPending = (id, state) => {
    setPendingIds((prev) => {
      const next = { ...prev };
      if (state) next[id] = true;
      else delete next[id];
      return next;
    });
  };

  const handleToggle = async (item) => {
    if (!onUpdateActionItem || pendingIds[item.id]) return;
    setLocalError(null);
    setFeedbackMessage(null);
    setPending(item.id, true);
    try {
      await onUpdateActionItem(item.meeting_id, item.id, { is_completed: !item.is_completed });
      setFeedbackMessage(!item.is_completed ? 'Marked task as completed.' : 'Marked task as pending.');
      setTimeout(() => setFeedbackMessage(null), 2500);
    } catch (err) {
      setLocalError(err?.message || 'Failed to update task status.');
    } finally {
      setPending(item.id, false);
    }
  };

  const startEdit = (item) => {
    setLocalError(null);
    setEditingId(item.id);
    setEditForm({
      description: item.description,
      assignee: item.assignee || 'TBD',
      priority: (item.priority || 'medium').toLowerCase(),
      deadline: item.deadline || 'TBD',
    });
  };

  const handleSaveEdit = async (e, item) => {
    e.preventDefault();
    if (!editForm.description.trim() || !onUpdateActionItem || pendingIds[item.id]) return;
    setLocalError(null);
    setFeedbackMessage(null);
    setPending(item.id, true);
    try {
      await onUpdateActionItem(item.meeting_id, item.id, {
        description: editForm.description.trim(),
        assignee: editForm.assignee.trim() || 'TBD',
        priority: editForm.priority,
        deadline: editForm.deadline.trim() || 'TBD',
      });
      setEditingId(null);
      setFeedbackMessage('Action item updated and saved.');
      setTimeout(() => setFeedbackMessage(null), 2500);
    } catch (err) {
      setLocalError(err?.message || 'Failed to save action item changes.');
    } finally {
      setPending(item.id, false);
    }
  };

  const updateFilter = (key, value) => {
    onChangeFilters?.({
      ...latestFiltersRef.current,
      [key]: value,
    });
  };

  const handleSearchChange = (value) => {
    setSearchText(value);
    if (searchTimerRef.current) {
      clearTimeout(searchTimerRef.current);
    }
    searchTimerRef.current = setTimeout(() => {
      updateFilter('q', value);
    }, 280);
  };

  const handleClearSearch = () => {
    if (searchTimerRef.current) {
      clearTimeout(searchTimerRef.current);
    }
    setSearchText('');
    updateFilter('q', '');
  };

  return (
    <div className="space-y-5 animate-fade-in">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-4 border-b border-line-subtle">
        <div>
          <div className="flex items-center space-x-2.5 flex-wrap gap-y-1">
            <ListChecks className="w-5 h-5 text-accent flex-shrink-0" />
            <h1 className="text-lg sm:text-xl font-semibold text-ink tracking-tight">
              All Action Items
            </h1>
            <span className="text-xs font-medium px-2 py-0.5 rounded-md bg-surface text-body border border-line tabular-nums">
              {displayedMatchCount} of {totalCount}
            </span>
          </div>
          <p className="text-xs text-secondary mt-1">
            Search, filter, complete, and edit deliverables across every recorded meeting
          </p>
        </div>

        {onRefresh && (
          <button
            type="button"
            onClick={onRefresh}
            disabled={isLoading}
            className="self-start sm:self-auto h-8 px-3 rounded-lg bg-surface hover:bg-elevated border border-line text-xs font-medium text-body hover:text-ink inline-flex items-center space-x-1.5 transition-colors disabled:opacity-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/70"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${isLoading ? 'animate-spin text-accent' : ''}`} />
            <span>Refresh</span>
          </button>
        )}
      </div>

      {/* Search & Filters Card */}
      <section aria-label="Action item filters" className="bg-surface rounded-xl p-4 border border-line space-y-3">
        <div className="relative">
          <Search className="w-4 h-4 text-secondary absolute left-3 top-1/2 -translate-y-1/2" />
          <input
            type="search"
            aria-label="Search task descriptions and meeting titles"
            placeholder="Search task descriptions or meeting titles..."
            value={searchText}
            onChange={(e) => handleSearchChange(e.target.value)}
            className="w-full bg-input border border-line rounded-lg pl-9 pr-9 py-2 text-xs sm:text-sm text-ink placeholder-muted focus:outline-none focus:border-accent"
          />
          {searchText && (
            <button
              type="button"
              onClick={handleClearSearch}
              aria-label="Clear search query"
              className="absolute right-2.5 top-1/2 -translate-y-1/2 text-secondary hover:text-ink"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          )}
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2.5">
          <div>
            <label htmlFor="filter-status" className="block text-[11px] font-medium text-secondary mb-1">
              Status
            </label>
            <select
              id="filter-status"
              value={filters.status}
              onChange={(e) => updateFilter('status', e.target.value)}
              className="w-full bg-input border border-line rounded-lg px-2.5 py-2 text-xs text-ink focus:outline-none focus:border-accent"
            >
              <option value="all">All Statuses</option>
              <option value="pending">Pending</option>
              <option value="completed">Completed</option>
            </select>
          </div>

          <div>
            <label htmlFor="filter-priority" className="block text-[11px] font-medium text-secondary mb-1">
              Priority
            </label>
            <select
              id="filter-priority"
              value={filters.priority}
              onChange={(e) => updateFilter('priority', e.target.value)}
              className="w-full bg-input border border-line rounded-lg px-2.5 py-2 text-xs text-ink focus:outline-none focus:border-accent"
            >
              <option value="all">All Priorities</option>
              <option value="high">High</option>
              <option value="medium">Medium</option>
              <option value="low">Low</option>
            </select>
          </div>

          <div>
            <label htmlFor="filter-assignee" className="block text-[11px] font-medium text-secondary mb-1">
              Assignee
            </label>
            <select
              id="filter-assignee"
              value={filters.assignee}
              onChange={(e) => updateFilter('assignee', e.target.value)}
              className="w-full bg-input border border-line rounded-lg px-2.5 py-2 text-xs text-ink focus:outline-none focus:border-accent"
            >
              <option value="all">All Assignees</option>
              {assignees.map((name) => (
                <option key={name} value={name}>
                  {name}
                </option>
              ))}
            </select>
          </div>

          <div>
            <label htmlFor="filter-deadline" className="block text-[11px] font-medium text-secondary mb-1">
              Deadline
            </label>
            <select
              id="filter-deadline"
              value={filters.deadline}
              onChange={(e) => updateFilter('deadline', e.target.value)}
              className="w-full bg-input border border-line rounded-lg px-2.5 py-2 text-xs text-ink focus:outline-none focus:border-accent"
            >
              <option value="all">All Deadlines</option>
              <option value="overdue">Overdue</option>
              <option value="due_today">Due Today</option>
              <option value="upcoming">Upcoming</option>
            </select>
          </div>
        </div>

        {hasActiveFilters && onResetFilters && (
          <div className="flex justify-end">
            <button
              type="button"
              onClick={() => {
                setSearchText('');
                onResetFilters();
              }}
              className="text-xs text-accent hover:text-accent-hover inline-flex items-center space-x-1 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/70 rounded px-1"
            >
              <RotateCcw className="w-3 h-3" />
              <span>Clear Filters</span>
            </button>
          </div>
        )}
      </section>

      {/* Feedback & Errors */}
      {(error || localError) && (
        <div role="alert" className="px-3.5 py-2.5 rounded-xl bg-status-dangerBg border border-status-danger/35 text-status-danger text-xs flex items-center justify-between gap-3">
          <div className="flex items-center space-x-2">
            <AlertCircle className="w-4 h-4 flex-shrink-0" />
            <span>{localError || error}</span>
          </div>
          {error && onRefresh && (
            <button
              type="button"
              onClick={onRefresh}
              className="px-2.5 py-1 rounded-lg bg-status-danger/15 hover:bg-status-danger/25 border border-status-danger/35 text-status-danger text-xs font-medium inline-flex items-center space-x-1 flex-shrink-0"
            >
              <RefreshCw className="w-3 h-3" />
              <span>Retry</span>
            </button>
          )}
        </div>
      )}

      {feedbackMessage && (
        <div role="status" className="px-3.5 py-2.5 rounded-xl bg-surface border border-status-success/40 text-status-success text-xs flex items-center space-x-2 animate-fade-in">
          <CheckCircle2 className="w-4 h-4 flex-shrink-0" />
          <span>{feedbackMessage}</span>
        </div>
      )}

      {/* Action Items List */}
      {isLoading && items.length === 0 ? (
        <div className="bg-surface rounded-xl p-10 border border-line text-center flex flex-col items-center space-y-2.5">
          <Loader2 className="w-6 h-6 text-accent animate-spin" />
          <p className="text-xs sm:text-sm text-secondary">Loading action items...</p>
        </div>
      ) : items.length === 0 ? (
        <div className="bg-surface rounded-xl p-10 border border-line text-center space-y-2">
          <CheckCircle2 className="w-7 h-7 text-accent/60 mx-auto" />
          <h2 className="text-sm font-semibold text-ink">
            {totalCount === 0 ? 'No action items recorded yet' : 'No matching action items found'}
          </h2>
          <p className="text-xs text-secondary">
            {totalCount === 0
              ? 'Summarize a meeting to extract and manage action items here.'
              : 'Try clearing or adjusting your search query and filters.'}
          </p>
        </div>
      ) : (
        <div className={`bg-surface rounded-xl border border-line divide-y divide-line-subtle overflow-hidden transition-opacity ${isLoading ? 'opacity-70' : 'opacity-100'}`}>
          {items.map((item) => {
            const isSaving = Boolean(pendingIds[item.id]);
            const isEditing = editingId === item.id;
            const deadlineBadge = DEADLINE_STATUS_BADGES[item.deadline_status];

            if (isEditing) {
              return (
                <form
                  key={`${item.meeting_id}-${item.id}`}
                  onSubmit={(e) => handleSaveEdit(e, item)}
                  className="p-4 bg-canvas/60 space-y-3"
                >
                  <div className="text-[11px] text-accent font-medium truncate">
                    Editing task from <span className="font-semibold">{item.meeting_title}</span>
                  </div>
                  <input
                    type="text"
                    required
                    aria-label="Edit task description"
                    value={editForm.description}
                    onChange={(e) => setEditForm((prev) => ({ ...prev, description: e.target.value }))}
                    className="w-full bg-input border border-line rounded-lg px-3 py-2 text-xs sm:text-sm text-ink focus:outline-none focus:border-accent"
                  />
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                    <input
                      type="text"
                      aria-label="Edit assignee"
                      value={editForm.assignee}
                      onChange={(e) => setEditForm((prev) => ({ ...prev, assignee: e.target.value }))}
                      className="bg-input border border-line rounded-lg px-3 py-1.5 text-xs text-ink focus:outline-none focus:border-accent"
                    />
                    <select
                      aria-label="Edit priority"
                      value={editForm.priority}
                      onChange={(e) => setEditForm((prev) => ({ ...prev, priority: e.target.value }))}
                      className="bg-input border border-line rounded-lg px-3 py-1.5 text-xs text-ink focus:outline-none focus:border-accent"
                    >
                      <option value="high">High</option>
                      <option value="medium">Medium</option>
                      <option value="low">Low</option>
                    </select>
                    <input
                      type="text"
                      aria-label="Edit deadline"
                      value={editForm.deadline}
                      onChange={(e) => setEditForm((prev) => ({ ...prev, deadline: e.target.value }))}
                      className="bg-input border border-line rounded-lg px-3 py-1.5 text-xs text-ink focus:outline-none focus:border-accent"
                    />
                  </div>
                  <div className="flex justify-end space-x-2">
                    <button
                      type="button"
                      onClick={() => setEditingId(null)}
                      className="px-3 py-1.5 rounded-lg bg-surface border border-line text-xs text-secondary hover:text-ink"
                    >
                      Cancel
                    </button>
                    <button
                      type="submit"
                      disabled={isSaving}
                      className="px-4 py-1.5 rounded-lg bg-accent hover:bg-accent-hover text-accent-contrast text-xs font-semibold inline-flex items-center space-x-1.5 disabled:opacity-50"
                    >
                      {isSaving && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                      <span>Save Changes</span>
                    </button>
                  </div>
                </form>
              );
            }

            return (
              <div
                key={`${item.meeting_id}-${item.id}`}
                className={`p-3.5 sm:px-4 transition-colors flex flex-col sm:flex-row sm:items-center justify-between gap-3 ${
                  item.is_completed ? 'bg-canvas/40 opacity-75' : 'hover:bg-elevated/40'
                }`}
              >
                <div className="flex items-start space-x-3 flex-1 min-w-0">
                  <button
                    type="button"
                    role="checkbox"
                    aria-checked={Boolean(item.is_completed)}
                    aria-label={`Mark "${item.description}" as ${item.is_completed ? 'pending' : 'completed'}`}
                    disabled={isSaving}
                    onClick={() => handleToggle(item)}
                    className={`mt-0.5 flex-shrink-0 w-[18px] h-[18px] rounded-[5px] flex items-center justify-center border transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/70 ${
                      item.is_completed
                        ? 'bg-accent border-accent text-accent-contrast'
                        : 'border-line-strong bg-canvas hover:border-accent/60'
                    }`}
                  >
                    {isSaving ? (
                      <Loader2 className="w-3 h-3 animate-spin text-accent" />
                    ) : (
                      item.is_completed && <Check className="w-3 h-3 stroke-[3]" />
                    )}
                  </button>

                  <div className="space-y-1.5 flex-1 min-w-0">
                    <p className={`text-xs sm:text-sm font-medium leading-5 max-w-3xl break-words ${
                      item.is_completed ? 'line-through text-secondary' : 'text-ink'
                    }`}>
                      {item.description}
                    </p>

                    <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1.5 text-[11px] text-secondary">
                      {onOpenMeeting ? (
                        <button
                          type="button"
                          onClick={() => onOpenMeeting(item.meeting_id)}
                          className="inline-flex items-center space-x-1 text-accent hover:underline font-medium max-w-[200px]"
                        >
                          <span className="truncate">{item.meeting_title}</span>
                          <ArrowUpRight className="w-3 h-3 flex-shrink-0" />
                        </button>
                      ) : (
                        <span className="truncate max-w-[200px] text-body">{item.meeting_title}</span>
                      )}

                      <span>•</span>
                      <span><strong className="font-medium text-body">{item.assignee}</strong></span>

                      <span className={`px-1.5 py-0.5 rounded border capitalize font-medium ${PRIORITY_STYLES[item.priority] || PRIORITY_STYLES.medium}`}>
                        {item.priority}
                      </span>

                      <span>Due: <strong className="font-medium text-body">{item.deadline}</strong></span>

                      {deadlineBadge && !item.is_completed && (
                        <span className={`px-1.5 py-0.5 rounded border font-medium ${deadlineBadge.className}`}>
                          {deadlineBadge.label}
                        </span>
                      )}

                      <span className={`px-1.5 py-0.5 rounded border font-medium ${
                        item.is_completed
                          ? 'bg-status-success/10 text-status-success border-status-success/25'
                          : 'bg-canvas text-secondary border-line'
                      }`}>
                        {item.is_completed ? 'Completed' : 'Pending'}
                      </span>
                    </div>
                  </div>
                </div>

                <div className="flex items-center justify-end flex-shrink-0">
                  <button
                    type="button"
                    onClick={() => startEdit(item)}
                    aria-label={`Edit "${item.description}"`}
                    className="h-7 px-2.5 rounded-lg bg-canvas hover:bg-elevated border border-line text-body hover:text-ink text-xs inline-flex items-center space-x-1 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/70"
                  >
                    <Pencil className="w-3 h-3" />
                    <span>Edit</span>
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      )}

      {/* Pagination Bar */}
      {showPagination && (
        <nav
          aria-label="Action items pagination"
          className="bg-surface rounded-xl px-4 py-3 border border-line flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-xs"
        >
          <span className="text-secondary tabular-nums">
            Showing <strong className="text-ink">{items.length}</strong> of{' '}
            <strong className="text-ink">{pagination.total}</strong> matching action items
          </span>

          <div className="flex items-center space-x-2">
            <button
              type="button"
              onClick={() => onPageChange(pagination.page - 1)}
              disabled={!pagination.has_prev || isLoading}
              aria-label="Previous action items page"
              className="px-3 py-1.5 rounded-lg bg-canvas hover:bg-elevated border border-line text-ink disabled:opacity-40 disabled:cursor-not-allowed inline-flex items-center space-x-1 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/70"
            >
              <ChevronLeft className="w-3.5 h-3.5" />
              <span>Previous</span>
            </button>

            <span className="px-2 text-secondary font-medium tabular-nums">
              Page {pagination.page} of {pagination.pages}
            </span>

            <button
              type="button"
              onClick={() => onPageChange(pagination.page + 1)}
              disabled={!pagination.has_next || isLoading}
              aria-label="Next action items page"
              className="px-3 py-1.5 rounded-lg bg-canvas hover:bg-elevated border border-line text-ink disabled:opacity-40 disabled:cursor-not-allowed inline-flex items-center space-x-1 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/70"
            >
              <span>Next</span>
              <ChevronRight className="w-3.5 h-3.5" />
            </button>
          </div>
        </nav>
      )}
    </div>
  );
}
