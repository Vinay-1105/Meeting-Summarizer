const parsedEnvTimeout =
  typeof import.meta !== 'undefined' && import.meta.env
    ? Number(import.meta.env.VITE_API_TIMEOUT_MS)
    : NaN;

export const DEFAULT_TIMEOUT_MS =
  Number.isFinite(parsedEnvTimeout) && parsedEnvTimeout > 0 ? parsedEnvTimeout : 75000;
export const DOWNLOAD_TIMEOUT_MS = 90000;
export const LONG_REQUEST_TIMEOUT_MS = 150000;

export class ApiError extends Error {
  constructor(
    message,
    { status = 0, data = null, isNetworkError = false, isTimeout = false, isAborted = false } = {}
  ) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.data = data;
    this.isNetworkError = isNetworkError;
    this.isTimeout = isTimeout;
    this.isAborted = isAborted;
  }
}

/**
 * Append a retry cache-busting token when requesting a fresh audio redirect/signed URL.
 */
export function resolveAudioPlaybackUrl(baseAudioUrl, retryAttempt = 0) {
  if (!baseAudioUrl || typeof baseAudioUrl !== 'string') {
    return null;
  }
  const attempt = Number(retryAttempt) || 0;
  if (attempt <= 0) {
    return baseAudioUrl;
  }
  const separator = baseAudioUrl.includes('?') ? '&' : '?';
  return `${baseAudioUrl}${separator}_retry=${attempt}`;
}

/**
 * Safely parse a Fetch Response body without throwing on empty bodies or HTML error pages.
 */
export async function parseResponseBody(response) {
  const rawText = await response.text();
  if (!rawText || !rawText.trim()) {
    return { data: null, rawText: '' };
  }

  try {
    return { data: JSON.parse(rawText), rawText };
  } catch {
    return { data: null, rawText };
  }
}

/**
 * Derive a safe, user-friendly error message from an HTTP response and parsed body.
 */
export function extractApiErrorMessage(status, data, fallback = 'Request failed') {
  if (data && typeof data === 'object') {
    const candidate = data.error || data.message;
    if (typeof candidate === 'string' && candidate.trim()) {
      return candidate.trim();
    }
  }

  if (status === 401) {
    return 'Request is not authorized.';
  }
  if (status === 404) {
    return 'Requested resource was not found.';
  }
  if (status === 413) {
    return 'File is too large. Maximum supported upload size is 25MB.';
  }
  if (status === 415) {
    return 'Unsupported media format. Please upload a valid MP3, WAV, or M4A audio file.';
  }
  if (status === 422) {
    return 'Submitted data could not be validated. Please check your inputs.';
  }
  if (status === 429) {
    return 'Too many requests. Please wait a moment and retry.';
  }
  if (status === 502 || status === 503) {
    return `Server error (HTTP ${status}). Upstream service unavailable, please try again shortly.`;
  }
  if (status === 504) {
    return 'The AI service timed out. Please try again.';
  }
  if (status >= 500) {
    return `Server error (HTTP ${status}). Please try again later.`;
  }
  if (status >= 400) {
    return `Request failed (HTTP ${status}).`;
  }

  return fallback;
}

function attachAbortSignals(externalSignal, controller) {
  if (!externalSignal) return () => {};
  if (externalSignal.aborted) {
    controller.abort();
    return () => {};
  }
  const onExternalAbort = () => controller.abort();
  externalSignal.addEventListener('abort', onExternalAbort, { once: true });
  return () => externalSignal.removeEventListener('abort', onExternalAbort);
}

/**
 * Execute a fetch request with timeout, caller cancellation separation,
 * safe JSON/non-JSON parsing, and normalized ApiError throwing.
 */
export async function apiRequest(url, options = {}) {
  const { timeoutMs = DEFAULT_TIMEOUT_MS, signal: externalSignal, ...fetchOptions } = options;
  const effectiveTimeout = Number.isFinite(Number(timeoutMs)) && Number(timeoutMs) > 0
    ? Number(timeoutMs)
    : DEFAULT_TIMEOUT_MS;
  const controller = new AbortController();
  let timedOut = false;

  const removeAbortListener = attachAbortSignals(externalSignal, controller);
  const timerId = setTimeout(() => {
    timedOut = true;
    controller.abort();
  }, effectiveTimeout);

  let response;
  try {
    response = await fetch(url, {
      ...fetchOptions,
      signal: controller.signal,
    });
  } catch (err) {
    if (err?.name === 'AbortError') {
      if (timedOut) {
        throw new ApiError('Request timed out. The server may still be waking up—please check your connection and try again.', {
          isTimeout: true,
        });
      }
      throw new ApiError('Request was cancelled.', {
        isAborted: true,
      });
    }
    throw new ApiError('Unable to reach the server. Please ensure the backend service is running.', {
      isNetworkError: true,
    });
  } finally {
    clearTimeout(timerId);
    removeAbortListener();
  }

  const { data } = await parseResponseBody(response);

  if (!response.ok) {
    const message = extractApiErrorMessage(response.status, data);
    throw new ApiError(message, {
      status: response.status,
      data,
    });
  }

  return data;
}

export function extractFilenameFromDisposition(headerValue, fallbackFilename) {
  if (!headerValue || typeof headerValue !== 'string') {
    return fallbackFilename;
  }
  const match = headerValue.match(/filename\*?=(?:UTF-8''|"?)([^";\r\n"]+)/i);
  if (match && match[1]) {
    try {
      return decodeURIComponent(match[1].trim());
    } catch {
      return match[1].trim();
    }
  }
  return fallbackFilename;
}

export function triggerBlobDownload(blob, filename) {
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  link.remove();
  URL.revokeObjectURL(url);
}

/**
 * Download a binary/text file from an API endpoint while safely mapping JSON/HTML errors.
 */
export async function apiDownload(url, fallbackFilename, options = {}) {
  const { timeoutMs = DOWNLOAD_TIMEOUT_MS, signal: externalSignal, ...fetchOptions } = options;
  const effectiveTimeout = Number.isFinite(Number(timeoutMs)) && Number(timeoutMs) > 0
    ? Number(timeoutMs)
    : DOWNLOAD_TIMEOUT_MS;
  const controller = new AbortController();
  let timedOut = false;

  const removeAbortListener = attachAbortSignals(externalSignal, controller);
  const timerId = setTimeout(() => {
    timedOut = true;
    controller.abort();
  }, effectiveTimeout);

  let response;
  try {
    response = await fetch(url, {
      ...fetchOptions,
      signal: controller.signal,
    });
  } catch (err) {
    if (err?.name === 'AbortError') {
      if (timedOut) {
        throw new ApiError('Export request timed out. Please try again.', { isTimeout: true });
      }
      throw new ApiError('Export request was cancelled.', { isAborted: true });
    }
    throw new ApiError('Unable to reach the server. Please ensure the backend service is running.', {
      isNetworkError: true,
    });
  } finally {
    clearTimeout(timerId);
    removeAbortListener();
  }

  if (!response.ok) {
    const { data } = await parseResponseBody(response);
    const message = extractApiErrorMessage(response.status, data, 'Export failed');
    throw new ApiError(message, {
      status: response.status,
      data,
    });
  }

  const blob = await response.blob();
  const disposition = response.headers?.get?.('Content-Disposition');
  const filename = extractFilenameFromDisposition(disposition, fallbackFilename);
  return { blob, filename };
}
