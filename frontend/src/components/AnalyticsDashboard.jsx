import React from 'react';
import {
  BarChart3,
  CheckCircle2,
  Clock,
  AlertTriangle,
  ListChecks,
  Mic,
  TrendingUp,
  RefreshCw,
  AlertCircle,
  Loader2,
  Calendar,
  ArrowUpRight
} from 'lucide-react';
import { formatIST } from '../utils/formatters';

const STATUS_COLORS = {
  completed: { bar: 'bg-emerald-500', dot: 'bg-emerald-400', text: 'text-emerald-300' },
  pending: { bar: 'bg-indigo-500', dot: 'bg-indigo-400', text: 'text-indigo-300' },
  overdue: { bar: 'bg-rose-500', dot: 'bg-rose-400', text: 'text-rose-300' },
};

const PRIORITY_COLORS = {
  high: { bar: 'bg-rose-500', badge: 'bg-rose-500/15 text-rose-300 border-rose-500/30' },
  medium: { bar: 'bg-amber-500', badge: 'bg-amber-500/15 text-amber-300 border-amber-500/30' },
  low: { bar: 'bg-indigo-500', badge: 'bg-indigo-500/15 text-indigo-300 border-indigo-500/30' },
};

export default function AnalyticsDashboard({
  analytics,
  isLoading = false,
  error = null,
  onRefresh,
  onSelectMeetingById,
  onGoToUpload,
}) {
  if (isLoading && !analytics) {
    return (
      <div className="glass-panel rounded-3xl p-12 border border-obsidian-700 text-center flex flex-col items-center justify-center space-y-3">
        <Loader2 className="w-8 h-8 text-indigo-400 animate-spin" />
        <p className="text-sm font-semibold text-white">Computing Meeting Analytics...</p>
        <p className="text-xs text-slate-400">Aggregating meetings, task completions, and deadlines from SQLite.</p>
      </div>
    );
  }

  if (error && !analytics) {
    return (
      <div role="alert" className="glass-panel rounded-3xl p-8 sm:p-12 border border-rose-800/60 bg-rose-950/20 text-center flex flex-col items-center space-y-4">
        <AlertCircle className="w-8 h-8 text-rose-400" />
        <div className="max-w-md space-y-1">
          <h2 className="text-base font-bold text-rose-200">Unable to Load Analytics</h2>
          <p className="text-xs text-rose-300/90">{error}</p>
        </div>
        {onRefresh && (
          <button
            type="button"
            onClick={onRefresh}
            className="px-4 py-2 rounded-xl bg-rose-500/20 hover:bg-rose-500/30 border border-rose-500/40 text-rose-200 text-xs font-medium flex items-center space-x-1.5"
          >
            <RefreshCw className="w-3.5 h-3.5" />
            <span>Retry</span>
          </button>
        )}
      </div>
    );
  }

  const summary = analytics?.summary || {
    total_meetings: 0,
    total_action_items: 0,
    completed_action_items: 0,
    pending_action_items: 0,
    overdue_action_items: 0,
    completion_percentage: 0,
  };

  if (summary.total_meetings === 0) {
    return (
      <div className="glass-panel rounded-3xl p-10 sm:p-14 border border-obsidian-700 text-center flex flex-col items-center space-y-4">
        <div className="w-14 h-14 rounded-2xl bg-indigo-500/10 border border-indigo-500/25 flex items-center justify-center text-indigo-400">
          <BarChart3 className="w-7 h-7" />
        </div>
        <div className="max-w-md space-y-1.5">
          <h2 className="text-lg font-bold text-white">No Meeting Analytics Yet</h2>
          <p className="text-xs sm:text-sm text-slate-400">
            Upload and summarize your first meeting to track completion rates, priority breakdowns, and activity trends.
          </p>
        </div>
        {onGoToUpload && (
          <button
            type="button"
            onClick={onGoToUpload}
            className="px-5 py-2.5 rounded-xl bg-gradient-to-r from-indigo-600 via-violet-600 to-coral-500 text-white text-xs sm:text-sm font-medium shadow-md shadow-indigo-500/20"
          >
            Upload First Meeting
          </button>
        )}
      </div>
    );
  }

  const statusDist = analytics?.status_distribution || [];
  const priorityDist = analytics?.priority_distribution || [];
  const activity = analytics?.meeting_activity || [];
  const perMeeting = analytics?.per_meeting_insights || [];

  const totalTasks = summary.total_action_items || 0;
  const maxActivityCount = Math.max(1, ...activity.map((d) => d.count));

  const kpiCards = [
    {
      label: 'Total Meetings',
      value: summary.total_meetings,
      icon: <Mic className="w-4 h-4 text-indigo-400" />,
      accent: 'border-indigo-500/30 bg-indigo-950/20',
    },
    {
      label: 'Total Action Items',
      value: summary.total_action_items,
      icon: <ListChecks className="w-4 h-4 text-violet-400" />,
      accent: 'border-obsidian-700 bg-obsidian-900/70',
    },
    {
      label: 'Completed Tasks',
      value: summary.completed_action_items,
      icon: <CheckCircle2 className="w-4 h-4 text-emerald-400" />,
      accent: 'border-emerald-500/25 bg-emerald-950/15',
    },
    {
      label: 'Pending Tasks',
      value: summary.pending_action_items,
      icon: <Clock className="w-4 h-4 text-amber-400" />,
      accent: 'border-amber-500/25 bg-amber-950/15',
    },
    {
      label: 'Overdue Tasks',
      value: summary.overdue_action_items,
      icon: <AlertTriangle className="w-4 h-4 text-rose-400" />,
      accent: 'border-rose-500/30 bg-rose-950/20',
    },
    {
      label: 'Completion Rate',
      value: `${summary.completion_percentage}%`,
      icon: <TrendingUp className="w-4 h-4 text-coral-400" />,
      accent: 'border-coral-500/30 bg-coral-950/20',
    },
  ];

  return (
    <div className="space-y-6 animate-fade-in">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h1 className="text-xl sm:text-2xl font-bold text-white tracking-tight flex items-center space-x-2.5">
            <BarChart3 className="w-6 h-6 text-indigo-400" />
            <span>Meeting Analytics Dashboard</span>
          </h1>
          <p className="text-xs sm:text-sm text-slate-400 mt-1">
            Live productivity metrics calculated from persisted SQLite meetings and action items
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
            <span>Refresh Metrics</span>
          </button>
        )}
      </div>

      {error && (
        <div role="alert" className="p-3.5 rounded-2xl bg-rose-950/40 border border-rose-800/60 text-rose-300 text-xs flex items-center space-x-2">
          <AlertCircle className="w-4 h-4 flex-shrink-0 text-rose-400" />
          <span>{error}</span>
        </div>
      )}

      {/* KPI Cards Grid */}
      <div className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-6 gap-3.5">
        {kpiCards.map((card) => (
          <div
            key={card.label}
            className={`rounded-2xl p-4 border ${card.accent} flex flex-col justify-between space-y-2 shadow-sm`}
          >
            <div className="flex items-center justify-between">
              <span className="text-[11px] font-medium text-slate-400">{card.label}</span>
              <span className="p-1.5 rounded-lg bg-obsidian-950/60 border border-obsidian-700/80">
                {card.icon}
              </span>
            </div>
            <p className="text-2xl font-extrabold text-white tracking-tight">{card.value}</p>
          </div>
        ))}
      </div>

      {/* Charts Row */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        {/* Status Distribution */}
        <section aria-labelledby="status-chart-title" className="glass-panel rounded-3xl p-5 sm:p-6 border border-obsidian-700 space-y-4">
          <div className="flex items-center justify-between">
            <div>
              <h2 id="status-chart-title" className="text-sm sm:text-base font-bold text-white">
                Action Item Status Distribution
              </h2>
              <p className="text-xs text-slate-400">Completed vs. pending on-track vs. overdue</p>
            </div>
            <span className="text-xs font-semibold text-indigo-300">{totalTasks} total</span>
          </div>

          {totalTasks === 0 ? (
            <p className="text-xs text-slate-400 py-6 text-center">No action items recorded yet.</p>
          ) : (
            <div className="space-y-4">
              {/* Stacked Horizontal Bar */}
              <div className="w-full h-4 rounded-full bg-obsidian-800 overflow-hidden flex" role="img" aria-label="Action item status distribution bar">
                {statusDist.map((entry) => {
                  const pct = totalTasks > 0 ? (entry.count / totalTasks) * 100 : 0;
                  if (pct <= 0) return null;
                  const style = STATUS_COLORS[entry.status] || STATUS_COLORS.pending;
                  return (
                    <div
                      key={entry.status}
                      style={{ width: `${pct}%` }}
                      className={`${style.bar} h-full transition-all duration-300`}
                      title={`${entry.label}: ${entry.count} (${Math.round(pct)}%)`}
                    />
                  );
                })}
              </div>

              {/* Breakdown Rows */}
              <div className="space-y-2.5">
                {statusDist.map((entry) => {
                  const pct = totalTasks > 0 ? Math.round((entry.count / totalTasks) * 100) : 0;
                  const style = STATUS_COLORS[entry.status] || STATUS_COLORS.pending;
                  return (
                    <div key={entry.status} className="flex items-center justify-between text-xs">
                      <div className="flex items-center space-x-2">
                        <span className={`w-2.5 h-2.5 rounded-full ${style.dot}`} />
                        <span className="text-slate-200 font-medium">{entry.label}</span>
                      </div>
                      <span className={`${style.text} font-semibold`}>
                        {entry.count} ({pct}%)
                      </span>
                    </div>
                  );
                })}
              </div>
            </div>
          )}
        </section>

        {/* Priority Distribution */}
        <section aria-labelledby="priority-chart-title" className="glass-panel rounded-3xl p-5 sm:p-6 border border-obsidian-700 space-y-4">
          <div className="flex items-center justify-between">
            <div>
              <h2 id="priority-chart-title" className="text-sm sm:text-base font-bold text-white">
                Action Item Priority Distribution
              </h2>
              <p className="text-xs text-slate-400">Breakdown across High, Medium, and Low urgency</p>
            </div>
          </div>

          {totalTasks === 0 ? (
            <p className="text-xs text-slate-400 py-6 text-center">No action items recorded yet.</p>
          ) : (
            <div className="space-y-3.5">
              {priorityDist.map((entry) => {
                const pct = totalTasks > 0 ? Math.round((entry.count / totalTasks) * 100) : 0;
                const style = PRIORITY_COLORS[entry.priority] || PRIORITY_COLORS.medium;
                return (
                  <div key={entry.priority} className="space-y-1.5">
                    <div className="flex items-center justify-between text-xs">
                      <span className={`px-2 py-0.5 rounded-md border font-medium ${style.badge}`}>
                        {entry.label}
                      </span>
                      <span className="text-slate-300 font-semibold">
                        {entry.count} tasks ({pct}%)
                      </span>
                    </div>
                    <div className="w-full h-2.5 rounded-full bg-obsidian-800 overflow-hidden">
                      <div
                        className={`h-full ${style.bar} rounded-full transition-all duration-300`}
                        style={{ width: `${pct}%` }}
                      />
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </section>
      </div>

      {/* Meeting Activity Over Time */}
      <section aria-labelledby="activity-chart-title" className="glass-panel rounded-3xl p-5 sm:p-6 border border-obsidian-700 space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
          <div>
            <h2 id="activity-chart-title" className="text-sm sm:text-base font-bold text-white flex items-center space-x-2">
              <Calendar className="w-4 h-4 text-coral-400" />
              <span>Meeting Activity Over Time</span>
            </h2>
            <p className="text-xs text-slate-400">Daily recorded meetings grouped by UTC upload date</p>
          </div>
          <span className="text-xs text-slate-400">{activity.length} active day(s)</span>
        </div>

        {activity.length === 0 ? (
          <p className="text-xs text-slate-400 py-6 text-center">No activity dates available.</p>
        ) : (
          <div className="overflow-x-auto pb-2">
            <div className="min-w-[320px] flex items-end gap-3 h-44 pt-6 px-2 border-b border-obsidian-700/80">
              {activity.map((bucket) => {
                const heightPct = Math.max(12, Math.round((bucket.count / maxActivityCount) * 100));
                return (
                  <div key={bucket.date} className="flex-1 min-w-[56px] max-w-[96px] flex flex-col items-center h-full justify-end group">
                    <span className="text-[11px] font-bold text-indigo-300 mb-1">
                      {bucket.count}
                    </span>
                    <div
                      style={{ height: `${heightPct}%` }}
                      title={`${bucket.date}: ${bucket.count} meeting(s), ${bucket.completed_meetings} completed`}
                      className="w-full max-w-[44px] rounded-t-xl bg-gradient-to-t from-indigo-600 via-violet-500 to-coral-400 opacity-90 group-hover:opacity-100 transition-all shadow-sm"
                    />
                    <span className="text-[10px] text-slate-400 mt-2 font-mono whitespace-nowrap">
                      {bucket.date.slice(5)}
                    </span>
                  </div>
                );
              })}
            </div>
          </div>
        )}
      </section>

      {/* Per-Meeting Task Breakdown */}
      <section aria-labelledby="per-meeting-insights-title" className="glass-panel rounded-3xl p-5 sm:p-6 border border-obsidian-700 space-y-4">
        <div>
          <h2 id="per-meeting-insights-title" className="text-sm sm:text-base font-bold text-white">
            Meeting-Level Task Insights
          </h2>
          <p className="text-xs text-slate-400">Completion progress and overdue counts scoped to each meeting</p>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs border-collapse">
            <thead>
              <tr className="border-b border-obsidian-700 text-slate-400 uppercase text-[10px] tracking-wider">
                <th className="py-2.5 pr-4">Meeting</th>
                <th className="py-2.5 px-3">Date</th>
                <th className="py-2.5 px-3">Total</th>
                <th className="py-2.5 px-3">Done</th>
                <th className="py-2.5 px-3">Pending</th>
                <th className="py-2.5 px-3">Overdue</th>
                <th className="py-2.5 pl-3 text-right">Completion</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-obsidian-800/80">
              {perMeeting.map((row) => (
                <tr key={row.meeting_id} className="hover:bg-obsidian-900/60 transition-colors">
                  <td className="py-3 pr-4 font-medium text-slate-200 max-w-[220px] truncate">
                    {onSelectMeetingById ? (
                      <button
                        type="button"
                        onClick={() => onSelectMeetingById(row.meeting_id)}
                        className="inline-flex items-center space-x-1 text-indigo-300 hover:text-indigo-200 hover:underline truncate max-w-full"
                      >
                        <span className="truncate">{row.meeting_title}</span>
                        <ArrowUpRight className="w-3 h-3 flex-shrink-0" />
                      </button>
                    ) : (
                      row.meeting_title
                    )}
                  </td>
                  <td className="py-3 px-3 text-slate-400 whitespace-nowrap">{formatIST(row.created_at)}</td>
                  <td className="py-3 px-3 text-slate-200 font-semibold">{row.total}</td>
                  <td className="py-3 px-3 text-emerald-300 font-semibold">{row.completed}</td>
                  <td className="py-3 px-3 text-amber-300 font-semibold">{row.pending}</td>
                  <td className="py-3 px-3">
                    <span className={row.overdue > 0 ? 'text-rose-300 font-bold' : 'text-slate-500'}>
                      {row.overdue}
                    </span>
                  </td>
                  <td className="py-3 pl-3 text-right">
                    <div className="inline-flex items-center space-x-2">
                      <div className="w-16 h-1.5 rounded-full bg-obsidian-800 overflow-hidden hidden sm:block">
                        <div
                          className="h-full bg-gradient-to-r from-indigo-500 to-coral-400 rounded-full"
                          style={{ width: `${row.completion_percentage}%` }}
                        />
                      </div>
                      <span className="font-semibold text-slate-200">{row.completion_percentage}%</span>
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
}
