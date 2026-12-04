import test from 'node:test';
import assert from 'node:assert/strict';

import {
  apiRequest,
  apiDownload,
  extractFilenameFromDisposition,
  parseResponseBody,
  extractApiErrorMessage,
  resolveAudioPlaybackUrl,
  ApiError,
  DEFAULT_TIMEOUT_MS,
  DOWNLOAD_TIMEOUT_MS,
  LONG_REQUEST_TIMEOUT_MS,
} from '../src/utils/api.js';
import { formatIST, sanitizeMarkdownText } from '../src/utils/formatters.js';

test('parseResponseBody safely parses JSON, HTML error pages, and empty bodies', async () => {
  const jsonRes = new Response(JSON.stringify({ ok: true }), { status: 200 });
  assert.deepEqual(await parseResponseBody(jsonRes), {
    data: { ok: true },
    rawText: '{"ok":true}',
  });

  const htmlRes = new Response('<html><body>413 Request Entity Too Large</body></html>', { status: 413 });
  const parsedHtml = await parseResponseBody(htmlRes);
  assert.equal(parsedHtml.data, null);
  assert.match(parsedHtml.rawText, /413/);

  const emptyRes = new Response('', { status: 500 });
  assert.deepEqual(await parseResponseBody(emptyRes), {
    data: null,
    rawText: '',
  });
});

test('extractApiErrorMessage prioritizes backend JSON error and maps HTML/status fallbacks', () => {
  assert.equal(
    extractApiErrorMessage(400, { error: 'Invalid audio format' }),
    'Invalid audio format'
  );
  assert.match(extractApiErrorMessage(413, null), /25MB/);
  assert.match(extractApiErrorMessage(502, null), /Server error \(HTTP 502\)/);
  assert.match(extractApiErrorMessage(404, null), /not found/i);
});

test('apiRequest handles non-JSON error responses, network errors, and timeouts cleanly', async () => {
  const originalFetch = globalThis.fetch;

  try {
    // 1. HTML 502 response should throw ApiError without JSON SyntaxError
    globalThis.fetch = async () =>
      new Response('<html><body>Bad Gateway</body></html>', { status: 502 });

    await assert.rejects(
      () => apiRequest('http://localhost:5000/api/meetings'),
      (err) => err instanceof ApiError && err.status === 502 && /HTTP 502/.test(err.message)
    );

    // 2. Backend JSON 400 error should surface backend error message
    globalThis.fetch = async () =>
      new Response(JSON.stringify({ error: 'Meeting not found.' }), { status: 404 });

    await assert.rejects(
      () => apiRequest('http://localhost:5000/api/meetings/999', { method: 'DELETE' }),
      (err) => err instanceof ApiError && err.status === 404 && err.message === 'Meeting not found.'
    );

    // 3. Network failure
    globalThis.fetch = async () => {
      throw new TypeError('Failed to fetch');
    };

    await assert.rejects(
      () => apiRequest('http://localhost:5000/api/meetings'),
      (err) => err instanceof ApiError && err.isNetworkError === true
    );

    // 4. Request timeout triggers AbortError -> ApiError(isTimeout: true)
    globalThis.fetch = async (_url, init) =>
      new Promise((_resolve, reject) => {
        init.signal.addEventListener('abort', () => {
          const abortErr = new Error('Aborted');
          abortErr.name = 'AbortError';
          reject(abortErr);
        });
      });

    await assert.rejects(
      () => apiRequest('http://localhost:5000/api/transcribe', { timeoutMs: 20 }),
      (err) => err instanceof ApiError && err.isTimeout === true && /timed out/i.test(err.message)
    );

    // 5. Successful response returns parsed JSON
    globalThis.fetch = async () =>
      new Response(JSON.stringify({ message: 'ok', id: 42 }), { status: 200 });

    const ok = await apiRequest('http://localhost:5000/api/health');
    assert.deepEqual(ok, { message: 'ok', id: 42 });
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('formatIST normalizes naive UTC timestamps to IST', () => {
  const formatted = formatIST('2026-08-22 05:18:23');
  assert.match(formatted, /IST$/);
  assert.match(formatted, /10:48/i);
  assert.equal(formatIST(''), '');
});

test('sanitizeMarkdownText strips stray markers and balances asterisks', () => {
  assert.equal(sanitizeMarkdownText('**Ship fix** --'), '**Ship fix**');
  assert.equal(sanitizeMarkdownText('**Unclosed task'), 'Unclosed task');
});

test('extractFilenameFromDisposition extracts quoted filenames safely', () => {
  assert.equal(
    extractFilenameFromDisposition('attachment; filename="sync_executive_summary.pdf"', 'fallback.pdf'),
    'sync_executive_summary.pdf'
  );
  assert.equal(extractFilenameFromDisposition(null, 'fallback.csv'), 'fallback.csv');
});

test('apiDownload handles binary downloads and surfaces JSON error messages cleanly', async () => {
  const originalFetch = globalThis.fetch;
  try {
    globalThis.fetch = async () =>
      new Response(new Uint8Array([37, 80, 68, 70]), {
        status: 200,
        headers: {
          'Content-Type': 'application/pdf',
          'Content-Disposition': 'attachment; filename="report.pdf"',
        },
      });

    const result = await apiDownload('http://localhost:5000/api/meetings/1/export/pdf', 'fallback.pdf');
    assert.equal(result.filename, 'report.pdf');
    assert.equal(result.blob.size, 4);

    globalThis.fetch = async () =>
      new Response(JSON.stringify({ error: 'This meeting has no action items to export.' }), {
        status: 400,
        headers: { 'Content-Type': 'application/json' },
      });

    await assert.rejects(
      () => apiRequest('http://localhost:5000/api/meetings/1/export/csv', 'tasks.csv'),
      (err) => err instanceof ApiError && err.status === 400 && /no action items/i.test(err.message)
    );
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('apiRequest distinguishes caller abort from timeout and prevents stale responses after switching meetings', async () => {
  const originalFetch = globalThis.fetch;

  try {
    // 1. 415 / 429 / 503 status mapping
    assert.match(extractApiErrorMessage(415, null), /Unsupported media format/i);
    assert.match(extractApiErrorMessage(429, null), /Too many requests/i);
    assert.match(extractApiErrorMessage(503, null), /HTTP 503/);

    // 2. External caller abort sets isAborted=true and isTimeout=false
    globalThis.fetch = async (_url, init) =>
      new Promise((_resolve, reject) => {
        init.signal.addEventListener('abort', () => {
          const abortErr = new Error('Aborted');
          abortErr.name = 'AbortError';
          reject(abortErr);
        });
      });

    const callerController = new AbortController();
    setTimeout(() => callerController.abort(), 10);

    await assert.rejects(
      () =>
        apiRequest('http://localhost:5000/api/meetings/1', {
          signal: callerController.signal,
          timeoutMs: 5000,
        }),
      (err) => err instanceof ApiError && err.isAborted === true && err.isTimeout === false
    );

    // 3. Switching meetings aborts the prior meeting request so stale data never resolves active state
    globalThis.fetch = async (url, init) => {
      if (url.endsWith('/meetings/1')) {
        return new Promise((resolve, reject) => {
          const timer = setTimeout(() => {
            resolve(new Response(JSON.stringify({ id: 1, filename: 'OldMeeting.mp3' }), { status: 200 }));
          }, 80);
          init.signal.addEventListener('abort', () => {
            clearTimeout(timer);
            const abortErr = new Error('Aborted');
            abortErr.name = 'AbortError';
            reject(abortErr);
          });
        });
      }
      return new Response(JSON.stringify({ id: 2, filename: 'NewMeeting.mp3' }), { status: 200 });
    };

    const controller1 = new AbortController();
    const controller2 = new AbortController();
    let activeResult = null;

    const req1 = apiRequest('http://localhost:5000/api/meetings/1', { signal: controller1.signal })
      .then((res) => {
        activeResult = res;
      })
      .catch((err) => err);

    // Simulate user immediately switching to meeting 2
    controller1.abort();
    const req2 = apiRequest('http://localhost:5000/api/meetings/2', { signal: controller2.signal })
      .then((res) => {
        activeResult = res;
        return res;
      });

    const [err1] = await Promise.all([req1, req2]);
    assert.equal(err1.isAborted, true);
    assert.deepEqual(activeResult, { id: 2, filename: 'NewMeeting.mp3' });
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('API timeout defaults, download timeout override, and audio retry URL construction behave reliably', async () => {
  assert.equal(DEFAULT_TIMEOUT_MS, 75000);
  assert.equal(DOWNLOAD_TIMEOUT_MS, 90000);
  assert.equal(LONG_REQUEST_TIMEOUT_MS, 150000);

  // Audio playback URL keeps local/original URL on initial load and appends retry param cleanly on retry
  assert.equal(
    resolveAudioPlaybackUrl('http://localhost:5000/api/meetings/3/audio', 0),
    'http://localhost:5000/api/meetings/3/audio'
  );
  assert.equal(
    resolveAudioPlaybackUrl('https://YOUR-RENDER-SERVICE.onrender.com/api/meetings/3/audio', 1),
    'https://YOUR-RENDER-SERVICE.onrender.com/api/meetings/3/audio?_retry=1'
  );
  assert.equal(
    resolveAudioPlaybackUrl('https://YOUR-RENDER-SERVICE.onrender.com/api/meetings/3/audio?foo=bar', 2),
    'https://YOUR-RENDER-SERVICE.onrender.com/api/meetings/3/audio?foo=bar&_retry=2'
  );
  assert.equal(resolveAudioPlaybackUrl(null, 1), null);

  const originalFetch = globalThis.fetch;
  try {
    // apiDownload respects explicit timeoutMs override
    globalThis.fetch = async (_url, init) =>
      new Promise((_resolve, reject) => {
        init.signal.addEventListener('abort', () => {
          const abortErr = new Error('Aborted');
          abortErr.name = 'AbortError';
          reject(abortErr);
        });
      });

    await assert.rejects(
      () => apiDownload('http://localhost:5000/api/meetings/1/export/pdf', 'out.pdf', { timeoutMs: 20 }),
      (err) => err instanceof ApiError && err.isTimeout === true && /timed out/i.test(err.message)
    );

    // Caller abort on apiDownload sets isAborted=true without false timeout
    const dlController = new AbortController();
    setTimeout(() => dlController.abort(), 10);
    await assert.rejects(
      () =>
        apiDownload('http://localhost:5000/api/meetings/1/export/pdf', 'out.pdf', {
          signal: dlController.signal,
          timeoutMs: 5000,
        }),
      (err) => err instanceof ApiError && err.isAborted === true && err.isTimeout === false
    );
  } finally {
    globalThis.fetch = originalFetch;
  }
});
