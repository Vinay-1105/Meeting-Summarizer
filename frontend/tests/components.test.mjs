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
