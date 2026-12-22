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
  completed: { bar: 'bg-status-success', dot: 'bg-status-success', text: 'text-status-success' },
  pending: { bar: 'bg-accent-secondary', dot: 'bg-accent-secondary', text: 'text-accent-secondary' },
  overdue: { bar: 'bg-status-danger', dot: 'bg-status-danger', text: 'text-status-danger' },
};

const PRIORITY_COLORS = {
  high: { bar: 'bg-status-danger', badge: 'bg-status-danger/10 text-status-danger border-status-danger/25' },
  medium: { bar: 'bg-status-warning', badge: 'bg-status-warning/10 text-status-warning border-status-warning/25' },
  low: { bar: 'bg-accent-secondary', badge: 'bg-accent-secondary/10 text-accent-secondary border-accent-secondary/25' },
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
      <div className="bg-surface rounded-xl p-10 border border-line text-center flex flex-col items-center justify-center space-y-2.5">
        <Loader2 className="w-6 h-6 text-accent animate-spin" />
        <p className="text-sm font-semibold text-ink">Computing Meeting Analytics...</p>
        <p className="text-xs text-secondary">Aggregating persisted meetings, task completions, and deadlines.</p>
      </div>
    );
  }

  if (error && !analytics) {
    return (
      <div role="alert" className="bg-surface rounded-xl p-8 sm:p-10 border border-status-danger/35 text-center flex flex-col items-center space-y-4">
        <AlertCircle className="w-7 h-7 text-status-danger" />
        <div className="max-w-md space-y-1">
          <h2 className="text-base font-semibold text-ink">Unable to Load Analytics</h2>
          <p className="text-xs text-status-danger">{error}</p>
        </div>
        {onRefresh && (
          <button
            type="button"
            onClick={onRefresh}
            className="px-4 py-2 rounded-lg bg-status-dangerBg hover:bg-status-danger/20 border border-status-danger/35 text-status-danger text-xs font-medium inline-flex items-center space-x-1.5"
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
      <div className="bg-surface rounded-xl p-10 border border-line text-center flex flex-col items-center space-y-4">
        <div className="w-11 h-11 rounded-xl bg-elevated border border-line flex items-center justify-center text-accent">
          <BarChart3 className="w-5 h-5" />
        </div>
        <div className="max-w-md space-y-1">
          <h2 className="text-base font-semibold text-ink">No Meeting Analytics Yet</h2>
          <p className="text-xs sm:text-sm text-secondary">
            Upload and summarize your first meeting to track completion rates, priority breakdowns, and activity trends.
          </p>
        </div>
        {onGoToUpload && (
          <button
            type="button"
            onClick={onGoToUpload}
            className="px-4 py-2 rounded-lg bg-accent hover:bg-accent-hover text-accent-contrast text-xs sm:text-sm font-semibold transition-colors"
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
      icon: <Mic className="w-3.5 h-3.5 text-accent" />,
    },
    {
      label: 'Total Action Items',
      value: summary.total_action_items,
      icon: <ListChecks className="w-3.5 h-3.5 text-accent-secondary" />,
    },
    {
      label: 'Completed Tasks',
      value: summary.completed_action_items,
      icon: <CheckCircle2 className="w-3.5 h-3.5 text-status-success" />,
    },
    {
      label: 'Pending Tasks',
      value: summary.pending_action_items,
      icon: <Clock className="w-3.5 h-3.5 text-status-warning" />,
    },
    {
      label: 'Overdue Tasks',
      value: summary.overdue_action_items,
      icon: <AlertTriangle className="w-3.5 h-3.5 text-status-danger" />,
    },
    {
      label: 'Completion Rate',
      value: `${summary.completion_percentage}%`,
      icon: <TrendingUp className="w-3.5 h-3.5 text-accent" />,
    },
  ];

  return (
    <div className="space-y-5 animate-fade-in">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-4 border-b border-line-subtle">
        <div>
          <div className="flex items-center space-x-2">
            <BarChart3 className="w-5 h-5 text-accent flex-shrink-0" />
            <h1 className="text-lg sm:text-xl font-semibold text-ink tracking-tight">
              Meeting Analytics Dashboard
            </h1>
          </div>
          <p className="text-xs text-secondary mt-1">
            Live productivity metrics calculated from persisted meetings and action items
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
            <span>Refresh Metrics</span>
          </button>
        )}
      </div>

      {error && (
        <div role="alert" className="px-3.5 py-2.5 rounded-xl bg-status-dangerBg border border-status-danger/35 text-status-danger text-xs flex items-center space-x-2">
          <AlertCircle className="w-4 h-4 flex-shrink-0" />
          <span>{error}</span>
        </div>
      )}

      {/* KPI Cards Grid */}
      <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-3">
        {kpiCards.map((card) => (
          <div
            key={card.label}
            className="rounded-xl p-4 bg-surface border border-line flex flex-col justify-between space-y-2"
          >
            <div className="flex items-center justify-between gap-2">
              <span className="text-[11px] font-medium text-secondary truncate">{card.label}</span>
              <span className="flex-shrink-0">{card.icon}</span>
            </div>
            <p className="text-xl sm:text-2xl font-semibold text-ink tracking-tight tabular-nums">
              {card.value}
            </p>
          </div>
        ))}
      </div>

      {/* Charts Row */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
        {/* Status Distribution */}
        <section aria-labelledby="status-chart-title" className="bg-surface rounded-xl p-5 border border-line space-y-4">
          <div className="flex items-center justify-between">
            <div>
              <h2 id="status-chart-title" className="text-sm sm:text-base font-semibold text-ink">
                Action Item Status Distribution
              </h2>
              <p className="text-xs text-secondary">Completed vs. pending on-track vs. overdue</p>
            </div>
            <span className="text-xs font-medium text-accent tabular-nums">{totalTasks} total</span>
          </div>

          {totalTasks === 0 ? (
            <p className="text-xs text-secondary py-6 text-center">No action items recorded yet.</p>
          ) : (
            <div className="space-y-4">
              {/* Stacked Horizontal Bar */}
              <div className="w-full h-3 rounded-full bg-subtle overflow-hidden flex" role="img" aria-label="Action item status distribution bar">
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
              <div className="space-y-2.5 pt-1">
                {statusDist.map((entry) => {
                  const pct = totalTasks > 0 ? Math.round((entry.count / totalTasks) * 100) : 0;
                  const style = STATUS_COLORS[entry.status] || STATUS_COLORS.pending;
                  return (
                    <div key={entry.status} className="flex items-center justify-between text-xs">
                      <div className="flex items-center space-x-2">
                        <span className={`w-2 h-2 rounded-full ${style.dot}`} />
                        <span className="text-body font-medium">{entry.label}</span>
                      </div>
                      <span className={`${style.text} font-medium tabular-nums`}>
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
        <section aria-labelledby="priority-chart-title" className="bg-surface rounded-xl p-5 border border-line space-y-4">
          <div>
            <h2 id="priority-chart-title" className="text-sm sm:text-base font-semibold text-ink">
              Action Item Priority Distribution
            </h2>
            <p className="text-xs text-secondary">Breakdown across High, Medium, and Low urgency</p>
          </div>

          {totalTasks === 0 ? (
            <p className="text-xs text-secondary py-6 text-center">No action items recorded yet.</p>
          ) : (
            <div className="space-y-3.5">
              {priorityDist.map((entry) => {
                const pct = totalTasks > 0 ? Math.round((entry.count / totalTasks) * 100) : 0;
                const style = PRIORITY_COLORS[entry.priority] || PRIORITY_COLORS.medium;
                return (
                  <div key={entry.priority} className="space-y-1.5">
                    <div className="flex items-center justify-between text-xs">
                      <span className={`px-2 py-0.5 rounded border font-medium ${style.badge}`}>
                        {entry.label}
                      </span>
                      <span className="text-body font-medium tabular-nums">
                        {entry.count} tasks ({pct}%)
                      </span>
                    </div>
                    <div className="w-full h-2 rounded-full bg-subtle overflow-hidden">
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
      <section aria-labelledby="activity-chart-title" className="bg-surface rounded-xl p-5 border border-line space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
          <div>
            <h2 id="activity-chart-title" className="text-sm sm:text-base font-semibold text-ink flex items-center space-x-2">
              <Calendar className="w-4 h-4 text-accent" />
              <span>Meeting Activity Over Time</span>
            </h2>
            <p className="text-xs text-secondary">Daily recorded meetings grouped by upload date (Asia/Kolkata)</p>
          </div>
          <span className="text-xs text-secondary tabular-nums">{activity.length} active day(s)</span>
        </div>

        {activity.length === 0 ? (
          <p className="text-xs text-secondary py-6 text-center">No activity dates available.</p>
        ) : (
          <div className="overflow-x-auto pb-1">
            <div className="min-w-[300px] flex items-end gap-3 h-40 pt-6 px-2 border-b border-line-subtle">
              {activity.map((bucket) => {
                const heightPct = Math.max(12, Math.round((bucket.count / maxActivityCount) * 100));
                return (
                  <div key={bucket.date} className="flex-1 min-w-[52px] max-w-[88px] flex flex-col items-center h-full justify-end group">
                    <span className="text-[11px] font-medium text-accent mb-1 tabular-nums">
                      {bucket.count}
                    </span>
                    <div
                      style={{ height: `${heightPct}%` }}
                      title={`${bucket.date}: ${bucket.count} meeting(s), ${bucket.completed_meetings} completed`}
                      className="w-full max-w-[36px] rounded-t-md bg-accent/80 group-hover:bg-accent transition-colors"
                    />
                    <span className="text-[10px] text-secondary mt-2 font-mono whitespace-nowrap tabular-nums">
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
      <section aria-labelledby="per-meeting-insights-title" className="bg-surface rounded-xl p-5 border border-line space-y-4">
        <div>
          <h2 id="per-meeting-insights-title" className="text-sm sm:text-base font-semibold text-ink">
            Meeting-Level Task Insights
          </h2>
          <p className="text-xs text-secondary">Completion progress and overdue counts scoped to each meeting</p>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs border-collapse">
            <thead>
              <tr className="border-b border-line-subtle text-secondary uppercase text-[10px] tracking-wider">
                <th className="py-2.5 pr-4 font-medium">Meeting</th>
                <th className="py-2.5 px-3 font-medium">Date</th>
                <th className="py-2.5 px-3 font-medium">Total</th>
                <th className="py-2.5 px-3 font-medium">Done</th>
                <th className="py-2.5 px-3 font-medium">Pending</th>
                <th className="py-2.5 px-3 font-medium">Overdue</th>
                <th className="py-2.5 pl-3 text-right font-medium">Completion</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-line-subtle">
              {perMeeting.map((row) => (
                <tr key={row.meeting_id} className="hover:bg-elevated/40 transition-colors">
                  <td className="py-3 pr-4 font-medium text-ink max-w-[220px] truncate">
                    {onSelectMeetingById ? (
                      <button
                        type="button"
                        onClick={() => onSelectMeetingById(row.meeting_id)}
                        className="inline-flex items-center space-x-1 text-accent hover:underline truncate max-w-full focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/70 rounded"
                      >
                        <span className="truncate">{row.meeting_title}</span>
                        <ArrowUpRight className="w-3 h-3 flex-shrink-0" />
                      </button>
                    ) : (
                      row.meeting_title
                    )}
                  </td>
                  <td className="py-3 px-3 text-secondary whitespace-nowrap tabular-nums">{formatIST(row.created_at)}</td>
                  <td className="py-3 px-3 text-ink font-medium tabular-nums">{row.total}</td>
                  <td className="py-3 px-3 text-status-success font-medium tabular-nums">{row.completed}</td>
                  <td className="py-3 px-3 text-status-warning font-medium tabular-nums">{row.pending}</td>
                  <td className="py-3 px-3 tabular-nums">
                    <span className={row.overdue > 0 ? 'text-status-danger font-semibold' : 'text-muted'}>
                      {row.overdue}
                    </span>
                  </td>
                  <td className="py-3 pl-3 text-right tabular-nums">
                    <div className="inline-flex items-center space-x-2">
                      <div className="w-16 h-1.5 rounded-full bg-subtle overflow-hidden hidden sm:block">
                        <div
                          className="h-full bg-accent rounded-full"
                          style={{ width: `${row.completion_percentage}%` }}
                        />
                      </div>
                      <span className="font-medium text-ink">{row.completion_percentage}%</span>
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
