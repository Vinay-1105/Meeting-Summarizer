import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import esbuild from 'esbuild';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const frontendRoot = path.resolve(__dirname, '..');
const nodeRequire = createRequire(import.meta.url);

function customRequire(id) {
  const loaded = nodeRequire(id);
  if (id === 'react-markdown' && loaded && typeof loaded !== 'function' && typeof loaded.default === 'function') {
    return loaded.default;
  }
  return loaded;
}

async function loadComponent(relPath) {
  const fullPath = path.join(frontendRoot, relPath);
  const result = await esbuild.build({
    entryPoints: [fullPath],
    bundle: true,
    write: false,
    format: 'cjs',
    platform: 'node',
    packages: 'external',
    jsx: 'automatic',
    define: {
      'import.meta.env': JSON.stringify({ VITE_API_URL: 'http://localhost:5000' }),
    },
  });
  const code = result.outputFiles[0].text;
  const mod = { exports: {} };
  const fn = new Function('exports', 'require', 'module', '__filename', '__dirname', code);
  fn(mod.exports, customRequire, mod, fullPath, path.dirname(fullPath));
  return mod.exports.default;
}

test('AudioUploader advertises 25MB limit and accessible dropzone semantics', async () => {
  const AudioUploader = await loadComponent('src/components/AudioUploader.jsx');
  const html = renderToStaticMarkup(
    React.createElement(AudioUploader, { onUploadSuccess: () => {}, isProcessing: false })
  );
  assert.match(html, /Max 25MB/);
  assert.doesNotMatch(html, /100MB/);
  assert.match(html, /role="button"/);
  assert.match(html, /tabindex="0"/i);
});

test('ActionItemsViewer renders accessible checkbox buttons for action items', async () => {
  const ActionItemsViewer = await loadComponent('src/components/ActionItemsViewer.jsx');
  const summary = '## Executive Summary\nSync.\n\n## Action Items\n- [ ] **Ship fix** - Assigned to: *Alice* | Deadline: *Friday*';
  const html = renderToStaticMarkup(
    React.createElement(ActionItemsViewer, { summary, filename: 'sync.mp3' })
  );
  assert.match(html, /role="checkbox"/);
  assert.match(html, /aria-checked="false"/);
  assert.match(html, /0 of 1 Done/);
  assert.match(html, /Ship fix/);
});

test('ActionItemsViewer renders persisted action items with completion progress', async () => {
  const ActionItemsViewer = await loadComponent('src/components/ActionItemsViewer.jsx');
  const persisted = [
    { id: 101, description: 'Draft API spec', assignee: 'Bob', priority: 'high', deadline: 'Friday', is_completed: true },
    { id: 102, description: 'Add migration tests', assignee: 'Alice', priority: 'medium', deadline: 'Monday', is_completed: false },
  ];
  const html = renderToStaticMarkup(
    React.createElement(ActionItemsViewer, {
      meetingId: 5,
      summary: '## Executive Summary\nDone.',
      actionItems: persisted,
      filename: 'sync.mp3',
      onUpdateActionItem: () => {},
      onCreateActionItem: () => {},
      onDeleteActionItem: () => {},
    })
  );
  assert.match(html, /1 of 2 Done/);
  assert.match(html, /50%/);
  assert.match(html, /aria-checked="true"/);
  assert.match(html, /aria-checked="false"/);
  assert.match(html, /Draft API spec/);
  assert.match(html, /Bob/);
  assert.match(html, /high/);
  assert.match(html, /Friday/);
  assert.match(html, /Add Task/);
  assert.match(html, /All \(2\)/);
});

test('ActionItemsViewer shows empty state when persisted actionItems array is empty', async () => {
  const ActionItemsViewer = await loadComponent('src/components/ActionItemsViewer.jsx');
  const html = renderToStaticMarkup(
    React.createElement(ActionItemsViewer, {
      meetingId: 6,
      summary: '## Action Items\n- *No action items were identified.*',
      actionItems: [],
      filename: 'quote.mp3',
    })
  );
  assert.match(html, /No explicit action items detected/);
  assert.doesNotMatch(html, /role="checkbox"/);
});

test('TranscriptViewer renders timestamps tab, audio player, and seek buttons', async () => {
  const TranscriptViewer = await loadComponent('src/components/TranscriptViewer.jsx');
  const htmlWithSegments = renderToStaticMarkup(
    React.createElement(TranscriptViewer, {
      transcript: 'Hello world',
      segments: [{ id: 1, start: 65, end: 70, text: 'Hello world' }],
      audioUrl: 'http://localhost:5000/api/meetings/1/audio',
      filename: 'sync.mp3',
    })
  );
  assert.match(htmlWithSegments, /Timestamps/);
  assert.match(htmlWithSegments, /Recording Playback/);
  assert.match(htmlWithSegments, /<audio/);

  const htmlLoading = renderToStaticMarkup(
    React.createElement(TranscriptViewer, {
      transcript: 'Hello world',
      segments: [],
      isLoading: true,
      filename: 'sync.mp3',
    })
  );
  assert.match(htmlLoading, /Loading timestamps\.\.\./);

  const htmlMissingAudio = renderToStaticMarkup(
    React.createElement(TranscriptViewer, {
      transcript: 'Hello world',
      segments: [],
      audioUrl: null,
      audioMissing: true,
      filename: 'sync.mp3',
    })
  );
  assert.match(htmlMissingAudio, /Audio recording is missing or unavailable/);
  assert.doesNotMatch(htmlMissingAudio, /Retry Audio/);

  const htmlAudioError = renderToStaticMarkup(
    React.createElement(TranscriptViewer, {
      transcript: 'Hello world',
      segments: [],
      audioUrl: 'https://YOUR-RENDER-SERVICE.onrender.com/api/meetings/1/audio',
      initialAudioError: 'Audio playback failed or the playback link expired. Click Retry Audio to reload it.',
      filename: 'sync.mp3',
    })
  );
  assert.match(htmlAudioError, /Audio playback failed or the playback link expired/);
  assert.match(htmlAudioError, /Retry Audio/);
});

test('SummaryCard renders valid Tailwind classes, style tabs, and empty style state', async () => {
  const SummaryCard = await loadComponent('src/components/SummaryCard.jsx');
  const summary = [
    '## Executive Summary',
    '> Important quote',
    '',
    '## Discussion Highlights & Strategic Context',
    '- Topic A',
  ].join('\n');

  const html = renderToStaticMarkup(
    React.createElement(SummaryCard, {
      summary,
      summaryType: 'executive',
      summaries: { executive: { content_markdown: summary } },
      onSelectSummaryType: () => {},
      onGenerateSummary: () => {},
      filename: 'sync.mp3',
    })
  );
  assert.match(html, /border-l-4/);
  assert.doesNotMatch(html, /border-l-3/);
  assert.match(html, /aria-expanded="false"/);
  assert.match(html, /Executive/);
  assert.match(html, /Technical/);
  assert.match(html, /Business/);
  assert.match(html, /Academic/);

  const ungeneratedHtml = renderToStaticMarkup(
    React.createElement(SummaryCard, {
      summary,
      summaryType: 'technical',
      summaries: { executive: { content_markdown: summary } },
      onSelectSummaryType: () => {},
      onGenerateSummary: () => {},
      filename: 'sync.mp3',
    })
  );
  assert.match(ungeneratedHtml, /Generate Technical Summary/);

  const exportUiHtml = renderToStaticMarkup(
    React.createElement(SummaryCard, {
      summary,
      summaryType: 'executive',
      summaries: { executive: { content_markdown: summary } },
      onSelectSummaryType: () => {},
      onGenerateSummary: () => {},
      onExportPdf: () => {},
      onExportDocx: () => {},
      onOpenFollowUpEmail: () => {},
      exportingFormat: 'pdf',
      exportError: 'PDF generation failed',
      filename: 'sync.mp3',
    })
  );
  assert.match(exportUiHtml, /Generate Follow-up Email/);
  assert.match(exportUiHtml, /Exporting PDF\.\.\./);
  assert.match(exportUiHtml, /PDF generation failed/);
});

test('ActionItemsViewer renders Export CSV button, loading indicator, and export errors', async () => {
  const ActionItemsViewer = await loadComponent('src/components/ActionItemsViewer.jsx');
  const persisted = [
    { id: 101, description: 'Draft spec', assignee: 'Bob', priority: 'high', deadline: 'Friday', is_completed: false },
  ];
  const html = renderToStaticMarkup(
    React.createElement(ActionItemsViewer, {
      meetingId: 5,
      summary: '## Executive Summary\nDone.',
      actionItems: persisted,
      filename: 'sync.mp3',
      onExportCsv: () => {},
      isExportingCsv: true,
      exportError: 'No action items to export',
    })
  );
  assert.match(html, /Exporting\.\.\./);
  assert.match(html, /No action items to export/);
});

test('FollowUpEmailModal renders loading, error, and editable email draft controls', async () => {
  const FollowUpEmailModal = await loadComponent('src/components/FollowUpEmailModal.jsx');

  const loadingHtml = renderToStaticMarkup(
    React.createElement(FollowUpEmailModal, {
      isOpen: true,
      meetingTitle: 'Weekly_Sync.m4a',
      summaryType: 'executive',
      draft: null,
      isGenerating: true,
      onClose: () => {},
    })
  );
  assert.match(loadingHtml, /Drafting Follow-up Email/);

  const errorHtml = renderToStaticMarkup(
    React.createElement(FollowUpEmailModal, {
      isOpen: true,
      meetingTitle: 'Weekly_Sync.m4a',
      summaryType: 'executive',
      draft: null,
      isGenerating: false,
      error: 'AI service timed out',
      onRegenerate: () => {},
      onClose: () => {},
    })
  );
  assert.match(errorHtml, /AI service timed out/);
  assert.match(errorHtml, /Retry/);

  const draftHtml = renderToStaticMarkup(
    React.createElement(FollowUpEmailModal, {
      isOpen: true,
      meetingTitle: 'Weekly_Sync.m4a',
      summaryType: 'technical',
      draft: {
        subject: 'Follow-up: Architecture Sync',
        body: 'Hi team,\n\nThanks for joining.',
      },
      isGenerating: false,
      onChangeDraft: () => {},
      onRegenerate: () => {},
      onClose: () => {},
    })
  );
  assert.match(draftHtml, /Follow-up: Architecture Sync/);
  assert.match(draftHtml, /Thanks for joining\./);
  assert.match(draftHtml, /Copy Email/);
  assert.match(draftHtml, /Regenerate/);
  assert.match(draftHtml, /Download TXT/);
});

test('API_ENDPOINTS generates expected Phase 1C export and email URLs', async () => {
  const configPath = path.join(frontendRoot, 'src/config.js');
  const result = await esbuild.build({
    entryPoints: [configPath],
    bundle: false,
    write: false,
    format: 'cjs',
    platform: 'node',
    define: {
      'import.meta.env': JSON.stringify({ VITE_API_URL: 'http://localhost:5000' }),
    },
  });
  const mod = { exports: {} };
  const fn = new Function('exports', 'module', result.outputFiles[0].text);
  fn(mod.exports, mod);
  const { API_ENDPOINTS } = mod.exports;

  assert.equal(
    API_ENDPOINTS.exportPdf(12, 'technical'),
    'http://localhost:5000/api/meetings/12/export/pdf?summary_type=technical'
  );
  assert.equal(
    API_ENDPOINTS.exportDocx(12, 'business'),
    'http://localhost:5000/api/meetings/12/export/docx?summary_type=business'
  );
  assert.equal(
    API_ENDPOINTS.exportCsv(12),
    'http://localhost:5000/api/meetings/12/export/csv'
  );
  assert.equal(
    API_ENDPOINTS.followUpEmail(12),
    'http://localhost:5000/api/meetings/12/follow-up-email'
  );
  assert.equal(
    API_ENDPOINTS.analytics,
    'http://localhost:5000/api/analytics'
  );
  assert.equal(
    API_ENDPOINTS.globalActionItems({ status: 'pending', priority: 'high', assignee: 'Mira', deadline: 'all', q: 'rate', page: 2, per_page: 15 }),
    'http://localhost:5000/api/action-items?status=pending&priority=high&assignee=Mira&q=rate&page=2&per_page=15'
  );
  assert.equal(
    API_ENDPOINTS.meetingsList({ page: 1 }),
    'http://localhost:5000/api/meetings'
  );
  assert.equal(
    API_ENDPOINTS.meetingsList({ page: 3, per_page: 10 }),
    'http://localhost:5000/api/meetings?page=3&per_page=10'
  );

  // Relative empty VITE_API_URL enables same-origin Nginx reverse proxy routing in Docker
  const relResult = await esbuild.build({
    entryPoints: [configPath],
    bundle: false,
    write: false,
    format: 'cjs',
    platform: 'node',
    define: {
      'import.meta.env': JSON.stringify({ VITE_API_URL: '' }),
    },
  });
  const relMod = { exports: {} };
  const relFn = new Function('exports', 'module', relResult.outputFiles[0].text);
  relFn(relMod.exports, relMod);
  assert.equal(relMod.exports.API_BASE_URL, '');
  assert.equal(relMod.exports.API_ENDPOINTS.meetings, '/api/meetings');
  assert.equal(relMod.exports.API_ENDPOINTS.analytics, '/api/analytics');

  // Decoupled Render deployment URL supports HTTPS backend origin without trailing slash
  const renderResult = await esbuild.build({
    entryPoints: [configPath],
    bundle: false,
    write: false,
    format: 'cjs',
    platform: 'node',
    define: {
      'import.meta.env': JSON.stringify({ VITE_API_URL: 'https://YOUR-RENDER-SERVICE.onrender.com/' }),
    },
  });
  const renderMod = { exports: {} };
  const renderFn = new Function('exports', 'module', renderResult.outputFiles[0].text);
  renderFn(renderMod.exports, renderMod);
  assert.equal(renderMod.exports.API_BASE_URL, 'https://YOUR-RENDER-SERVICE.onrender.com');
  assert.equal(
    renderMod.exports.API_ENDPOINTS.meetingAudio(4),
    'https://YOUR-RENDER-SERVICE.onrender.com/api/meetings/4/audio'
  );
});

test('AnalyticsDashboard renders loading, error, empty, and populated analytics views', async () => {
  const AnalyticsDashboard = await loadComponent('src/components/AnalyticsDashboard.jsx');

  const loadingHtml = renderToStaticMarkup(
    React.createElement(AnalyticsDashboard, { analytics: null, isLoading: true })
  );
  assert.match(loadingHtml, /Computing Meeting Analytics\.\.\./);

  const errorHtml = renderToStaticMarkup(
    React.createElement(AnalyticsDashboard, {
      analytics: null,
      error: 'Database offline',
      onRefresh: () => {},
    })
  );
  assert.match(errorHtml, /Unable to Load Analytics/);
  assert.match(errorHtml, /Database offline/);
  assert.match(errorHtml, /Retry/);

  const emptyHtml = renderToStaticMarkup(
    React.createElement(AnalyticsDashboard, {
      analytics: { summary: { total_meetings: 0, total_action_items: 0, completed_action_items: 0, pending_action_items: 0, overdue_action_items: 0, completion_percentage: 0 } },
      onGoToUpload: () => {},
    })
  );
  assert.match(emptyHtml, /No Meeting Analytics Yet/);
  assert.match(emptyHtml, /Upload First Meeting/);

  const populatedHtml = renderToStaticMarkup(
    React.createElement(AnalyticsDashboard, {
      analytics: {
        summary: {
          total_meetings: 4,
          total_action_items: 8,
          completed_action_items: 5,
          pending_action_items: 3,
          overdue_action_items: 1,
          completion_percentage: 62.5,
        },
        status_distribution: [
          { status: 'completed', label: 'Completed', count: 5 },
          { status: 'pending', label: 'Pending (On Track)', count: 2 },
          { status: 'overdue', label: 'Overdue', count: 1 },
        ],
        priority_distribution: [
          { priority: 'high', label: 'High', count: 3 },
          { priority: 'medium', label: 'Medium', count: 4 },
          { priority: 'low', label: 'Low', count: 1 },
        ],
        meeting_activity: [{ date: '2026-11-26', count: 4, completed_meetings: 4 }],
        per_meeting_insights: [
          {
            meeting_id: 1,
            meeting_title: 'Weekly_Sync.m4a',
            created_at: '2026-11-26T05:00:00Z',
            total: 4,
            completed: 2,
            pending: 2,
            overdue: 1,
            completion_percentage: 50.0,
          },
        ],
      },
      onSelectMeetingById: () => {},
    })
  );
  assert.match(populatedHtml, /Meeting Analytics Dashboard/);
  assert.match(populatedHtml, /62\.5%/);
  assert.match(populatedHtml, /Action Item Status Distribution/);
  assert.match(populatedHtml, /Action Item Priority Distribution/);
  assert.match(populatedHtml, /Meeting Activity Over Time/);
  assert.match(populatedHtml, /Weekly_Sync\.m4a/);
});

test('AllActionItemsPage renders loading, error, empty, filters, and tasks across meetings', async () => {
  const AllActionItemsPage = await loadComponent('src/components/AllActionItemsPage.jsx');

  const loadingHtml = renderToStaticMarkup(
    React.createElement(AllActionItemsPage, { items: [], isLoading: true })
  );
  assert.match(loadingHtml, /Loading action items\.\.\./);

  const errorHtml = renderToStaticMarkup(
    React.createElement(AllActionItemsPage, { items: [], error: 'Failed to fetch tasks' })
  );
  assert.match(errorHtml, /Failed to fetch tasks/);

  const emptyFilteredHtml = renderToStaticMarkup(
    React.createElement(AllActionItemsPage, {
      items: [],
      totalCount: 5,
      filters: { status: 'completed', priority: 'all', assignee: 'all', deadline: 'all', q: 'xyz' },
      onResetFilters: () => {},
    })
  );
  assert.match(emptyFilteredHtml, /No matching action items found/);
  assert.match(emptyFilteredHtml, /Clear Filters/);

  const populatedHtml = renderToStaticMarkup(
    React.createElement(AllActionItemsPage, {
      items: [
        {
          id: 11,
          meeting_id: 2,
          meeting_title: 'Product_Sync.m4a',
          description: 'Ship analytics dashboard',
          assignee: 'Mira',
          priority: 'high',
          deadline: '2020-01-10',
          deadline_status: 'overdue',
          is_overdue: true,
          is_completed: false,
        },
      ],
      totalCount: 1,
      assignees: ['Mira', 'Karan'],
      filters: { status: 'all', priority: 'all', assignee: 'all', deadline: 'all', q: '' },
      onUpdateActionItem: () => {},
      onOpenMeeting: () => {},
    })
  );
  assert.match(populatedHtml, /All Action Items/);
  assert.match(populatedHtml, /Ship analytics dashboard/);
  assert.match(populatedHtml, /Product_Sync\.m4a/);
  assert.match(populatedHtml, /Overdue/);
  assert.match(populatedHtml, /filter-status/);
  assert.match(populatedHtml, /filter-priority/);
  assert.match(populatedHtml, /filter-assignee/);
  assert.match(populatedHtml, /filter-deadline/);
  assert.match(populatedHtml, /Edit/);
});

test('Navbar renders navigation tabs and MeetingHistory renders per-meeting task insights', async () => {
  const Navbar = await loadComponent('src/components/Navbar.jsx');
  const navHtml = renderToStaticMarkup(
    React.createElement(Navbar, {
      onReset: () => {},
      activeView: 'analytics',
      onNavigateView: () => {},
      pendingActionItemsCount: 3,
    })
  );
  assert.match(navHtml, /Workspace/);
  assert.match(navHtml, /Analytics/);
  assert.match(navHtml, /All Action Items/);
  assert.match(navHtml, />3</);

  const MeetingHistory = await loadComponent('src/components/MeetingHistory.jsx');
  const historyHtml = renderToStaticMarkup(
    React.createElement(MeetingHistory, {
      meetings: [
        {
          id: 1,
          filename: 'Weekly.m4a',
          status: 'completed',
          transcript: 'Hi',
          summary: 'Summary',
          created_at: '2026-08-22T05:18:23Z',
          task_insights: { total: 4, completed: 2, pending: 2, overdue: 1, completion_percentage: 50.0 },
        },
      ],
      onSelectMeeting: () => {},
      activeMeetingId: 1,
      onDeleteMeeting: () => {},
    })
  );
  assert.match(historyHtml, /2\/4 tasks \(50%\)/);
  assert.match(historyHtml, /1 overdue/);
});

test('MeetingHistory renders failed status badge and mobile-accessible delete button', async () => {
  const MeetingHistory = await loadComponent('src/components/MeetingHistory.jsx');
  const meetings = [
    {
      id: 7,
      filename: 'मीटिंग.mp3',
      status: 'failed',
      transcript: null,
      summary: null,
      created_at: '2026-08-22T05:18:23Z',
    },
  ];
  const html = renderToStaticMarkup(
    React.createElement(MeetingHistory, {
      meetings,
      onSelectMeeting: () => {},
      activeMeetingId: 7,
      onDeleteMeeting: () => {},
      onRefresh: () => {},
      isLoading: false,
    })
  );
  assert.match(html, /मीटिंग\.mp3/);
  assert.match(html, /Failed/);
  assert.match(html, /aria-label="Delete मीटिंग\.mp3"/);
  assert.match(html, /opacity-100 sm:opacity-0/);
});

test('MeetingHistory renders pagination controls, lightweight flags, loading, and retry error state', async () => {
  const MeetingHistory = await loadComponent('src/components/MeetingHistory.jsx');

  const loadingHtml = renderToStaticMarkup(
    React.createElement(MeetingHistory, {
      meetings: [],
      isLoading: true,
    })
  );
  assert.match(loadingHtml, /Loading meeting history\.\.\./);

  const errorHtml = renderToStaticMarkup(
    React.createElement(MeetingHistory, {
      meetings: [],
      error: 'Network timeout',
      onRefresh: () => {},
    })
  );
  assert.match(errorHtml, /Network timeout/);
  assert.match(errorHtml, /Retry/);

  const paginatedHtml = renderToStaticMarkup(
    React.createElement(MeetingHistory, {
      meetings: [
        {
          id: 9,
          filename: 'Lightweight.m4a',
          status: 'completed',
          has_transcript: true,
          has_summary: true,
          created_at: '2026-11-26T05:00:00Z',
          task_insights: { total: 2, completed: 1, pending: 1, overdue: 0, completion_percentage: 50.0 },
        },
      ],
      pagination: { page: 2, per_page: 20, total: 35, pages: 3, has_next: true, has_prev: true },
      onPageChange: () => {},
      onSelectMeeting: () => {},
      onDeleteMeeting: () => {},
    })
  );
  assert.match(paginatedHtml, /Summary Ready/);
  assert.match(paginatedHtml, /\(35\)/);
  assert.match(paginatedHtml, /Prev/);
  assert.match(paginatedHtml, /Next/);
  assert.match(paginatedHtml, /Page .*2.* of .*3/);
});

test('AllActionItemsPage renders pagination bar and retry option on error', async () => {
  const AllActionItemsPage = await loadComponent('src/components/AllActionItemsPage.jsx');

  const html = renderToStaticMarkup(
    React.createElement(AllActionItemsPage, {
      items: [
        {
          id: 1,
          meeting_id: 2,
          meeting_title: 'Sync.m4a',
          description: 'Review security audit',
          assignee: 'Mira',
          priority: 'high',
          deadline: '2026-11-28',
          deadline_status: 'upcoming',
          is_completed: false,
        },
      ],
      totalCount: 30,
      filteredCount: 25,
      pagination: { page: 2, per_page: 10, total: 25, pages: 3, has_next: true, has_prev: true },
      error: 'Temporary gateway issue',
      onPageChange: () => {},
      onRefresh: () => {},
    })
  );
  assert.match(html, /25 of 30/);
  assert.match(html, /Showing .*1.* of .*25.* matching action items/);
  assert.match(html, /Page 2 of 3/);
  assert.match(html, /Previous/);
  assert.match(html, /Next/);
  assert.match(html, /Retry/);
});
