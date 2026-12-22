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

async function loadModule(relPath) {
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
  return mod.exports;
}

async function loadComponent(relPath) {
  const exportsObj = await loadModule(relPath);
  return exportsObj.default;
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

test('AudioPlayer renders custom dark controls, speed options, seek/volume sliders, and audio element', async () => {
  const AudioPlayer = await loadComponent('src/components/AudioPlayer.jsx');
  const html = renderToStaticMarkup(
    React.createElement(AudioPlayer, {
      src: 'http://localhost:5000/api/meetings/1/audio',
      label: 'Recording Playback',
      subtitle: 'Click any timestamp below to seek',
    })
  );
  assert.match(html, /<audio/);
  assert.match(html, /aria-label="Play audio"/);
  assert.match(html, /aria-label="Seek audio position"/);
  assert.match(html, /aria-label="Audio volume"/);
  assert.match(html, /aria-label="Mute audio"/);
  assert.match(html, /1×/);
  assert.match(html, /1\.25×/);
  assert.match(html, /1\.5×/);
  assert.match(html, /2×/);
});

test('MeetwiseBrand renders brand SVG mark, wordmark, and tagline cleanly', async () => {
  const MeetwiseBrandModule = await loadComponent('src/components/MeetwiseBrand.jsx');
  const MeetwiseBrand = MeetwiseBrandModule;

  const fullHtml = renderToStaticMarkup(
    React.createElement(MeetwiseBrand, { showWordmark: true, showTagline: true })
  );
  assert.match(fullHtml, /<svg/);
  assert.match(fullHtml, /Meetwise/);
  assert.match(fullHtml, /Meetings, made actionable\./);

  const iconOnlyHtml = renderToStaticMarkup(
    React.createElement(MeetwiseBrand, { showWordmark: false, showTagline: false })
  );
  assert.match(iconOnlyHtml, /<svg/);
  assert.doesNotMatch(iconOnlyHtml, />Meetwise</);
});

test('Navbar uses Meetwise branding in expanded and collapsed states without stale branding', async () => {
  const Navbar = await loadComponent('src/components/Navbar.jsx');

  const expandedHtml = renderToStaticMarkup(
    React.createElement(Navbar, {
      activeView: 'workspace',
      onNavigateView: () => {},
      pendingActionItemsCount: 4,
      isCollapsed: false,
      onToggleCollapse: () => {},
      onReset: () => {},
    })
  );
  assert.match(expandedHtml, /Meetwise/);
  assert.match(expandedHtml, /Meetings, made actionable\./);
  assert.doesNotMatch(expandedHtml, /Meeting Assistant/);

  const collapsedHtml = renderToStaticMarkup(
    React.createElement(Navbar, {
      activeView: 'analytics',
      onNavigateView: () => {},
      pendingActionItemsCount: 2,
      isCollapsed: true,
      onToggleCollapse: () => {},
      onReset: () => {},
    })
  );
  assert.match(collapsedHtml, /title="Meetwise — Meetings, made actionable\."/);
  assert.match(collapsedHtml, /title="Analytics"/);
  assert.match(collapsedHtml, /title="All Action Items \(2 pending\)"/);
});

test('MeetingHistory groups meetings into dynamic IST date sections and renders library controls', async () => {
  const MeetingHistory = await loadComponent('src/components/MeetingHistory.jsx');
  const referenceDate = new Date('2026-12-22T06:30:00Z'); // Tuesday Dec 22, 2026 12:00 IST

  const html = renderToStaticMarkup(
    React.createElement(MeetingHistory, {
      meetings: [
        { id: 1, filename: 'Today_Sync.mp3', status: 'summarized', created_at: '2026-12-22T05:00:00Z', has_summary: true },
        { id: 2, filename: 'Yesterday_Call.wav', status: 'transcribed', created_at: '2026-12-21T08:00:00Z', has_transcript: true },
        { id: 3, filename: 'Archive_Brief.m4a', status: 'summarized', created_at: '2025-01-10T09:00:00Z', has_summary: true },
        { id: 4, filename: 'No_Date.mp3', status: 'uploaded', created_at: null },
      ],
      recentlyOpenedIds: [2],
      referenceDate,
      activeMeetingId: 1,
      onSelectMeeting: () => {},
      onDeleteMeeting: () => {},
    })
  );
  assert.match(html, />Today</);
  assert.match(html, />Yesterday</);
  assert.match(html, />Older</);
  assert.match(html, />Undated</);
  assert.match(html, /Recently Opened/);
  assert.match(html, /aria-label="Search meeting history"/);
  assert.match(html, /aria-label="Filter by processing status"/);
  assert.match(html, /aria-label="Sort loaded meetings"/);
  assert.match(html, /View all/);
  assert.match(html, /aria-expanded="true"/);
  assert.match(html, /Today_Sync\.mp3/);
  assert.match(html, /Yesterday_Call\.wav/);
  assert.match(html, /Archive_Brief\.m4a/);
  assert.match(html, /No_Date\.mp3/);
});

test('dateGrouping classifies all 8 groups, month/year transitions, leap years, IST boundary, and invalid timestamps', async () => {
  const { classifyMeetingDateGroup, groupMeetingsByDate } = await loadModule('src/utils/dateGrouping.js');

  // Fixed clock: Thursday, December 24, 2026 12:00:00 IST (06:30 UTC)
  // Mon-Sun This Week: Dec 21 - Dec 27; Last Week: Dec 14 - Dec 20
  const ref = new Date('2026-12-24T06:30:00Z');
  assert.equal(classifyMeetingDateGroup('2026-12-24T01:00:00Z', ref), 'today');
  assert.equal(classifyMeetingDateGroup('2026-12-23T09:00:00Z', ref), 'yesterday');
  assert.equal(classifyMeetingDateGroup('2026-12-21T09:00:00Z', ref), 'this_week');
  assert.equal(classifyMeetingDateGroup('2026-12-20T09:00:00Z', ref), 'last_week');
  assert.equal(classifyMeetingDateGroup('2026-12-14T09:00:00Z', ref), 'last_week');
  assert.equal(classifyMeetingDateGroup('2026-12-05T09:00:00Z', ref), 'earlier_this_month');
  assert.equal(classifyMeetingDateGroup('2026-11-18T09:00:00Z', ref), 'last_month');
  assert.equal(classifyMeetingDateGroup('2026-06-15T09:00:00Z', ref), 'earlier_this_year');
  assert.equal(classifyMeetingDateGroup('2025-11-10T09:00:00Z', ref), 'older');
  assert.equal(classifyMeetingDateGroup(null, ref), 'undated');
  assert.equal(classifyMeetingDateGroup('not-a-timestamp', ref), 'undated');

  // Asia/Kolkata boundary: 2026-12-23T18:35:00Z is 2026-12-24 00:05 IST -> Today;
  // 2026-12-23T18:25:00Z is 2026-12-23 23:55 IST -> Yesterday
  assert.equal(classifyMeetingDateGroup('2026-12-23T18:35:00Z', ref), 'today');
  assert.equal(classifyMeetingDateGroup('2026-12-23T18:25:00Z', ref), 'yesterday');

  // Month + Year transition: Thursday Jan 15, 2026 IST -> Dec 20, 2025 is Last Month; Nov 2025 is Older
  const janRef = new Date('2026-01-15T06:30:00Z');
  assert.equal(classifyMeetingDateGroup('2025-12-20T09:00:00Z', janRef), 'last_month');
  assert.equal(classifyMeetingDateGroup('2025-11-20T09:00:00Z', janRef), 'older');

  // Cross-month Last Week: Monday March 2, 2026 -> Feb 23, 2026 is Last Week
  const marRef = new Date('2026-03-02T06:30:00Z');
  assert.equal(classifyMeetingDateGroup('2026-03-01T09:00:00Z', marRef), 'yesterday');
  assert.equal(classifyMeetingDateGroup('2026-02-23T09:00:00Z', marRef), 'last_week');
  assert.equal(classifyMeetingDateGroup('2026-02-20T09:00:00Z', marRef), 'last_month');

  // Leap year transition: Friday March 1, 2024 IST -> Feb 29, 2024 is Yesterday
  const leapRef = new Date('2024-03-01T06:30:00Z');
  assert.equal(classifyMeetingDateGroup('2024-02-29T09:00:00Z', leapRef), 'yesterday');

  // Empty groups are omitted from groupMeetingsByDate
  const groups = groupMeetingsByDate(
    [
      { id: 1, created_at: '2026-12-24T04:00:00Z' },
      { id: 2, created_at: '2025-05-01T04:00:00Z' },
    ],
    { referenceDate: ref }
  );
  assert.deepEqual(groups.map((g) => g.label), ['Today', 'Older']);
});

test('theme utilities handle Light, Dark, System resolution, persistence, errors, and document classes', async () => {
  const {
    THEME_STORAGE_KEY,
    getStoredThemePreference,
    saveThemePreference,
    resolveEffectiveTheme,
    applyThemeToDocument,
    subscribeSystemThemeChange,
  } = await loadModule('src/utils/theme.js');

  const store = new Map();
  const mockStorage = {
    getItem: (k) => (store.has(k) ? store.get(k) : null),
    setItem: (k, v) => store.set(k, v),
  };

  assert.equal(getStoredThemePreference(mockStorage), 'system');
  assert.equal(saveThemePreference('light', mockStorage), true);
  assert.equal(store.get(THEME_STORAGE_KEY), 'light');
  assert.equal(getStoredThemePreference(mockStorage), 'light');
  assert.equal(saveThemePreference('dark', mockStorage), true);
  assert.equal(getStoredThemePreference(mockStorage), 'dark');

  // Storage error fallback never crashes
  const failingStorage = {
    getItem: () => { throw new Error('blocked'); },
    setItem: () => { throw new Error('quota'); },
  };
  assert.equal(getStoredThemePreference(failingStorage), 'system');
  assert.equal(saveThemePreference('dark', failingStorage), false);

  // Resolution across modes
  assert.equal(resolveEffectiveTheme('light', true), 'light');
  assert.equal(resolveEffectiveTheme('dark', false), 'dark');
  assert.equal(resolveEffectiveTheme('system', true), 'dark');
  assert.equal(resolveEffectiveTheme('system', false), 'light');

  // Document class & dataset updates
  const classes = new Set();
  const mockDoc = {
    documentElement: {
      dataset: {},
      style: {},
      classList: {
        toggle: (cls, force) => (force ? classes.add(cls) : classes.delete(cls)),
      },
    },
  };
  applyThemeToDocument('light', mockDoc);
  assert.equal(classes.has('light'), true);
  assert.equal(classes.has('dark'), false);
  assert.equal(mockDoc.documentElement.dataset.theme, 'light');

  applyThemeToDocument('dark', mockDoc);
  assert.equal(classes.has('dark'), true);
  assert.equal(classes.has('light'), false);
  assert.equal(mockDoc.documentElement.dataset.theme, 'dark');

  // System preference change subscription
  let listener = null;
  let notified = null;
  const mockWin = {
    matchMedia: () => ({
      matches: false,
      addEventListener: (_ev, fn) => { listener = fn; },
      removeEventListener: () => { listener = null; },
    }),
  };
  const unsubscribe = subscribeSystemThemeChange((val) => { notified = val; }, mockWin);
  listener({ matches: true });
  assert.equal(notified, true);
  unsubscribe();
  assert.equal(listener, null);
});

test('ThemeSelector renders accessible Light, Dark, and System radio buttons', async () => {
  const ThemeSelector = await loadComponent('src/components/ThemeSelector.jsx');
  const html = renderToStaticMarkup(
    React.createElement(ThemeSelector, {
      themeMode: 'light',
      effectiveTheme: 'light',
      onChangeTheme: () => {},
    })
  );
  assert.match(html, /role="radiogroup"/);
  assert.match(html, /aria-label="Light theme"/);
  assert.match(html, /aria-label="Dark theme"/);
  assert.match(html, /aria-label="System theme"/);
  assert.match(html, /aria-checked="true"/);
});

test('SummaryCard isolates perspectives when Technical is generated before Executive and preserves legacy fallback', async () => {
  const SummaryCard = await loadComponent('src/components/SummaryCard.jsx');
  const techMarkdown = '## Technical Summary\n- Adopted HTTPX storage client.\n\n## Technical Architecture & Engineering Notes\n- Verified pooler latency.';
  const execMarkdown = '## Executive Summary\n- Approved Q4 launch timeline.\n\n## Key Decisions\n- Go live Friday.';

  // 1. Technical generated first; user switches to ungenerated Executive tab
  const execEmptyHtml = renderToStaticMarkup(
    React.createElement(SummaryCard, {
      summary: techMarkdown,
      persistedSummaryType: 'technical',
      summaryType: 'executive',
      summaries: { technical: { content_markdown: techMarkdown } },
      onSelectSummaryType: () => {},
      onGenerateSummary: () => {},
      filename: 'arch_review.m4a',
    })
  );
  assert.doesNotMatch(execEmptyHtml, /Adopted HTTPX storage client/);
  assert.match(execEmptyHtml, /No Executive summary generated for this meeting yet/);
  assert.match(execEmptyHtml, /Generate Executive Summary/);

  // 2. Technical tab shows Technical content
  const techHtml = renderToStaticMarkup(
    React.createElement(SummaryCard, {
      summary: techMarkdown,
      persistedSummaryType: 'technical',
      summaryType: 'technical',
      summaries: { technical: { content_markdown: techMarkdown } },
      onSelectSummaryType: () => {},
      onGenerateSummary: () => {},
      filename: 'arch_review.m4a',
    })
  );
  assert.match(techHtml, /Adopted HTTPX storage client/);

  // 3. Executive generated alongside Technical; Business still ungenerated
  const bothSummaries = {
    technical: { content_markdown: techMarkdown },
    executive: { content_markdown: execMarkdown },
  };
  const execPopulatedHtml = renderToStaticMarkup(
    React.createElement(SummaryCard, {
      summary: execMarkdown,
      persistedSummaryType: 'executive',
      summaryType: 'executive',
      summaries: bothSummaries,
      onSelectSummaryType: () => {},
      onGenerateSummary: () => {},
      filename: 'arch_review.m4a',
    })
  );
  assert.match(execPopulatedHtml, /Approved Q4 launch timeline/);
  assert.doesNotMatch(execPopulatedHtml, /Adopted HTTPX storage client/);

  const businessEmptyHtml = renderToStaticMarkup(
    React.createElement(SummaryCard, {
      summary: execMarkdown,
      persistedSummaryType: 'executive',
      summaryType: 'business',
      summaries: bothSummaries,
      onSelectSummaryType: () => {},
      onGenerateSummary: () => {},
      filename: 'arch_review.m4a',
    })
  );
  assert.match(businessEmptyHtml, /Generate Business Summary/);

  // 4. Legacy pre-1B meeting compatibility (empty summaries map + executive fallback)
  const legacyHtml = renderToStaticMarkup(
    React.createElement(SummaryCard, {
      summary: '## Executive Summary\n- Legacy executive note.',
      summaryType: 'executive',
      summaries: {},
      onSelectSummaryType: () => {},
      filename: 'legacy.mp3',
    })
  );
  assert.match(legacyHtml, /Legacy executive note/);
});

test('buildMeetingsListUrl serializes global search, status, date range, and pagination cleanly', async () => {
  const { buildMeetingsListUrl, DEFAULT_HISTORY_FILTERS, hasActiveHistoryFilters } = await loadModule(
    'src/utils/meetingFilters.js'
  );

  assert.equal(hasActiveHistoryFilters(DEFAULT_HISTORY_FILTERS), false);
  assert.equal(
    buildMeetingsListUrl('http://localhost:5000/api/meetings', { page: 1, ...DEFAULT_HISTORY_FILTERS }),
    'http://localhost:5000/api/meetings'
  );

  assert.equal(
    buildMeetingsListUrl('http://localhost:5000/api/meetings', {
      page: 2,
      q: '  sprint sync ',
      status: 'completed',
      date_range: 'last_7_days',
    }),
    'http://localhost:5000/api/meetings?page=2&q=sprint+sync&status=completed&date_range=last_7_days'
  );

  assert.equal(
    buildMeetingsListUrl('http://localhost:5000/api/meetings', {
      page: 1,
      q: 'standup',
      status: 'failed',
      date_range: 'custom',
      date_from: '2026-12-01',
      date_to: '2026-12-22',
    }),
    'http://localhost:5000/api/meetings?q=standup&status=failed&date_from=2026-12-01&date_to=2026-12-22'
  );
});

test('MeetingHistory supports server-side search, status/date filters, custom dates, empty matches, and Recently Opened', async () => {
  const MeetingHistory = await loadComponent('src/components/MeetingHistory.jsx');
  const referenceDate = new Date('2026-12-22T06:30:00Z');

  const filteredHtml = renderToStaticMarkup(
    React.createElement(MeetingHistory, {
      meetings: [
        { id: 8, filename: 'Page2_Match.wav', status: 'completed', created_at: '2026-12-20T05:00:00Z', has_summary: true },
      ],
      pagination: { page: 1, per_page: 20, total: 1, pages: 1, has_next: false, has_prev: false },
      totalUnfiltered: 12,
      filters: { q: 'Page2', status: 'completed', date_range: 'custom', date_from: '2026-12-15', date_to: '2026-12-22' },
      onChangeFilters: () => {},
      onResetFilters: () => {},
      onSelectMeeting: () => {},
      referenceDate,
    })
  );

  assert.match(filteredHtml, /placeholder="Search all meetings\.\.\."/);
  assert.match(filteredHtml, /aria-label="Filter by date range"/);
  assert.match(filteredHtml, /aria-label="Filter meetings from date"/);
  assert.match(filteredHtml, /aria-label="Filter meetings to date"/);
  assert.match(filteredHtml, /Showing 1 of 12 matching meetings/);
  assert.match(filteredHtml, /Page2_Match\.wav/);

  const emptyMatchHtml = renderToStaticMarkup(
    React.createElement(MeetingHistory, {
      meetings: [],
      pagination: { page: 1, per_page: 20, total: 0, pages: 0, has_next: false, has_prev: false },
      totalUnfiltered: 12,
      filters: { q: 'missing', status: 'all', date_range: 'all', date_from: '', date_to: '' },
      onChangeFilters: () => {},
      onResetFilters: () => {},
      onSelectMeeting: () => {},
      referenceDate,
    })
  );
  assert.match(emptyMatchHtml, /No matching meetings/);
  assert.match(emptyMatchHtml, /Clear filters/);

  const unfilteredHtml = renderToStaticMarkup(
    React.createElement(MeetingHistory, {
      meetings: [
        { id: 1, filename: 'Today_Brief.wav', status: 'completed', created_at: '2026-12-22T05:00:00Z', has_summary: true },
      ],
      recentlyOpenedIds: [1],
      pagination: { page: 1, per_page: 20, total: 1, pages: 1, has_next: false, has_prev: false },
      totalUnfiltered: 1,
      filters: { q: '', status: 'all', date_range: 'all', date_from: '', date_to: '' },
      onChangeFilters: () => {},
      onResetFilters: () => {},
      onSelectMeeting: () => {},
      referenceDate,
    })
  );
  assert.match(unfilteredHtml, /Recently Opened/);
});

test('TranscriptViewer uses a centered reading container aligned with AudioPlayer without left-heavy overflow', async () => {
  const TranscriptViewer = await loadComponent('src/components/TranscriptViewer.jsx');
  const html = renderToStaticMarkup(
    React.createElement(TranscriptViewer, {
      transcript: 'Speaker A: Full balanced paragraph across the workspace.\n\nSpeaker B: Wrapped cleanly without right void.',
      segments: [{ id: 1, start: 0, end: 4, text: 'Speaker A: Full balanced paragraph across the workspace.' }],
      audioUrl: 'http://localhost:5000/api/meetings/1/audio',
      filename: 'Balanced_Transcript_Test.wav',
      onSummarize: () => {},
    })
  );

  assert.match(html, /max-w-4xl mx-auto/);
  assert.match(html, /text-left whitespace-pre-wrap break-words/);
  assert.doesNotMatch(html, /max-w-3xl/);
  assert.match(html, /Recording Playback/);
  assert.match(html, /Balanced_Transcript_Test\.wav/);
});

test('meetingFilters helpers support organization filters, display titles, and bulk/rename URLs', async () => {
  const {
    DEFAULT_HISTORY_FILTERS,
    getMeetingDisplayTitle,
    getLibraryViewKey,
    buildMeetingsListUrl,
    buildBulkMeetingsUrl,
    buildMeetingRenameUrl,
    hasActiveHistoryFilters,
  } = await loadModule('src/utils/meetingFilters.js');

  assert.equal(getMeetingDisplayTitle({ filename: 'raw.wav', title: null }), 'raw.wav');
  assert.equal(getMeetingDisplayTitle({ filename: 'raw.wav', title: '  Board Review  ' }), 'Board Review');
  assert.equal(getLibraryViewKey(DEFAULT_HISTORY_FILTERS), 'active');
  assert.equal(getLibraryViewKey({ ...DEFAULT_HISTORY_FILTERS, favorite: 'true' }), 'favorites');
  assert.equal(getLibraryViewKey({ ...DEFAULT_HISTORY_FILTERS, pinned: 'true' }), 'pinned');
  assert.equal(getLibraryViewKey({ ...DEFAULT_HISTORY_FILTERS, archived: 'archived' }), 'archived');

  assert.equal(hasActiveHistoryFilters({ ...DEFAULT_HISTORY_FILTERS, archived: 'archived' }), true);
  assert.equal(
    buildMeetingsListUrl('http://localhost:5000/api/meetings', {
      ...DEFAULT_HISTORY_FILTERS,
      archived: 'archived',
      favorite: 'true',
      q: 'Roadmap',
    }),
    'http://localhost:5000/api/meetings?q=Roadmap&archived=archived&favorite=true'
  );
  assert.equal(buildBulkMeetingsUrl('http://localhost:5000/api/meetings'), 'http://localhost:5000/api/meetings/bulk');
  assert.equal(buildMeetingRenameUrl('http://localhost:5000/api/meetings', 12), 'http://localhost:5000/api/meetings/12/rename');
});

test('MeetingHistory renders pinned section above date groups, custom titles, fav/pin indicators, bulk checkboxes, and empty organization states', async () => {
  const MeetingHistory = await loadComponent('src/components/MeetingHistory.jsx');
  const referenceDate = new Date('2026-12-22T06:30:00Z');

  const html = renderToStaticMarkup(
    React.createElement(MeetingHistory, {
      meetings: [
        {
          id: 1,
          filename: 'old_pinned.wav',
          title: 'Q1 Executive Kickoff',
          is_pinned: true,
          is_favorite: true,
          is_archived: false,
          status: 'completed',
          has_summary: true,
          created_at: '2025-01-10T09:00:00Z',
        },
        {
          id: 2,
          filename: 'today_unpinned.wav',
          title: null,
          is_pinned: false,
          is_favorite: false,
          is_archived: false,
          status: 'completed',
          has_summary: true,
          created_at: '2026-12-22T05:00:00Z',
        },
      ],
      filters: { q: '', status: 'all', date_range: 'all', date_from: '', date_to: '', archived: 'active', favorite: 'all', pinned: 'all' },
      libraryCounts: { active: 2, archived: 1, favorites: 1, pinned: 1 },
      onChangeFilters: () => {},
      onResetFilters: () => {},
      onUpdateMeetingOrg: () => {},
      onRenameMeeting: () => {},
      onBulkAction: () => {},
      onSelectMeeting: () => {},
      referenceDate,
    })
  );

  // Pinned section rendered before Today group & custom title shown with indicators
  assert.match(html, /aria-label="Pinned meetings"/);
  assert.match(html, /Q1 Executive Kickoff/);
  assert.match(html, /today_unpinned\.wav/);
  assert.ok(html.indexOf('aria-label="Pinned meetings"') < html.indexOf('aria-label="Today meetings"'));
  assert.match(html, /aria-label="Select Q1 Executive Kickoff"/);
  assert.match(html, /aria-label="Remove Q1 Executive Kickoff from favourites"/);
  assert.match(html, /aria-label="More actions for Q1 Executive Kickoff"/);
  assert.match(html, /aria-label="Favourite meetings"/);
  assert.match(html, /aria-label="Archived meetings"/);
  assert.match(html, /aria-label="Toggle multi-select"/);

  // Empty Archived and Favourite states
  const emptyArchivedHtml = renderToStaticMarkup(
    React.createElement(MeetingHistory, {
      meetings: [],
      filters: { q: '', status: 'all', date_range: 'all', date_from: '', date_to: '', archived: 'archived', favorite: 'all', pinned: 'all' },
      onChangeFilters: () => {},
      onSelectMeeting: () => {},
      referenceDate,
    })
  );
  assert.match(emptyArchivedHtml, /No archived meetings/);
  assert.match(emptyArchivedHtml, /Back to Active/);

  const emptyFavHtml = renderToStaticMarkup(
    React.createElement(MeetingHistory, {
      meetings: [],
      filters: { q: '', status: 'all', date_range: 'all', date_from: '', date_to: '', archived: 'active', favorite: 'true', pinned: 'all' },
      onChangeFilters: () => {},
      onSelectMeeting: () => {},
      referenceDate,
    })
  );
  assert.match(emptyFavHtml, /No favourite meetings/);
});

test('MeetingHistory excludes pinned meetings from Recently Opened while preserving ordering and non-pinned recents', async () => {
  const MeetingHistory = await loadComponent('src/components/MeetingHistory.jsx');
  const referenceDate = new Date('2026-12-22T06:30:00Z');

  // Case 1: Mixed pinned & unpinned recently opened meetings
  const mixedHtml = renderToStaticMarkup(
    React.createElement(MeetingHistory, {
      meetings: [
        { id: 10, filename: 'Pinned_Top_Sync.wav', is_pinned: true, status: 'completed', has_summary: true, created_at: '2026-12-22T04:00:00Z' },
        { id: 11, filename: 'Unpinned_Recent_A.wav', is_pinned: false, status: 'completed', has_summary: true, created_at: '2026-12-22T03:00:00Z' },
        { id: 12, filename: 'Unpinned_Recent_B.wav', is_pinned: false, status: 'completed', has_summary: true, created_at: '2026-12-21T03:00:00Z' },
      ],
      recentlyOpenedIds: [10, 12, 11],
      referenceDate,
      onSelectMeeting: () => {},
    })
  );

  const pinnedRowTitles = mixedHtml.match(/<p[^>]*>Pinned_Top_Sync\.wav<\/p>/g) || [];
  assert.equal(pinnedRowTitles.length, 1);

  // Recently Opened section renders unpinned recent items in exact [12, 11] order
  const recentSectionMatch = mixedHtml.match(/<section aria-label="Recently opened meetings"[\s\S]*?<\/section>/);
  assert.ok(recentSectionMatch);
  assert.doesNotMatch(recentSectionMatch[0], /Pinned_Top_Sync\.wav/);
  assert.ok(
    recentSectionMatch[0].indexOf('Unpinned_Recent_B.wav') < recentSectionMatch[0].indexOf('Unpinned_Recent_A.wav')
  );

  // Case 2: Only a pinned meeting is in recentlyOpenedIds -> Recently Opened strip omitted completely
  const onlyPinnedRecentHtml = renderToStaticMarkup(
    React.createElement(MeetingHistory, {
      meetings: [
        { id: 10, filename: 'Pinned_Only_Recent.wav', is_pinned: true, status: 'completed', has_summary: true, created_at: '2026-12-22T04:00:00Z' },
      ],
      recentlyOpenedIds: [10],
      referenceDate,
      onSelectMeeting: () => {},
    })
  );
  assert.match(onlyPinnedRecentHtml, /aria-label="Pinned meetings"/);
  assert.doesNotMatch(onlyPinnedRecentHtml, /aria-label="Recently opened meetings"/);
});

test('meetingIntelligence helpers handle URLs, history trimming, segment lookup, duplicate detection, and stale response guards', async () => {
  const {
    buildMeetingAskUrl,
    buildMeetingIntelligenceUrl,
    trimQaHistoryForApi,
    findTargetSegmentIndex,
    formatVerifiedTimestamp,
    buildActionItemFromInsight,
    isInsightAlreadyAdded,
    isCurrentMeetingResponse,
  } = await loadModule('src/utils/meetingIntelligence.js');

  assert.equal(buildMeetingAskUrl('http://localhost:5000/api/meetings', 7), 'http://localhost:5000/api/meetings/7/ask');
  assert.equal(
    buildMeetingIntelligenceUrl('http://localhost:5000/api/meetings', 7),
    'http://localhost:5000/api/meetings/7/intelligence'
  );

  // History trimming keeps latest <= 4 valid turns and enforces 4000-char total cap
  const trimmed = trimQaHistoryForApi([
    { question: '   ', answer: 'ignored blank' },
    { question: 'q1', answer: 'a'.repeat(1200) },
    { question: 'q2', answer: 'b'.repeat(1200) },
    { question: 'q3', answer: 'c'.repeat(1200) },
    { question: 'q4', answer: 'd'.repeat(1200) },
    { question: 'q5', answer: 'e'.repeat(1200) },
  ]);
  assert.equal(trimmed.length, 3);
  assert.deepEqual(
    trimmed.map((t) => t.question),
    ['q3', 'q4', 'q5']
  );

  // Segment navigation works by seconds or quote without inventing missing timestamps
  const segments = [
    { id: 1, start: 0, end: 8, text: 'Welcome everyone to sprint planning.' },
    { id: 2, start: 10, end: 18, text: 'We decided to freeze Q3 pricing on Friday.' },
    { id: 3, start: 20, end: 30, text: 'SOC2 legal review is currently blocked.' },
  ];
  assert.equal(findTargetSegmentIndex(segments, 12.5, null), 1);
  assert.equal(findTargetSegmentIndex(segments, null, 'SOC2 legal review'), 2);
  assert.equal(findTargetSegmentIndex([], 10, 'anything'), -1);
  assert.equal(formatVerifiedTimestamp(null, 65), '01:05');
  assert.equal(formatVerifiedTimestamp(null, null), null);

  // Actionable insight formatting & duplicate detection
  const insight = {
    title: 'Schedule Legal Sync',
    recommendation: 'Book a 15-minute legal review once SOC2 report arrives.',
  };
  assert.equal(
    buildActionItemFromInsight(insight),
    'Schedule Legal Sync: Book a 15-minute legal review once SOC2 report arrives.'
  );
  assert.equal(
    isInsightAlreadyAdded(insight, [{ description: 'Book a 15-minute legal review once SOC2 report arrives.' }]),
    true
  );
  assert.equal(
    isInsightAlreadyAdded(insight, [{ description: 'Prepare Q4 hiring plan' }]),
    false
  );

  // Meeting-switch / abort / stale-request guards
  assert.equal(
    isCurrentMeetingResponse({
      isMounted: true,
      aborted: false,
      requestId: 3,
      latestRequestId: 3,
      targetMeetingId: 10,
      activeMeetingId: 10,
    }),
    true
  );
  assert.equal(
    isCurrentMeetingResponse({
      isMounted: true,
      aborted: true,
      requestId: 3,
      latestRequestId: 3,
      targetMeetingId: 10,
      activeMeetingId: 10,
    }),
    false
  );
  assert.equal(
    isCurrentMeetingResponse({
      isMounted: true,
      aborted: false,
      requestId: 3,
      latestRequestId: 4,
      targetMeetingId: 10,
      activeMeetingId: 10,
    }),
    false
  );
  assert.equal(
    isCurrentMeetingResponse({
      isMounted: true,
      aborted: false,
      requestId: 3,
      latestRequestId: 3,
      targetMeetingId: 10,
      activeMeetingId: 11,
    }),
    false
  );
});

test('MeetingIntelligencePanel renders Q&A grounding, unsupported state, citations, error retry, and empty/loading/cached intelligence', async () => {
  const MeetingIntelligencePanel = await loadComponent('src/components/MeetingIntelligencePanel.jsx');

  // 1. Populated Q&A + cached intelligence + one added insight & one available insight
  const populatedHtml = renderToStaticMarkup(
    React.createElement(MeetingIntelligencePanel, {
      meetingId: 42,
      qaTurns: [
        {
          id: 't1',
          question: 'When is pricing frozen?',
          answer: 'Q3 pricing is frozen on Friday.',
          found_in_meeting: true,
          confidence: 'high',
          citations: [{ timestamp: '00:12', seconds: 12, quote: 'freeze Q3 pricing on Friday' }],
          follow_up_suggestions: ['Who owns vendor RFP?'],
        },
        {
          id: 't2',
          question: 'What is the office Wi-Fi password?',
          answer: 'That was not discussed in this meeting.',
          found_in_meeting: false,
          confidence: 'none',
          citations: [],
        },
      ],
      askError: 'Rate limit reached. Retry shortly.',
      lastFailedQuestion: 'Who approves budget?',
      intelligenceCached: true,
      intelligence: {
        updated_at: '2026-12-22T12:00:00Z',
        decisions: [
          {
            decision: 'Freeze Q3 pricing tiers on Friday',
            owner: 'Finance',
            context: 'Ahead of enterprise renewals',
            timestamp: '00:12',
            seconds: 12,
            source_type: 'transcript',
          },
        ],
        blockers: [
          {
            blocker: 'Legal sign-off blocked on SOC2 report',
            severity: 'high',
            owner: 'Legal',
            impact: 'Delays vendor onboarding',
            timestamp: '00:25',
            seconds: 25,
            source_type: 'transcript',
          },
        ],
        unresolved_questions: [
          {
            question: 'Does SOC2 cover EU sub-processors?',
            raised_by: 'Priya',
            context: 'Awaiting compliance check',
            timestamp: null,
            seconds: null,
            source_type: 'transcript',
          },
        ],
        actionable_insights: [
          {
            title: 'Pre-brief Legal',
            recommendation: 'Share SOC2 summary ahead of Friday review.',
            category: 'risk_mitigation',
            rationale: 'Shortens turnaround.',
            source_type: 'ai_recommendation',
          },
          {
            title: 'Send Recap',
            recommendation: 'Email pricing freeze update to sales team.',
            category: 'communication',
            rationale: 'Keeps quotes accurate.',
            source_type: 'ai_recommendation',
          },
        ],
      },
      actionItems: [
        { id: 1, description: 'Pre-brief Legal: Share SOC2 summary ahead of Friday review.' },
      ],
      onAskQuestion: () => {},
      onRefreshIntelligence: () => {},
      onSelectCitation: () => {},
      onAddActionItem: () => {},
    })
  );

  assert.match(populatedHtml, /Ask Your Meeting/);
  assert.match(populatedHtml, /Found in meeting/);
  assert.match(populatedHtml, /Confidence: high/);
  assert.match(populatedHtml, /Jump to transcript at 00:12/);
  assert.match(populatedHtml, /freeze Q3 pricing on Friday/);
  assert.match(populatedHtml, /Not covered in this meeting/);
  assert.match(populatedHtml, /Confidence: none/);
  assert.match(populatedHtml, /Rate limit reached\. Retry shortly\./);
  assert.match(populatedHtml, />Retry</);

  assert.match(populatedHtml, /Meeting Intelligence/);
  assert.match(populatedHtml, />Cached</);
  assert.match(populatedHtml, /Key Decisions \(1\)/);
  assert.match(populatedHtml, /Blockers &amp; Risks \(1\)/);
  assert.match(populatedHtml, /high severity/);
  assert.match(populatedHtml, /Unresolved Questions \(1\)/);
  assert.match(populatedHtml, /Actionable Insights \(2\)/);
  assert.match(populatedHtml, /AI Recommendation/);
  assert.match(populatedHtml, /Transcript-grounded/);
  assert.match(populatedHtml, /aria-label="Pre-brief Legal already added as action item"/);
  assert.match(populatedHtml, /aria-label="Add Send Recap as Action Item"/);

  // 2. Refresh failure preserves existing intelligence and offers Retry Refresh
  const refreshFailHtml = renderToStaticMarkup(
    React.createElement(MeetingIntelligencePanel, {
      meetingId: 42,
      intelligence: {
        decisions: [{ decision: 'Keep existing decision preserved', owner: 'Team' }],
        blockers: [],
        unresolved_questions: [],
        actionable_insights: [],
      },
      intelligenceError: 'Upstream service temporarily unavailable.',
      onRefreshIntelligence: () => {},
    })
  );
  assert.match(refreshFailHtml, /Refresh failed \(Upstream service temporarily unavailable\.\)\. Showing previously saved intelligence\./);
  assert.match(refreshFailHtml, /Keep existing decision preserved/);
  assert.match(refreshFailHtml, /Retry Refresh/);

  // 3. Initial loading & empty states
  const loadingHtml = renderToStaticMarkup(
    React.createElement(MeetingIntelligencePanel, {
      meetingId: 42,
      isIntelligenceLoading: true,
      intelligence: null,
    })
  );
  assert.match(loadingHtml, /Analyzing meeting intelligence\.\.\./);

  const emptyHtml = renderToStaticMarkup(
    React.createElement(MeetingIntelligencePanel, {
      meetingId: 42,
      intelligence: {
        decisions: [],
        blockers: [],
        unresolved_questions: [],
        actionable_insights: [],
      },
    })
  );
  assert.match(emptyHtml, /No questions asked yet in this session/);
  assert.match(emptyHtml, /No net-new decisions beyond your existing summaries were found/);
  assert.match(emptyHtml, /No explicit blockers or risks were identified/);
  assert.match(emptyHtml, /No unanswered open questions were detected/);
  assert.match(emptyHtml, /No additional recommendations beyond your existing action items/);
});

test('TranscriptViewer opens Timestamps tab and highlights cited segment with or without audio', async () => {
  const TranscriptViewer = await loadComponent('src/components/TranscriptViewer.jsx');

  const segments = [
    { id: 1, start: 0, end: 8, text: 'Opening agenda.' },
    { id: 2, start: 65, end: 74, text: 'Approved Q3 pricing freeze.' },
  ];

  // With audio available
  const withAudioHtml = renderToStaticMarkup(
    React.createElement(TranscriptViewer, {
      transcript: 'Opening agenda. Approved Q3 pricing freeze.',
      segments,
      audioUrl: 'http://localhost:5000/api/meetings/1/audio',
      seekRequest: { seconds: 66, timestamp: '01:06', quote: 'Approved Q3 pricing freeze', nonce: 1 },
      filename: 'sync.wav',
    })
  );
  assert.match(withAudioHtml, /aria-selected="true"[^>]*>Timestamps</);
  assert.match(withAudioHtml, /data-highlighted-segment="true"/);

  // Without audio (missing audio still navigates to highlighted segment cleanly)
  const noAudioHtml = renderToStaticMarkup(
    React.createElement(TranscriptViewer, {
      transcript: 'Opening agenda. Approved Q3 pricing freeze.',
      segments,
      audioUrl: null,
      audioMissing: true,
      seekRequest: { seconds: 65, timestamp: '01:05', quote: 'Approved Q3 pricing freeze', nonce: 2 },
      filename: 'sync.wav',
    })
  );
  assert.match(noAudioHtml, /aria-selected="true"[^>]*>Timestamps</);
  assert.match(noAudioHtml, /data-highlighted-segment="true"/);
  assert.match(noAudioHtml, /Audio recording is missing or unavailable/);
});

test('MeetingIntelligencePanel renders stale cache indicator after invalidation while preserving displayed intelligence', async () => {
  const MeetingIntelligencePanel = await loadComponent('src/components/MeetingIntelligencePanel.jsx');
  const staleHtml = renderToStaticMarkup(
    React.createElement(MeetingIntelligencePanel, {
      meetingId: 42,
      intelligenceCached: 'stale',
      intelligence: {
        decisions: [{ decision: 'Preserved decision after task creation', owner: 'Team' }],
        blockers: [],
        unresolved_questions: [],
        actionable_insights: [],
      },
    })
  );
  assert.match(staleHtml, /Refresh recommended/);
  assert.doesNotMatch(staleHtml, />Cached</);
  assert.doesNotMatch(staleHtml, />Fresh</);
  assert.match(staleHtml, /Preserved decision after task creation/);
});

test('Phase 8B fixes avoid stale questionInput closure restoration and mark intelligence cache stale cleanly', async () => {
  const fs = nodeRequire('node:fs');
  const panelSource = fs.readFileSync(
    path.join(frontendRoot, 'src/components/MeetingIntelligencePanel.jsx'),
    'utf8'
  );
  const appSource = fs.readFileSync(
    path.join(frontendRoot, 'src/App.jsx'),
    'utf8'
  );

  // Fix 1: functional state updater prevents stale questionInput closure and avoids overwriting newer input
  assert.match(panelSource, /setQuestionInput\(\(currentValue\) => \(currentValue\.trim\(\) \? currentValue : q\)\)/);
  assert.match(panelSource, /activeMeetingIdRef\.current === submittedMeetingId/);

  // Fix 2: handleCreateActionItem marks meeting cache 'stale' after created check without coercing Boolean(...)
  assert.match(appSource, /\[meetingId\]: 'stale'/);
  assert.match(appSource, /intelligenceCached=\{intelligenceCachedByMeeting\[activeMeeting\.id\] \?\? false\}/);
});
