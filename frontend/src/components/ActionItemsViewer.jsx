import React, { useState, useMemo } from 'react';
import ReactMarkdown from 'react-markdown';
import {
  ListChecks,
  Check,
  Copy,
  Download,
  Sparkles,
  CheckCircle2,
  ArrowRight,
  ClipboardList,
  Loader2,
  AlertCircle,
  User,
  Calendar,
  Flag,
  Pencil,
  Trash2,
  Plus,
  X,
  FileSpreadsheet
} from 'lucide-react';
import { sanitizeMarkdownText } from '../utils/formatters';

const NO_ACTION_ITEMS_RE = /^(no (explicit )?(action items|tasks)( were| have been)? (identified|detected|found|mentioned|discussed|assigned)\.?|none\.?|n\/a\.?)$/i;

const PRIORITY_STYLES = {
  high: 'bg-rose-500/15 text-rose-300 border-rose-500/30',
  medium: 'bg-amber-500/15 text-amber-300 border-amber-500/30',
  low: 'bg-indigo-500/15 text-indigo-300 border-indigo-500/30',
};

const actionItemMarkdownComponents = {
  p: ({ children }) => <span>{children}</span>,
  strong: ({ children }) => <strong className="font-semibold text-slate-100">{children}</strong>,
  em: ({ children }) => <em className="text-coral-300 font-medium not-italic">{children}</em>,
  code: ({ children }) => (
    <code className="font-mono text-xs bg-obsidian-850 text-indigo-300 px-1.5 py-0.5 rounded-md border border-obsidian-700">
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
        isCompleted: Boolean(item.is_completed),
        persisted: true,
      }))
    : fallbackItems.map((item) => ({
        id: item.id,
        text: item.text,
        assignee: null,
        priority: null,
        deadline: null,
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
      <div className="glass-panel rounded-3xl p-8 sm:p-12 border border-obsidian-700 text-center flex flex-col items-center justify-center space-y-4 min-h-[340px]">
        <div className="w-14 h-14 rounded-2xl bg-indigo-500/10 text-indigo-400 flex items-center justify-center border border-indigo-500/20 shadow-inner">
          <ClipboardList className="w-7 h-7" />
        </div>
        <div className="max-w-md">
          <h3 className="text-base sm:text-lg font-bold text-slate-100">Ready to Extract Action Items</h3>
          <p className="text-xs sm:text-sm text-slate-400 mt-1.5 leading-relaxed">
            Generate an AI summary to automatically detect and extract owners, priorities, tasks, and deadlines from this meeting.
          </p>
        </div>
        {onGoToTranscript && (
          <button
            type="button"
            onClick={onGoToTranscript}
            className="mt-2 px-5 py-2.5 rounded-xl bg-gradient-to-r from-indigo-600 via-violet-600 to-coral-500 hover:from-indigo-500 hover:to-coral-400 text-white text-xs sm:text-sm font-medium transition-all shadow-md shadow-indigo-500/20 flex items-center space-x-2"
          >
            <Sparkles className="w-4 h-4 text-coral-300" />
            <span>Generate Summary Now</span>
            <ArrowRight className="w-3.5 h-3.5" />
          </button>
        )}
      </div>
    );
  }

  return (
    <div className="glass-panel-glow rounded-3xl p-5 sm:p-8 border border-indigo-500/30 flex flex-col space-y-5">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 pb-4 border-b border-obsidian-700">
        <div className="flex items-center space-x-3">
          <div className="p-2.5 rounded-2xl bg-gradient-to-tr from-indigo-600/30 to-coral-500/20 text-coral-400 border border-coral-500/30 shadow-md">
            <ListChecks className="w-6 h-6" />
          </div>
          <div>
            <div className="flex items-center space-x-2.5 flex-wrap gap-y-1">
              <h2 className="text-xl font-bold text-white tracking-tight">Action Items & Deliverables</h2>
              {totalCount > 0 && (
                <span className="text-xs font-semibold px-2.5 py-0.5 rounded-full bg-indigo-500/15 text-indigo-300 border border-indigo-500/30">
                  {completedCount} of {totalCount} Done
                </span>
              )}
              {isLoading && (
                <span className="inline-flex items-center space-x-1 text-[11px] text-indigo-300">
                  <Loader2 className="w-3 h-3 animate-spin" />
                  <span>Syncing...</span>
                </span>
              )}
            </div>
            <p className="text-xs text-slate-400 mt-0.5">
              Editable task list with assignees, priorities, and deadlines
            </p>
          </div>
        </div>

        {/* Action Controls */}
        <div className="flex items-center space-x-2 flex-wrap gap-y-2">
          {onCreateActionItem && meetingId && (
            <button
              type="button"
              onClick={() => setShowAddForm((prev) => !prev)}
              className="flex items-center space-x-1.5 px-3 py-1.5 rounded-xl bg-indigo-600/25 hover:bg-indigo-600/35 border border-indigo-500/40 text-indigo-200 text-xs font-medium transition-all active:scale-95"
            >
              <Plus className="w-3.5 h-3.5 text-coral-400" />
              <span>Add Task</span>
            </button>
          )}

          <button
            type="button"
            onClick={handleCopy}
            disabled={totalCount === 0}
            className="flex items-center space-x-1.5 px-3 py-1.5 rounded-xl bg-obsidian-850 hover:bg-obsidian-700 border border-obsidian-700 text-slate-200 text-xs font-medium transition-all active:scale-95 disabled:opacity-40"
            title="Copy task checklist"
          >
            {copied ? <Check className="w-3.5 h-3.5 text-emerald-400" /> : <Copy className="w-3.5 h-3.5 text-slate-300" />}
            <span>{copied ? 'Copied' : 'Copy'}</span>
          </button>

          <button
            type="button"
            onClick={handleDownload}
            disabled={totalCount === 0}
            className="flex items-center space-x-1.5 px-3 py-1.5 rounded-xl bg-obsidian-850 hover:bg-obsidian-700 border border-obsidian-700 text-slate-200 text-xs font-medium transition-all active:scale-95 disabled:opacity-40"
            title="Download Markdown task checklist"
          >
            <Download className="w-3.5 h-3.5 text-slate-300" />
            <span>Export MD</span>
          </button>

          {onExportCsv && meetingId && (
            <button
              type="button"
              onClick={onExportCsv}
              disabled={totalCount === 0 || isExportingCsv}
              className="flex items-center space-x-1.5 px-3 py-1.5 rounded-xl bg-obsidian-850 hover:bg-obsidian-700 border border-obsidian-700 text-emerald-300 text-xs font-medium transition-all active:scale-95 disabled:opacity-40"
              title="Export action items as CSV"
            >
              {isExportingCsv ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <FileSpreadsheet className="w-3.5 h-3.5 text-emerald-400" />
              )}
              <span>{isExportingCsv ? 'Exporting...' : 'Export CSV'}</span>
            </button>
          )}
        </div>
      </div>

      {/* Add Task Inline Form */}
      {showAddForm && (
        <form onSubmit={handleAddSubmit} className="p-4 rounded-2xl bg-obsidian-900/90 border border-indigo-500/40 space-y-3 animate-fade-in">
          <div className="flex items-center justify-between">
            <span className="text-xs font-semibold text-indigo-200">New Action Item</span>
            <button
              type="button"
              onClick={() => setShowAddForm(false)}
              aria-label="Cancel adding action item"
              className="p-1 text-slate-400 hover:text-slate-200 rounded-lg"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
          <input
            type="text"
            required
            placeholder="Describe the action item..."
            value={newTask.description}
            onChange={(e) => setNewTask((prev) => ({ ...prev, description: e.target.value }))}
            className="w-full bg-obsidian-950 border border-obsidian-700 rounded-xl px-3 py-2 text-xs sm:text-sm text-slate-100 placeholder-slate-500 focus:outline-none focus:border-indigo-500"
          />
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
            <input
              type="text"
              placeholder="Assignee (e.g., Mira)"
              value={newTask.assignee}
              onChange={(e) => setNewTask((prev) => ({ ...prev, assignee: e.target.value }))}
              className="bg-obsidian-950 border border-obsidian-700 rounded-xl px-3 py-2 text-xs text-slate-200 placeholder-slate-500 focus:outline-none focus:border-indigo-500"
            />
            <select
              aria-label="Priority"
              value={newTask.priority}
              onChange={(e) => setNewTask((prev) => ({ ...prev, priority: e.target.value }))}
              className="bg-obsidian-950 border border-obsidian-700 rounded-xl px-3 py-2 text-xs text-slate-200 focus:outline-none focus:border-indigo-500"
            >
              <option value="high">High Priority</option>
              <option value="medium">Medium Priority</option>
              <option value="low">Low Priority</option>
            </select>
            <input
              type="text"
              placeholder="Deadline (e.g., Friday)"
              value={newTask.deadline}
              onChange={(e) => setNewTask((prev) => ({ ...prev, deadline: e.target.value }))}
              className="bg-obsidian-950 border border-obsidian-700 rounded-xl px-3 py-2 text-xs text-slate-200 placeholder-slate-500 focus:outline-none focus:border-indigo-500"
            />
          </div>
          <div className="flex justify-end space-x-2">
            <button
              type="button"
              onClick={() => setShowAddForm(false)}
              className="px-3 py-1.5 rounded-xl bg-obsidian-850 border border-obsidian-700 text-xs text-slate-300"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={isCreating || !newTask.description.trim()}
              className="px-4 py-1.5 rounded-xl bg-gradient-to-r from-indigo-600 to-coral-500 text-white text-xs font-medium flex items-center space-x-1.5 disabled:opacity-50"
            >
              {isCreating && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
              <span>Save Task</span>
            </button>
          </div>
        </form>
      )}

      {/* Inline persistence or export error */}
      {(actionError || exportError) && (
        <div role="alert" className="p-3 rounded-2xl bg-rose-950/40 border border-rose-800/60 text-rose-300 text-xs flex items-center space-x-2">
          <AlertCircle className="w-4 h-4 flex-shrink-0 text-rose-400" />
          <span>{actionError || exportError}</span>
        </div>
      )}

      {/* Progress & Filter Bar */}
      {totalCount > 0 && (
        <div className="bg-obsidian-900/60 p-4 rounded-2xl border border-obsidian-700 space-y-3">
          <div className="flex items-center justify-between text-xs text-slate-400">
            <span className="font-medium text-slate-300">Execution Progress</span>
            <span className="font-semibold text-coral-400">{progressPercent}%</span>
          </div>
          <div className="w-full h-2 rounded-full bg-obsidian-800 overflow-hidden">
            <div
              className="h-full bg-gradient-to-r from-indigo-500 via-violet-500 to-coral-400 transition-all duration-300 rounded-full shadow-sm"
              style={{ width: `${progressPercent}%` }}
            />
          </div>
          <div className="flex items-center space-x-1.5 pt-1">
            {[
              { id: 'all', label: `All (${totalCount})` },
              { id: 'open', label: `Open (${totalCount - completedCount})` },
              { id: 'completed', label: `Done (${completedCount})` },
            ].map((tab) => (
              <button
                key={tab.id}
                type="button"
                onClick={() => setStatusFilter(tab.id)}
                className={`px-2.5 py-1 rounded-lg text-[11px] font-medium transition-all ${
                  statusFilter === tab.id
                    ? 'bg-indigo-600/30 text-indigo-200 border border-indigo-500/40'
                    : 'text-slate-400 hover:text-slate-200 bg-obsidian-950/60 border border-obsidian-700/70'
                }`}
              >
                {tab.label}
              </button>
            ))}
          </div>
        </div>
      )}

      {/* Checklist Content */}
      <div className="space-y-2.5">
        {isLoading && !hasPersistedItems ? (
          <div className="p-8 rounded-2xl bg-obsidian-900/40 border border-obsidian-700/80 text-center flex flex-col items-center space-y-2">
            <Loader2 className="w-6 h-6 text-indigo-400 animate-spin" />
            <p className="text-xs text-slate-400">Loading saved action items...</p>
          </div>
        ) : filteredItems.length === 0 ? (
          <div className="p-8 rounded-2xl bg-obsidian-900/40 border border-obsidian-700/80 text-center">
            <CheckCircle2 className="w-8 h-8 text-indigo-400/50 mx-auto mb-2" />
            <p className="text-sm font-semibold text-slate-300">
              {totalCount === 0 ? 'No explicit action items detected' : 'No tasks match this filter'}
            </p>
            <p className="text-xs text-slate-400 mt-1">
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
                  className="p-4 rounded-2xl bg-obsidian-900 border border-indigo-500/50 space-y-3"
                >
                  <input
                    type="text"
                    required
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
                      <span>Save</span>
                    </button>
                  </div>
                </form>
              );
            }

            return (
              <div
                key={item.id}
                className={`p-3.5 sm:p-4 rounded-2xl border transition-all group flex items-start justify-between gap-3 ${
                  isChecked
                    ? 'bg-obsidian-900/40 border-obsidian-700/70 text-slate-400'
                    : 'bg-obsidian-900/80 border-obsidian-700 hover:bg-obsidian-850 hover:border-indigo-500/40 text-slate-200 shadow-sm'
                }`}
              >
                <button
                  type="button"
                  role="checkbox"
                  aria-checked={isChecked}
                  disabled={isSaving}
                  onClick={() => toggleCheck(item)}
                  className="flex-1 text-left flex items-start space-x-3.5 focus:outline-none focus:ring-2 focus:ring-indigo-500/60 rounded-xl disabled:opacity-75"
                >
                  <div className={`mt-0.5 flex-shrink-0 w-5 h-5 rounded-lg flex items-center justify-center border transition-all ${
                    isChecked
                      ? 'bg-gradient-to-tr from-indigo-600 to-violet-600 border-indigo-500 text-white shadow-sm shadow-indigo-500/30'
                      : 'border-obsidian-600 bg-obsidian-950 group-hover:border-indigo-400'
                  }`}>
                    {isSaving ? (
                      <Loader2 className="w-3 h-3 animate-spin text-indigo-300" />
                    ) : (
                      isChecked && <Check className="w-3.5 h-3.5 stroke-[3]" />
                    )}
                  </div>

                  <div className="flex-1 space-y-2 min-w-0">
                    <div className={`text-xs sm:text-sm leading-relaxed ${
                      isChecked ? 'line-through text-slate-400' : 'text-slate-200'
                    }`}>
                      <ReactMarkdown components={actionItemMarkdownComponents}>
                        {item.text}
                      </ReactMarkdown>
                    </div>

                    {item.persisted && (
                      <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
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
                      </div>
                    )}
                  </div>
                </button>

                {item.persisted && (updateHandler || onDeleteActionItem) && (
                  <div className="flex items-center space-x-1 flex-shrink-0">
                    {updateHandler && (
                      <button
                        type="button"
                        onClick={() => startEditing(item)}
                        aria-label={`Edit action item ${item.text}`}
                        title="Edit task"
                        className="p-1.5 rounded-lg text-slate-400 hover:text-indigo-300 hover:bg-obsidian-800 transition-colors"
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
                        className="p-1.5 rounded-lg text-slate-400 hover:text-rose-400 hover:bg-rose-950/40 transition-colors disabled:opacity-40"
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
