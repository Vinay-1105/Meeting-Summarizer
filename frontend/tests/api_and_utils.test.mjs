import test from 'node:test';
import assert from 'node:assert/strict';

import { apiRequest, parseResponseBody, extractApiErrorMessage, ApiError } from '../src/utils/api.js';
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
