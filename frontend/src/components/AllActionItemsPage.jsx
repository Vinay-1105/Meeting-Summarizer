import React, { useState } from 'react';
import {
  ListChecks,
  Search,
  Check,
  User,
  Calendar,
  Flag,
  Pencil,
  Loader2,
  AlertCircle,
  CheckCircle2,
  RefreshCw,
  ArrowUpRight,
  ChevronLeft,
  ChevronRight,
  RotateCcw
} from 'lucide-react';

const PRIORITY_STYLES = {
  high: 'bg-rose-500/15 text-rose-300 border-rose-500/30',
  medium: 'bg-amber-500/15 text-amber-300 border-amber-500/30',
  low: 'bg-indigo-500/15 text-indigo-300 border-indigo-500/30',
};

const DEADLINE_STATUS_BADGES = {
  overdue: { label: 'Overdue', className: 'bg-rose-500/15 text-rose-300 border-rose-500/30' },
  due_today: { label: 'Due Today', className: 'bg-amber-500/15 text-amber-300 border-amber-500/30' },
  upcoming: { label: 'Upcoming', className: 'bg-indigo-500/15 text-indigo-300 border-indigo-500/30' },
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
      ...filters,
      [key]: value,
    });
  };

  return (
    <div className="space-y-6 animate-fade-in">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h1 className="text-xl sm:text-2xl font-bold text-white tracking-tight flex items-center space-x-2.5">
            <ListChecks className="w-6 h-6 text-coral-400" />
            <span>All Action Items</span>
            <span className="text-xs font-semibold px-2.5 py-0.5 rounded-full bg-indigo-500/15 text-indigo-300 border border-indigo-500/30">
              {displayedMatchCount} of {totalCount}
            </span>
          </h1>
          <p className="text-xs sm:text-sm text-slate-400 mt-1">
            Search, filter, complete, and edit deliverables across every recorded meeting
          </p>
        </div>

        {onRefresh && (
          <button
            type="button"
            onClick={onRefresh}
            disabled={isLoading}
            className="self-start sm:self-auto px-3.5 py-2 rounded-xl bg-obsidian-900 hover:bg-obsidian-800 border border-obsidian-700 text-xs font-medium text-slate-200 flex items-center space-x-2 transition-all disabled:opacity-50"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${isLoading ? 'animate-spin text-indigo-400' : ''}`} />
            <span>Refresh</span>
          </button>
        )}
      </div>

      {/* Search & Filters Card */}
      <section aria-label="Action item filters" className="glass-panel rounded-3xl p-4 sm:p-5 border border-obsidian-700 space-y-3.5">
        <div className="relative">
          <Search className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
          <input
            type="search"
            aria-label="Search task descriptions and meeting titles"
            placeholder="Search task descriptions or meeting titles..."
            value={filters.q || ''}
            onChange={(e) => updateFilter('q', e.target.value)}
            className="w-full bg-obsidian-950 border border-obsidian-700 rounded-xl pl-10 pr-4 py-2.5 text-xs sm:text-sm text-slate-100 placeholder-slate-500 focus:outline-none focus:border-indigo-500"
          />
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
          <div>
            <label htmlFor="filter-status" className="block text-[11px] font-medium text-slate-400 mb-1">
              Status
            </label>
            <select
              id="filter-status"
              value={filters.status}
              onChange={(e) => updateFilter('status', e.target.value)}
              className="w-full bg-obsidian-950 border border-obsidian-700 rounded-xl px-3 py-2 text-xs text-slate-200 focus:outline-none focus:border-indigo-500"
            >
              <option value="all">All Statuses</option>
              <option value="pending">Pending</option>
              <option value="completed">Completed</option>
            </select>
          </div>

          <div>
            <label htmlFor="filter-priority" className="block text-[11px] font-medium text-slate-400 mb-1">
              Priority
            </label>
            <select
              id="filter-priority"
              value={filters.priority}
              onChange={(e) => updateFilter('priority', e.target.value)}
              className="w-full bg-obsidian-950 border border-obsidian-700 rounded-xl px-3 py-2 text-xs text-slate-200 focus:outline-none focus:border-indigo-500"
            >
              <option value="all">All Priorities</option>
              <option value="high">High</option>
              <option value="medium">Medium</option>
              <option value="low">Low</option>
            </select>
          </div>

          <div>
            <label htmlFor="filter-assignee" className="block text-[11px] font-medium text-slate-400 mb-1">
              Assignee
            </label>
            <select
              id="filter-assignee"
              value={filters.assignee}
              onChange={(e) => updateFilter('assignee', e.target.value)}
              className="w-full bg-obsidian-950 border border-obsidian-700 rounded-xl px-3 py-2 text-xs text-slate-200 focus:outline-none focus:border-indigo-500"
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
            <label htmlFor="filter-deadline" className="block text-[11px] font-medium text-slate-400 mb-1">
              Deadline
            </label>
            <select
              id="filter-deadline"
              value={filters.deadline}
              onChange={(e) => updateFilter('deadline', e.target.value)}
              className="w-full bg-obsidian-950 border border-obsidian-700 rounded-xl px-3 py-2 text-xs text-slate-200 focus:outline-none focus:border-indigo-500"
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
              onClick={onResetFilters}
              className="text-xs text-indigo-300 hover:text-indigo-200 inline-flex items-center space-x-1"
            >
              <RotateCcw className="w-3 h-3" />
              <span>Clear Filters</span>
            </button>
          </div>
        )}
      </section>

      {/* Feedback & Errors */}
      {(error || localError) && (
        <div role="alert" className="p-3.5 rounded-2xl bg-rose-950/40 border border-rose-800/60 text-rose-300 text-xs flex items-center justify-between gap-3">
          <div className="flex items-center space-x-2">
            <AlertCircle className="w-4 h-4 flex-shrink-0 text-rose-400" />
            <span>{localError || error}</span>
          </div>
          {error && onRefresh && (
            <button
              type="button"
              onClick={onRefresh}
              className="px-3 py-1 rounded-xl bg-rose-500/20 hover:bg-rose-500/30 border border-rose-500/40 text-rose-200 text-xs font-medium inline-flex items-center space-x-1 flex-shrink-0"
            >
              <RefreshCw className="w-3 h-3" />
              <span>Retry</span>
            </button>
          )}
        </div>
      )}

      {feedbackMessage && (
        <div role="status" className="p-3 rounded-2xl bg-emerald-950/35 border border-emerald-500/35 text-emerald-200 text-xs flex items-center space-x-2 animate-fade-in">
          <CheckCircle2 className="w-4 h-4 text-emerald-400 flex-shrink-0" />
          <span>{feedbackMessage}</span>
        </div>
      )}

      {/* Action Items List */}
      {isLoading && items.length === 0 ? (
        <div className="glass-panel rounded-3xl p-12 border border-obsidian-700 text-center flex flex-col items-center space-y-3">
          <Loader2 className="w-7 h-7 text-indigo-400 animate-spin" />
          <p className="text-xs sm:text-sm text-slate-300">Loading action items...</p>
        </div>
      ) : items.length === 0 ? (
        <div className="glass-panel rounded-3xl p-10 border border-obsidian-700 text-center space-y-2">
          <CheckCircle2 className="w-8 h-8 text-indigo-400/50 mx-auto" />
          <h2 className="text-sm font-semibold text-slate-200">
            {totalCount === 0 ? 'No action items recorded yet' : 'No matching action items found'}
          </h2>
          <p className="text-xs text-slate-400">
            {totalCount === 0
              ? 'Summarize a meeting to extract and manage action items here.'
              : 'Try clearing or adjusting your search query and filters.'}
          </p>
        </div>
      ) : (
        <div className={`space-y-3 transition-opacity ${isLoading ? 'opacity-70' : 'opacity-100'}`}>
          {items.map((item) => {
            const isSaving = Boolean(pendingIds[item.id]);
            const isEditing = editingId === item.id;
            const deadlineBadge = DEADLINE_STATUS_BADGES[item.deadline_status];

            if (isEditing) {
              return (
                <form
                  key={`${item.meeting_id}-${item.id}`}
                  onSubmit={(e) => handleSaveEdit(e, item)}
                  className="glass-panel rounded-2xl p-4 border border-indigo-500/50 space-y-3"
                >
                  <div className="text-[11px] text-indigo-300 font-medium">
                    Editing task from <span className="font-semibold">{item.meeting_title}</span>
                  </div>
                  <input
                    type="text"
                    required
                    aria-label="Edit task description"
                    value={editForm.description}
                    onChange={(e) => setEditForm((prev) => ({ ...prev, description: e.target.value }))}
                    className="w-full bg-obsidian-950 border border-obsidian-700 rounded-xl px-3 py-2 text-xs sm:text-sm text-slate-100 focus:outline-none focus:border-indigo-500"
                  />
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                    <input
                      type="text"
                      aria-label="Edit assignee"
                      value={editForm.assignee}
                      onChange={(e) => setEditForm((prev) => ({ ...prev, assignee: e.target.value }))}
                      className="bg-obsidian-950 border border-obsidian-700 rounded-xl px-3 py-1.5 text-xs text-slate-200 focus:outline-none focus:border-indigo-500"
                    />
                    <select
                      aria-label="Edit priority"
                      value={editForm.priority}
                      onChange={(e) => setEditForm((prev) => ({ ...prev, priority: e.target.value }))}
                      className="bg-obsidian-950 border border-obsidian-700 rounded-xl px-3 py-1.5 text-xs text-slate-200 focus:outline-none focus:border-indigo-500"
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
                      className="bg-obsidian-950 border border-obsidian-700 rounded-xl px-3 py-1.5 text-xs text-slate-200 focus:outline-none focus:border-indigo-500"
                    />
                  </div>
                  <div className="flex justify-end space-x-2">
                    <button
                      type="button"
                      onClick={() => setEditingId(null)}
                      className="px-3 py-1.5 rounded-xl bg-obsidian-850 border border-obsidian-700 text-xs text-slate-300"
                    >
                      Cancel
                    </button>
                    <button
                      type="submit"
                      disabled={isSaving}
                      className="px-4 py-1.5 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-white text-xs font-medium flex items-center space-x-1.5 disabled:opacity-50"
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
                className={`glass-panel rounded-2xl p-4 border transition-all flex flex-col sm:flex-row sm:items-center justify-between gap-3 ${
                  item.is_completed
                    ? 'border-obsidian-700/70 bg-obsidian-900/40'
                    : 'border-obsidian-700 hover:border-indigo-500/40'
                }`}
              >
                <div className="flex items-start space-x-3.5 flex-1 min-w-0">
                  <button
                    type="button"
                    role="checkbox"
                    aria-checked={Boolean(item.is_completed)}
                    aria-label={`Mark "${item.description}" as ${item.is_completed ? 'pending' : 'completed'}`}
                    disabled={isSaving}
                    onClick={() => handleToggle(item)}
                    className={`mt-0.5 flex-shrink-0 w-5 h-5 rounded-lg flex items-center justify-center border transition-all focus:outline-none focus:ring-2 focus:ring-indigo-500/60 ${
                      item.is_completed
                        ? 'bg-gradient-to-tr from-indigo-600 to-violet-600 border-indigo-500 text-white'
                        : 'border-obsidian-600 bg-obsidian-950 hover:border-indigo-400'
                    }`}
                  >
                    {isSaving ? (
                      <Loader2 className="w-3 h-3 animate-spin text-indigo-300" />
                    ) : (
                      item.is_completed && <Check className="w-3.5 h-3.5 stroke-[3]" />
                    )}
                  </button>

                  <div className="space-y-2 flex-1 min-w-0">
                    <p className={`text-xs sm:text-sm font-medium leading-relaxed ${
                      item.is_completed ? 'line-through text-slate-400' : 'text-slate-100'
                    }`}>
                      {item.description}
                    </p>

                    <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
                      {onOpenMeeting ? (
                        <button
                          type="button"
                          onClick={() => onOpenMeeting(item.meeting_id)}
                          className="inline-flex items-center space-x-1 px-2 py-0.5 rounded-md bg-obsidian-850 hover:bg-obsidian-800 border border-obsidian-700 text-indigo-300"
                        >
                          <span className="truncate max-w-[180px]">{item.meeting_title}</span>
                          <ArrowUpRight className="w-3 h-3 flex-shrink-0" />
                        </button>
                      ) : (
                        <span className="px-2 py-0.5 rounded-md bg-obsidian-850 border border-obsidian-700 text-slate-300">
                          {item.meeting_title}
                        </span>
                      )}

                      <span className="inline-flex items-center space-x-1 px-2 py-0.5 rounded-md bg-obsidian-850 border border-obsidian-700 text-slate-300">
                        <User className="w-3 h-3 text-indigo-400" />
                        <span>{item.assignee}</span>
                      </span>

                      <span className={`inline-flex items-center space-x-1 px-2 py-0.5 rounded-md border capitalize font-medium ${PRIORITY_STYLES[item.priority] || PRIORITY_STYLES.medium}`}>
                        <Flag className="w-3 h-3" />
                        <span>{item.priority}</span>
                      </span>

                      <span className="inline-flex items-center space-x-1 px-2 py-0.5 rounded-md bg-obsidian-850 border border-obsidian-700 text-slate-300">
                        <Calendar className="w-3 h-3 text-coral-400" />
                        <span>{item.deadline}</span>
                      </span>

                      {deadlineBadge && !item.is_completed && (
                        <span className={`px-2 py-0.5 rounded-md border font-medium ${deadlineBadge.className}`}>
                          {deadlineBadge.label}
                        </span>
                      )}

                      <span className={`px-2 py-0.5 rounded-md border font-medium ${
                        item.is_completed
                          ? 'bg-emerald-500/15 text-emerald-300 border-emerald-500/30'
                          : 'bg-obsidian-800 text-slate-300 border-obsidian-700'
                      }`}>
                        {item.is_completed ? 'Completed' : 'Pending'}
                      </span>
                    </div>
                  </div>
                </div>

                <div className="flex items-center justify-end space-x-1.5 flex-shrink-0">
                  <button
                    type="button"
                    onClick={() => startEdit(item)}
                    aria-label={`Edit "${item.description}"`}
                    className="px-2.5 py-1.5 rounded-xl bg-obsidian-850 hover:bg-obsidian-800 border border-obsidian-700 text-slate-300 hover:text-indigo-300 text-xs flex items-center space-x-1 transition-colors"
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
          className="glass-panel rounded-2xl px-4 py-3 border border-obsidian-700 flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-xs"
        >
          <span className="text-slate-400">
            Showing <strong className="text-slate-200">{items.length}</strong> of{' '}
            <strong className="text-slate-200">{pagination.total}</strong> matching action items
          </span>

          <div className="flex items-center space-x-2">
            <button
              type="button"
              onClick={() => onPageChange(pagination.page - 1)}
              disabled={!pagination.has_prev || isLoading}
              aria-label="Previous action items page"
              className="px-3 py-1.5 rounded-xl bg-obsidian-900 hover:bg-obsidian-800 border border-obsidian-700 text-slate-300 disabled:opacity-40 disabled:cursor-not-allowed inline-flex items-center space-x-1 transition-colors"
            >
              <ChevronLeft className="w-3.5 h-3.5" />
              <span>Previous</span>
            </button>

            <span className="px-2 text-slate-300 font-medium">
              Page {pagination.page} of {pagination.pages}
            </span>

            <button
              type="button"
              onClick={() => onPageChange(pagination.page + 1)}
              disabled={!pagination.has_next || isLoading}
              aria-label="Next action items page"
              className="px-3 py-1.5 rounded-xl bg-obsidian-900 hover:bg-obsidian-800 border border-obsidian-700 text-slate-300 disabled:opacity-40 disabled:cursor-not-allowed inline-flex items-center space-x-1 transition-colors"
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
