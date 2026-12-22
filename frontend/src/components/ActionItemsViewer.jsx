import React, { useState, useMemo } from 'react';
import ReactMarkdown from 'react-markdown';
import {
  Check,
  Copy,
  Download,
  Sparkles,
  CheckCircle2,
  ArrowRight,
  ClipboardList,
  Loader2,
  AlertCircle,
  Pencil,
  Trash2,
  Plus,
  X,
  FileSpreadsheet
} from 'lucide-react';
import { sanitizeMarkdownText } from '../utils/formatters';

const NO_ACTION_ITEMS_RE = /^(no (explicit )?(action items|tasks)( were| have been)? (identified|detected|found|mentioned|discussed|assigned)\.?|none\.?|n\/a\.?)$/i;

const PRIORITY_STYLES = {
  high: 'bg-status-danger/10 text-status-danger border-status-danger/25',
  medium: 'bg-status-warning/10 text-status-warning border-status-warning/25',
  low: 'bg-accent-secondary/10 text-accent-secondary border-accent-secondary/25',
};

const actionItemMarkdownComponents = {
  p: ({ children }) => <span>{children}</span>,
  strong: ({ children }) => <strong className="font-semibold text-ink">{children}</strong>,
  em: ({ children }) => <em className="text-secondary not-italic">{children}</em>,
  code: ({ children }) => (
    <code className="font-mono text-xs bg-elevated text-accent px-1.5 py-0.5 rounded border border-line">
      {children}
    </code>
  )
};

const cleanActionItemText = (rawLine) => {
  if (!rawLine) return '';
  let text = rawLine.trim();
  text = text.replace(/^[-*•\s]*\[[ x]\]\s*/i, '');
  text = text.replace(/^[-*•\s]+/, '').trim();
  if (!text || /^[-*—–_~`•\s]+$/.test(text)) return '';
  text = sanitizeMarkdownText(text);
  if (!text || /^[-*—–_~`•\s]+$/.test(text)) return '';
  const plainForEmptyCheck = text.replace(/^[*_` ]+|[*_` ]+$/g, '').trim();
  if (NO_ACTION_ITEMS_RE.test(plainForEmptyCheck)) return '';
  return text;
};

export default function ActionItemsViewer({
  summary,
  actionItems: persistedActionItems,
  meetingId,
  filename,
  onGoToTranscript,
  onToggleActionItem,
  onUpdateActionItem,
  onCreateActionItem,
  onDeleteActionItem,
  onExportCsv,
  isExportingCsv = false,
  exportError = null,
  isLoading = false,
}) {
  const [copied, setCopied] = useState(false);
  const [localCheckedItems, setLocalCheckedItems] = useState({});
  const [pendingIds, setPendingIds] = useState({});
  const [actionError, setActionError] = useState(null);
  const [statusFilter, setStatusFilter] = useState('all'); // 'all' | 'open' | 'completed'

  // Add-item form state
  const [showAddForm, setShowAddForm] = useState(false);
  const [newTask, setNewTask] = useState({
    description: '',
    assignee: 'TBD',
    priority: 'medium',
    deadline: 'TBD',
  });
  const [isCreating, setIsCreating] = useState(false);

  // Inline edit state
  const [editingId, setEditingId] = useState(null);
  const [editForm, setEditForm] = useState({
    description: '',
    assignee: 'TBD',
    priority: 'medium',
    deadline: 'TBD',
  });

  const hasPersistedItems = Array.isArray(persistedActionItems);
  const updateHandler = onUpdateActionItem || (onToggleActionItem
    ? (mId, itemId, updates) => onToggleActionItem(mId, itemId, updates.is_completed)
    : null);

  const fallbackItems = useMemo(() => {
    if (hasPersistedItems || !summary) return [];
    const lines = summary.split('\n');
    let insideActionSection = false;
    const items = [];

    for (let i = 0; i < lines.length; i++) {
      const line = lines[i];
      if (line.startsWith('## ') || line.startsWith('### ')) {
        const titleLower = line.toLowerCase();
        if (titleLower.includes('action') || titleLower.includes('task')) {
          insideActionSection = true;
          continue;
        } else if (insideActionSection) {
          break;
        }
      }

      if (insideActionSection) {
        const clean = cleanActionItemText(line);
        if (clean.length > 0) {
          items.push({ id: i, text: clean });
        }
      }
    }

    return items;
  }, [hasPersistedItems, summary]);

  const items = hasPersistedItems
    ? persistedActionItems.map((item) => ({
        id: item.id,
        text: item.description,
        assignee: item.assignee || 'TBD',
        priority: (item.priority || 'medium').toLowerCase(),
        deadline: item.deadline || 'TBD',
        deadlineStatus: item.deadline_status || null,
        isCompleted: Boolean(item.is_completed),
        persisted: true,
      }))
    : fallbackItems.map((item) => ({
        id: item.id,
        text: item.text,
        assignee: null,
        priority: null,
        deadline: null,
        deadlineStatus: null,
        isCompleted: Boolean(localCheckedItems[item.id]),
        persisted: false,
      }));

  const completedCount = items.filter((item) => item.isCompleted).length;
  const totalCount = items.length;
  const progressPercent = totalCount > 0 ? Math.round((completedCount / totalCount) * 100) : 0;

  const filteredItems = items.filter((item) => {
    if (statusFilter === 'open') return !item.isCompleted;
    if (statusFilter === 'completed') return item.isCompleted;
    return true;
  });

  const setItemPending = (id, pending) => {
    setPendingIds((prev) => {
      const next = { ...prev };
      if (pending) next[id] = true;
      else delete next[id];
      return next;
    });
  };

  const toggleCheck = async (item) => {
    setActionError(null);

    if (item.persisted && updateHandler && meetingId) {
      if (pendingIds[item.id]) return;
      setItemPending(item.id, true);
      try {
        await updateHandler(meetingId, item.id, { is_completed: !item.isCompleted });
      } catch (err) {
        setActionError(err?.message || 'Unable to save action item status.');
      } finally {
        setItemPending(item.id, false);
      }
      return;
    }

    setLocalCheckedItems((prev) => ({
      ...prev,
      [item.id]: !prev[item.id],
    }));
  };

  const startEditing = (item) => {
    setActionError(null);
    setEditingId(item.id);
    setEditForm({
      description: item.text,
      assignee: item.assignee || 'TBD',
      priority: item.priority || 'medium',
      deadline: item.deadline || 'TBD',
    });
  };

  const handleSaveEdit = async (e, itemId) => {
    e.preventDefault();
    if (!editForm.description.trim() || !updateHandler || !meetingId) return;
    setActionError(null);
    setItemPending(itemId, true);
    try {
      await updateHandler(meetingId, itemId, {
        description: editForm.description.trim(),
        assignee: editForm.assignee.trim() || 'TBD',
        priority: editForm.priority,
        deadline: editForm.deadline.trim() || 'TBD',
      });
      setEditingId(null);
    } catch (err) {
      setActionError(err?.message || 'Failed to update action item.');
    } finally {
      setItemPending(itemId, false);
    }
  };

  const handleDelete = async (itemId) => {
    if (!onDeleteActionItem || !meetingId || pendingIds[itemId]) return;
    setActionError(null);
    setItemPending(itemId, true);
    try {
      await onDeleteActionItem(meetingId, itemId);
    } catch (err) {
      setActionError(err?.message || 'Failed to delete action item.');
    } finally {
      setItemPending(itemId, false);
    }
  };

  const handleAddSubmit = async (e) => {
    e.preventDefault();
    if (!newTask.description.trim() || !onCreateActionItem || !meetingId) return;
    setActionError(null);
    setIsCreating(true);
    try {
      await onCreateActionItem(meetingId, {
        description: newTask.description.trim(),
        assignee: newTask.assignee.trim() || 'TBD',
        priority: newTask.priority,
        deadline: newTask.deadline.trim() || 'TBD',
        is_completed: false,
      });
      setNewTask({ description: '', assignee: 'TBD', priority: 'medium', deadline: 'TBD' });
      setShowAddForm(false);
    } catch (err) {
      setActionError(err?.message || 'Failed to create action item.');
    } finally {
      setIsCreating(false);
    }
  };

  const formatExportLine = (item) => {
    const check = item.isCompleted ? 'x' : ' ';
    if (!item.persisted) return `- [${check}] ${item.text}`;
    return `- [${check}] **${item.text}** - Assigned to: *${item.assignee}* | Priority: *${item.priority}* | Deadline: *${item.deadline}*`;
  };

  const handleCopy = async () => {
    if (items.length === 0) return;
    const textToCopy = items.map(formatExportLine).join('\n');
    try {
      await navigator.clipboard?.writeText(textToCopy);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      // Clipboard API unavailable
    }
  };

  const handleDownload = () => {
    if (items.length === 0) return;
    const content = `# Action Items - ${filename || 'Meeting'}\n\n` +
      items.map(formatExportLine).join('\n');
    const blob = new Blob([content], { type: 'text/markdown;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `${filename || 'meeting'}_action_items.md`;
    link.click();
    URL.revokeObjectURL(url);
  };

  if (!summary && !hasPersistedItems) {
    return (
      <div className="bg-surface rounded-xl p-8 sm:p-10 border border-line text-center flex flex-col items-center justify-center space-y-4 min-h-[280px]">
        <div className="w-11 h-11 rounded-xl bg-elevated text-accent flex items-center justify-center border border-line">
          <ClipboardList className="w-5 h-5" />
        </div>
        <div className="max-w-md">
          <h3 className="text-base font-semibold text-ink">Ready to Extract Action Items</h3>
          <p className="text-xs sm:text-sm text-secondary mt-1 leading-relaxed">
            Generate an AI summary to automatically detect and extract owners, priorities, tasks, and deadlines from this meeting.
          </p>
        </div>
        {onGoToTranscript && (
          <button
            type="button"
            onClick={onGoToTranscript}
            className="px-4 py-2 rounded-lg bg-accent hover:bg-accent-hover text-accent-contrast text-xs font-semibold transition-colors inline-flex items-center space-x-1.5"
          >
            <Sparkles className="w-3.5 h-3.5" />
            <span>Generate Summary Now</span>
            <ArrowRight className="w-3.5 h-3.5" />
          </button>
        )}
      </div>
    );
  }

  return (
    <div className="bg-surface rounded-xl p-5 sm:p-6 border border-line flex flex-col space-y-5">
      {/* Header */}
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4 pb-4 border-b border-line-subtle">
        <div>
          <div className="flex items-center space-x-2.5 flex-wrap gap-y-1">
            <h2 className="text-base sm:text-lg font-semibold text-ink tracking-tight">
              Action Items & Deliverables
            </h2>
            {totalCount > 0 && (
              <span className="text-xs font-medium px-2 py-0.5 rounded-md bg-canvas text-body border border-line tabular-nums">
                {completedCount} of {totalCount} Done
              </span>
            )}
            {isLoading && (
              <span className="inline-flex items-center space-x-1 text-[11px] text-secondary">
                <Loader2 className="w-3 h-3 animate-spin text-accent" />
                <span>Syncing...</span>
              </span>
            )}
          </div>
          <p className="text-xs text-secondary mt-0.5">
            Editable task list with assignees, priorities, and deadlines
          </p>
        </div>

        {/* Action Controls */}
        <div className="flex flex-wrap items-center gap-2">
          {onCreateActionItem && meetingId && (
            <button
              type="button"
              onClick={() => setShowAddForm((prev) => !prev)}
              className="h-8 px-3 rounded-lg bg-accent hover:bg-accent-hover text-accent-contrast text-xs font-semibold transition-colors inline-flex items-center space-x-1.5 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/70"
            >
              <Plus className="w-3.5 h-3.5" />
              <span>Add Task</span>
            </button>
          )}

          <button
            type="button"
            onClick={handleCopy}
            disabled={totalCount === 0}
            className="h-8 px-3 rounded-lg bg-canvas hover:bg-elevated border border-line text-body hover:text-ink text-xs font-medium transition-colors inline-flex items-center space-x-1.5 disabled:opacity-40 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/70"
            title="Copy task checklist"
          >
            {copied ? <Check className="w-3.5 h-3.5 text-status-success" /> : <Copy className="w-3.5 h-3.5" />}
            <span>{copied ? 'Copied' : 'Copy'}</span>
          </button>

          <button
            type="button"
            onClick={handleDownload}
            disabled={totalCount === 0}
            className="h-8 px-3 rounded-lg bg-canvas hover:bg-elevated border border-line text-body hover:text-ink text-xs font-medium transition-colors inline-flex items-center space-x-1.5 disabled:opacity-40 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/70"
            title="Download Markdown task checklist"
          >
            <Download className="w-3.5 h-3.5" />
            <span>Export MD</span>
          </button>

          {onExportCsv && meetingId && (
            <button
              type="button"
              onClick={onExportCsv}
              disabled={totalCount === 0 || isExportingCsv}
              className="h-8 px-3 rounded-lg bg-canvas hover:bg-elevated border border-line text-status-success text-xs font-medium transition-colors inline-flex items-center space-x-1.5 disabled:opacity-40 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/70"
              title="Export action items as CSV"
            >
              {isExportingCsv ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <FileSpreadsheet className="w-3.5 h-3.5" />
              )}
              <span>{isExportingCsv ? 'Exporting...' : 'Export CSV'}</span>
            </button>
          )}
        </div>
      </div>

      {/* Add Task Inline Form */}
      {showAddForm && (
        <form onSubmit={handleAddSubmit} className="p-4 rounded-xl bg-canvas border border-line space-y-3 animate-fade-in">
          <div className="flex items-center justify-between">
            <span className="text-xs font-semibold text-ink">New Action Item</span>
            <button
              type="button"
              onClick={() => setShowAddForm(false)}
              aria-label="Cancel adding action item"
              className="p-1 text-secondary hover:text-ink rounded-md"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
          <div>
            <label htmlFor="new-task-desc" className="sr-only">Task description</label>
            <input
              id="new-task-desc"
              type="text"
              required
              placeholder="Describe the action item..."
              value={newTask.description}
              onChange={(e) => setNewTask((prev) => ({ ...prev, description: e.target.value }))}
              className="w-full bg-input border border-line rounded-lg px-3 py-2 text-xs sm:text-sm text-ink placeholder-muted focus:outline-none focus:border-accent"
            />
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
            <div>
              <label htmlFor="new-task-assignee" className="sr-only">Assignee</label>
              <input
                id="new-task-assignee"
                type="text"
                placeholder="Assignee (e.g., Mira)"
                value={newTask.assignee}
                onChange={(e) => setNewTask((prev) => ({ ...prev, assignee: e.target.value }))}
                className="w-full bg-input border border-line rounded-lg px-3 py-2 text-xs text-ink placeholder-muted focus:outline-none focus:border-accent"
              />
            </div>
            <div>
              <label htmlFor="new-task-priority" className="sr-only">Priority</label>
              <select
                id="new-task-priority"
                aria-label="Priority"
                value={newTask.priority}
                onChange={(e) => setNewTask((prev) => ({ ...prev, priority: e.target.value }))}
                className="w-full bg-input border border-line rounded-lg px-3 py-2 text-xs text-ink focus:outline-none focus:border-accent"
              >
                <option value="high">High Priority</option>
                <option value="medium">Medium Priority</option>
                <option value="low">Low Priority</option>
              </select>
            </div>
            <div>
              <label htmlFor="new-task-deadline" className="sr-only">Deadline</label>
              <input
                id="new-task-deadline"
                type="text"
                placeholder="Deadline (e.g., Friday)"
                value={newTask.deadline}
                onChange={(e) => setNewTask((prev) => ({ ...prev, deadline: e.target.value }))}
                className="w-full bg-input border border-line rounded-lg px-3 py-2 text-xs text-ink placeholder-muted focus:outline-none focus:border-accent"
              />
            </div>
          </div>
          <div className="flex justify-end space-x-2">
            <button
              type="button"
              onClick={() => setShowAddForm(false)}
              className="px-3 py-1.5 rounded-lg bg-surface hover:bg-elevated border border-line text-xs text-secondary hover:text-ink"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={isCreating || !newTask.description.trim()}
              className="px-4 py-1.5 rounded-lg bg-accent hover:bg-accent-hover text-accent-contrast text-xs font-semibold inline-flex items-center space-x-1.5 disabled:opacity-50"
            >
              {isCreating && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
              <span>Save Task</span>
            </button>
          </div>
        </form>
      )}

      {/* Inline persistence or export error */}
      {(actionError || exportError) && (
        <div role="alert" className="px-3.5 py-2.5 rounded-xl bg-status-dangerBg border border-status-danger/35 text-status-danger text-xs flex items-center space-x-2">
          <AlertCircle className="w-4 h-4 flex-shrink-0" />
          <span>{actionError || exportError}</span>
        </div>
      )}

      {/* Progress & Filter Bar */}
      {totalCount > 0 && (
        <div className="bg-canvas/60 p-3.5 rounded-xl border border-line-subtle space-y-2.5">
          <div className="flex items-center justify-between text-xs">
            <span className="font-medium text-secondary">Execution Progress</span>
            <span className="font-semibold text-accent tabular-nums">{progressPercent}%</span>
          </div>
          <div className="w-full h-1.5 rounded-full bg-subtle overflow-hidden">
            <div
              className="h-full bg-accent transition-all duration-300 rounded-full"
              style={{ width: `${progressPercent}%` }}
            />
          </div>
          <div className="flex items-center space-x-1.5 pt-0.5">
            {[
              { id: 'all', label: `All (${totalCount})` },
              { id: 'open', label: `Open (${totalCount - completedCount})` },
              { id: 'completed', label: `Done (${completedCount})` },
            ].map((tab) => (
              <button
                key={tab.id}
                type="button"
                onClick={() => setStatusFilter(tab.id)}
                className={`px-2.5 py-1 rounded-lg text-[11px] font-medium transition-colors border focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/70 ${
                  statusFilter === tab.id
                    ? 'bg-elevated text-ink border-line'
                    : 'text-secondary hover:text-ink bg-transparent border-transparent'
                }`}
              >
                {tab.label}
              </button>
            ))}
          </div>
        </div>
      )}

      {/* Checklist Content */}
      <div className="divide-y divide-line-subtle border-y border-line-subtle">
        {isLoading && !hasPersistedItems ? (
          <div className="p-8 text-center flex flex-col items-center space-y-2">
            <Loader2 className="w-5 h-5 text-accent animate-spin" />
            <p className="text-xs text-secondary">Loading saved action items...</p>
          </div>
        ) : filteredItems.length === 0 ? (
          <div className="p-8 text-center">
            <CheckCircle2 className="w-7 h-7 text-accent/60 mx-auto mb-2" />
            <p className="text-sm font-semibold text-ink">
              {totalCount === 0 ? 'No explicit action items detected' : 'No tasks match this filter'}
            </p>
            <p className="text-xs text-secondary mt-1">
              {totalCount === 0
                ? 'You can still add manual tasks using the Add Task button above.'
                : 'Switch filters to view all tasks.'}
            </p>
          </div>
        ) : (
          filteredItems.map((item) => {
            const isChecked = item.isCompleted;
            const isSaving = Boolean(pendingIds[item.id]);
            const isEditing = editingId === item.id;

            if (isEditing) {
              return (
                <form
                  key={item.id}
                  onSubmit={(e) => handleSaveEdit(e, item.id)}
                  className="p-3.5 bg-canvas/70 space-y-3"
                >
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
                      <span>Save</span>
                    </button>
                  </div>
                </form>
              );
            }

            return (
              <div
                key={item.id}
                className={`py-3 px-2 transition-colors group flex items-start justify-between gap-3 ${
                  isChecked ? 'opacity-70' : 'hover:bg-elevated/40'
                }`}
              >
                <button
                  type="button"
                  role="checkbox"
                  aria-checked={isChecked}
                  disabled={isSaving}
                  onClick={() => toggleCheck(item)}
                  className="flex-1 text-left flex items-start space-x-3 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/70 rounded-lg disabled:opacity-75"
                >
                  <div className={`mt-0.5 flex-shrink-0 w-[18px] h-[18px] rounded-[5px] flex items-center justify-center border transition-colors ${
                    isChecked
                      ? 'bg-accent border-accent text-accent-contrast'
                      : 'border-line-strong bg-canvas group-hover:border-accent/60'
                  }`}>
                    {isSaving ? (
                      <Loader2 className="w-3 h-3 animate-spin text-accent" />
                    ) : (
                      isChecked && <Check className="w-3 h-3 stroke-[3]" />
                    )}
                  </div>

                  <div className="flex-1 space-y-1.5 min-w-0">
                    <div className={`text-xs sm:text-sm leading-6 max-w-3xl ${
                      isChecked ? 'line-through text-secondary' : 'text-ink'
                    }`}>
                      <ReactMarkdown components={actionItemMarkdownComponents}>
                        {item.text}
                      </ReactMarkdown>
                    </div>

                    {item.persisted && (
                      <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-[11px] text-secondary">
                        <span>Assignee: <strong className="font-medium text-body">{item.assignee}</strong></span>
                        <span className="text-muted/60">·</span>
                        <span className={`px-1.5 py-0.5 rounded border capitalize font-medium ${PRIORITY_STYLES[item.priority] || PRIORITY_STYLES.medium}`}>
                          {item.priority}
                        </span>
                        <span className="text-muted/60">·</span>
                        <span>Due: <strong className="font-medium text-body">{item.deadline}</strong></span>
                        {item.deadlineStatus === 'overdue' && !isChecked && (
                          <>
                            <span className="text-muted/60">·</span>
                            <span className="text-status-danger font-medium">Overdue</span>
                          </>
                        )}
                      </div>
                    )}
                  </div>
                </button>

                {item.persisted && (updateHandler || onDeleteActionItem) && (
                  <div className="flex items-center space-x-1 flex-shrink-0 sm:opacity-65 sm:group-hover:opacity-100 focus-within:opacity-100 transition-opacity duration-150">
                    {updateHandler && (
                      <button
                        type="button"
                        onClick={() => startEditing(item)}
                        aria-label={`Edit action item ${item.text}`}
                        title="Edit task"
                        className="p-1.5 rounded-lg text-secondary hover:text-ink hover:bg-elevated transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/70"
                      >
                        <Pencil className="w-3.5 h-3.5" />
                      </button>
                    )}
                    {onDeleteActionItem && (
                      <button
                        type="button"
                        disabled={isSaving}
                        onClick={() => handleDelete(item.id)}
                        aria-label={`Delete action item ${item.text}`}
                        title="Delete task"
                        className="p-1.5 rounded-lg text-secondary hover:text-status-danger hover:bg-status-dangerBg/60 transition-colors disabled:opacity-40 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-status-danger/70"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    )}
                  </div>
                )}
              </div>
            );
          })
        )}
      </div>
    </div>
  );
}
