import React, { useState, useRef, useEffect } from 'react';
import {
  Copy,
  Check,
  FileText,
  Download,
  Sparkles,
  Loader2,
  Search,
  Play,
  AlertCircle,
  RefreshCw,
  X
} from 'lucide-react';
import { resolveAudioPlaybackUrl } from '../utils/api';
import { findTargetSegmentIndex } from '../utils/meetingIntelligence';
import AudioPlayer from './AudioPlayer';

export const MAX_AUDIO_RETRIES = 3;

function highlightTranscriptMatch(text, query) {
  if (!query) return text;
  const escaped = query.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const regex = new RegExp(`(${escaped})`, 'gi');
  const parts = String(text).split(regex);
  if (parts.length <= 1) return text;
  return parts.map((part, idx) =>
    idx % 2 === 1 ? (
      <mark key={idx} className="bg-accent/20 text-ink rounded px-0.5">
        {part}
      </mark>
    ) : (
      part
    )
  );
}

export default function TranscriptViewer({
  transcript,
  segments = [],
  audioUrl = null,
  audioMissing = false,
  initialAudioError = null,
  isLoading = false,
  filename,
  displayTitle = null,
  seekRequest = null,
  onSummarize,
  isSummarizing
}) {
  const [copied, setCopied] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const [activeTab, setActiveTab] = useState(() =>
    seekRequest && Array.isArray(segments) && segments.length > 0 ? 'segments' : 'full'
  );
  const [currentTime, setCurrentTime] = useState(() =>
    seekRequest && seekRequest.seconds !== null && seekRequest.seconds !== undefined && Number.isFinite(Number(seekRequest.seconds))
      ? Math.max(0, Number(seekRequest.seconds))
      : null
  );
  const [highlightedSegmentIndex, setHighlightedSegmentIndex] = useState(() =>
    seekRequest ? findTargetSegmentIndex(segments, seekRequest.seconds, seekRequest.quote) : -1
  );
  const [audioRetryCount, setAudioRetryCount] = useState(0);
  const [audioError, setAudioError] = useState(initialAudioError);
  const [isAudioRetrying, setIsAudioRetrying] = useState(false);
  const audioRef = useRef(null);
  const segmentRefs = useRef({});
  const lastHandledSeekNonceRef = useRef(null);

  useEffect(() => {
    setAudioRetryCount(0);
    setAudioError(initialAudioError);
    setIsAudioRetrying(false);
  }, [audioUrl, initialAudioError]);

  const effectiveAudioUrl = resolveAudioPlaybackUrl(audioUrl, audioRetryCount);
  const canRetryAudio = Boolean(audioUrl) && audioRetryCount < MAX_AUDIO_RETRIES;

  useEffect(() => {
    if (!seekRequest) return undefined;
    const seekNonce = seekRequest.nonce ?? `${seekRequest.seconds ?? ''}:${seekRequest.quote ?? ''}`;
    if (lastHandledSeekNonceRef.current === seekNonce) return undefined;
    lastHandledSeekNonceRef.current = seekNonce;

    const targetSeconds =
      seekRequest.seconds !== null &&
      seekRequest.seconds !== undefined &&
      Number.isFinite(Number(seekRequest.seconds))
        ? Math.max(0, Number(seekRequest.seconds))
        : null;

    const targetIdx = findTargetSegmentIndex(segments, targetSeconds, seekRequest.quote);
    if (Array.isArray(segments) && segments.length > 0) {
      setSearchQuery('');
      setActiveTab('segments');
      setHighlightedSegmentIndex(targetIdx);
      if (targetSeconds !== null) {
        setCurrentTime(targetSeconds);
      } else if (targetIdx >= 0) {
        setCurrentTime(Math.max(0, Number(segments[targetIdx]?.start || 0)));
      }
    }

    const scrollTimer = setTimeout(() => {
      if (targetIdx >= 0) {
        segmentRefs.current[targetIdx]?.scrollIntoView?.({
          behavior: 'smooth',
          block: 'center',
        });
      }
    }, 30);

    const audioEl = audioRef.current;
    let cleanupLoadedListener = null;
    if (audioEl && effectiveAudioUrl && targetSeconds !== null) {
      const performAudioSeek = () => {
        try {
          audioEl.currentTime = targetSeconds;
          audioEl.play?.().catch?.(() => {});
        } catch {
          // Ignore seek failures if media element cannot seek yet
        }
      };

      if (Number(audioEl.readyState) >= 1) {
        performAudioSeek();
      } else if (audioEl.addEventListener) {
        audioEl.addEventListener('loadedmetadata', performAudioSeek, { once: true });
        cleanupLoadedListener = () => audioEl.removeEventListener('loadedmetadata', performAudioSeek);
      }
    }

    return () => {
      clearTimeout(scrollTimer);
      cleanupLoadedListener?.();
    };
  }, [seekRequest, segments, effectiveAudioUrl]);

  const handleCopy = async () => {
    if (!transcript) return;
    try {
      await navigator.clipboard?.writeText(transcript);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      // Clipboard API unavailable
    }
  };

  const handleDownload = () => {
    if (!transcript) return;
    const blob = new Blob([transcript], { type: 'text/plain;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `${filename || 'meeting'}_transcript.txt`;
    link.click();
    URL.revokeObjectURL(url);
  };

  const handleSeekToSegment = (startSeconds) => {
    if (!audioRef.current) return;
    audioRef.current.currentTime = Number(startSeconds) || 0;
    setCurrentTime(Number(startSeconds) || 0);
    audioRef.current.play().catch(() => {});
  };

  const handleAudioError = () => {
    setIsAudioRetrying(false);
    setAudioError(
      audioRetryCount >= MAX_AUDIO_RETRIES
        ? 'Audio could not be loaded after multiple attempts. Please refresh the page and try again.'
        : 'Audio playback failed or the playback link expired. Click Retry Audio to reload it.'
    );
  };

  const handleAudioReady = () => {
    setIsAudioRetrying(false);
    setAudioError(null);
  };

  const handleRetryAudio = () => {
    if (!canRetryAudio || isAudioRetrying) return;
    setIsAudioRetrying(true);
    setAudioError(null);
    setAudioRetryCount((prev) => prev + 1);
    setTimeout(() => {
      audioRef.current?.load?.();
    }, 0);
  };

  const wordCount = transcript ? transcript.trim().split(/\s+/).length : 0;
  const estimatedReadTime = Math.ceil(wordCount / 200);

  const formatTimestamp = (seconds) => {
    const safeSec = Math.max(0, Number(seconds) || 0);
    const mins = Math.floor(safeSec / 60);
    const secs = Math.floor(safeSec % 60);
    return `${mins.toString().padStart(2, '0')}:${secs.toString().padStart(2, '0')}`;
  };

  const normalizedQuery = searchQuery.trim().toLowerCase();
  const filteredSegments = segments.filter((seg) =>
    seg.text.toLowerCase().includes(normalizedQuery)
  );

  return (
    <div className="w-full max-w-4xl mx-auto min-w-0 bg-surface rounded-xl p-4 sm:p-6 border border-line flex flex-col space-y-5">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-4 border-b border-line-subtle">
        <div className="min-w-0 flex-1">
          <div className="flex items-center space-x-2">
            <FileText className="w-4 h-4 text-accent flex-shrink-0" />
            <h3 className="text-base font-semibold text-ink">Full Audio Transcript</h3>
          </div>
          <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-secondary mt-1 tabular-nums min-w-0">
            <span>{wordCount.toLocaleString()} words</span>
            <span>·</span>
            <span>~{estimatedReadTime} min read</span>
            {(displayTitle || filename) && (
              <>
                <span>·</span>
                <span
                  className="truncate max-w-full sm:max-w-[280px] text-body"
                  title={displayTitle && filename && displayTitle !== filename ? `${displayTitle} (${filename})` : (displayTitle || filename)}
                >
                  {displayTitle || filename}
                </span>
              </>
            )}
          </div>
        </div>

        {/* Action Controls */}
        <div className="flex flex-wrap items-center gap-2">
          {isLoading && (!segments || segments.length === 0) && (
            <span className="inline-flex items-center space-x-1.5 px-2.5 py-1 rounded-lg bg-canvas border border-line text-[11px] text-secondary">
              <Loader2 className="w-3 h-3 animate-spin text-accent" />
              <span>Loading timestamps...</span>
            </span>
          )}
          {segments && segments.length > 0 && (
            <div role="tablist" aria-label="Transcript view mode" className="bg-canvas rounded-lg p-0.5 border border-line inline-flex text-xs">
              <button
                type="button"
                role="tab"
                aria-selected={activeTab === 'full'}
                onClick={() => setActiveTab('full')}
                className={`h-7 px-3 rounded-md font-medium transition-colors duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/70 ${
                  activeTab === 'full'
                    ? 'bg-elevated text-ink border border-line'
                    : 'text-secondary hover:text-ink border border-transparent'
                }`}
              >
                Text
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={activeTab === 'segments'}
                onClick={() => setActiveTab('segments')}
                className={`h-7 px-3 rounded-md font-medium transition-colors duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/70 ${
                  activeTab === 'segments'
                    ? 'bg-elevated text-ink border border-line'
                    : 'text-secondary hover:text-ink border border-transparent'
                }`}
              >
                Timestamps
              </button>
            </div>
          )}

          <button
            type="button"
            onClick={handleCopy}
            aria-label="Copy transcript"
            className="h-8 px-2.5 rounded-lg bg-canvas hover:bg-elevated border border-line text-body hover:text-ink transition-colors inline-flex items-center space-x-1.5 text-xs font-medium focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/70"
            title="Copy transcript"
          >
            {copied ? <Check className="w-3.5 h-3.5 text-status-success" /> : <Copy className="w-3.5 h-3.5" />}
            <span>{copied ? 'Copied' : 'Copy'}</span>
          </button>

          <button
            type="button"
            onClick={handleDownload}
            aria-label="Download transcript as TXT"
            className="h-8 px-2.5 rounded-lg bg-canvas hover:bg-elevated border border-line text-body hover:text-ink transition-colors inline-flex items-center space-x-1.5 text-xs font-medium focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/70"
            title="Download TXT"
          >
            <Download className="w-3.5 h-3.5" />
            <span className="hidden sm:inline">TXT</span>
          </button>
        </div>
      </div>

      {/* Custom Audio Playback Player */}
      {effectiveAudioUrl ? (
        <div className="space-y-2">
          <AudioPlayer
            ref={audioRef}
            src={effectiveAudioUrl}
            preload="metadata"
            label="Recording Playback"
            subtitle={segments.length > 0 ? 'Click any timestamp below to seek' : null}
            onTimeUpdate={(e) => setCurrentTime(e.currentTarget.currentTime)}
            onLoadedData={handleAudioReady}
            onCanPlay={handleAudioReady}
            onError={handleAudioError}
          />

          {audioError && (
            <div
              role="alert"
              className="px-3.5 py-2.5 rounded-lg bg-status-dangerBg border border-status-danger/35 text-status-danger text-xs flex flex-wrap items-center justify-between gap-2"
            >
              <div className="flex items-center space-x-2">
                <AlertCircle className="w-4 h-4 flex-shrink-0" />
                <span>{audioError}</span>
              </div>
              {canRetryAudio && (
                <button
                  type="button"
                  onClick={handleRetryAudio}
                  disabled={isAudioRetrying}
                  className="px-3 py-1 rounded-md bg-status-danger/15 hover:bg-status-danger/25 border border-status-danger/35 text-ink font-medium inline-flex items-center space-x-1.5 disabled:opacity-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-status-danger/70"
                >
                  <RefreshCw className={`w-3 h-3 ${isAudioRetrying ? 'animate-spin' : ''}`} />
                  <span>{isAudioRetrying ? 'Retrying...' : 'Retry Audio'}</span>
                </button>
              )}
            </div>
          )}
        </div>
      ) : (
        audioMissing && (
          <div className="px-3.5 py-2.5 rounded-lg bg-canvas/60 border border-line-subtle text-xs text-secondary flex items-center space-x-2">
            <AlertCircle className="w-4 h-4 flex-shrink-0" />
            <span>Audio recording is missing or unavailable for this meeting.</span>
          </div>
        )
      )}

      {/* Search Bar (when Timestamps tab active) */}
      {activeTab === 'segments' && (
        <div className="flex items-center gap-3">
          <div className="relative flex-1">
            <Search className="w-3.5 h-3.5 text-secondary absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              aria-label="Search transcript segments"
              placeholder="Search transcript segments..."
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              className="w-full h-9 bg-input border border-line rounded-lg pl-9 pr-8 text-xs text-ink placeholder-muted focus:outline-none focus:border-accent"
            />
            {searchQuery && (
              <button
                type="button"
                onClick={() => setSearchQuery('')}
                aria-label="Clear transcript search"
                className="absolute right-2.5 top-1/2 -translate-y-1/2 text-secondary hover:text-ink"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            )}
          </div>
          {normalizedQuery && (
            <span className="text-[11px] text-secondary tabular-nums flex-shrink-0">
              {filteredSegments.length} of {segments.length}
            </span>
          )}
        </div>
      )}

      {/* Transcript Body */}
      <div
        className="w-full rounded-xl bg-canvas/50 border border-line-subtle p-4 sm:p-5 overflow-y-auto max-h-[480px] text-sm text-body"
        style={{ scrollbarGutter: 'stable' }}
      >
        {activeTab === 'full' ? (
          transcript ? (
            <p className="w-full text-left whitespace-pre-wrap break-words leading-7 selection:bg-accent/25">
              {transcript}
            </p>
          ) : (
            <p className="text-xs text-secondary text-center py-8">
              No transcript is available for this meeting yet.
            </p>
          )
        ) : (
          <div className="divide-y divide-line-subtle">
            {filteredSegments.map((seg, idx) => {
              const originalIndex = normalizedQuery ? segments.indexOf(seg) : idx;
              const isPlayingSegment =
                currentTime !== null &&
                currentTime >= Number(seg.start || 0) &&
                currentTime < Number(seg.end || seg.start + 1);
              const isCitationTarget =
                highlightedSegmentIndex >= 0 && originalIndex === highlightedSegmentIndex;

              return (
                <div
                  key={seg.id || idx}
                  ref={(el) => {
                    if (originalIndex >= 0) {
                      segmentRefs.current[originalIndex] = el;
                    }
                  }}
                  data-highlighted-segment={isCitationTarget ? 'true' : undefined}
                  className={`py-2.5 px-2 transition-colors flex items-start gap-3 min-w-0 text-xs sm:text-sm ${
                    isCitationTarget
                      ? 'bg-accent/15 border-l-2 border-accent'
                      : isPlayingSegment
                      ? 'bg-accent/10'
                      : 'hover:bg-elevated/40'
                  }`}
                >
                  {effectiveAudioUrl ? (
                    <button
                      type="button"
                      onClick={() => handleSeekToSegment(seg.start)}
                      title={`Play from ${formatTimestamp(seg.start)}`}
                      className="font-mono tabular-nums text-xs text-accent hover:text-accent-contrast bg-accent/10 hover:bg-accent px-2 py-0.5 rounded border border-accent/25 flex-shrink-0 font-medium inline-flex items-center space-x-1 transition-colors mt-0.5 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/70"
                    >
                      <Play className="w-2.5 h-2.5 fill-current" />
                      <span>{formatTimestamp(seg.start)}</span>
                    </button>
                  ) : (
                    <span className="font-mono tabular-nums text-xs text-accent bg-accent/10 px-2 py-0.5 rounded border border-accent/25 flex-shrink-0 font-medium mt-0.5">
                      {formatTimestamp(seg.start)}
                    </span>
                  )}
                  <span className="text-ink text-left flex-1 min-w-0 leading-6 break-words">
                    {highlightTranscriptMatch(seg.text, searchQuery.trim())}
                  </span>
                </div>
              );
            })}
            {filteredSegments.length === 0 && (
              <p className="text-xs text-secondary text-center py-8">No matching transcript segments found.</p>
            )}
          </div>
        )}
      </div>

      {/* Summarize Trigger Footer */}
      <div className="pt-4 border-t border-line-subtle flex flex-col sm:flex-row items-center justify-between gap-3">
        <div className="text-xs text-secondary text-center sm:text-left">
          Powered by <span className="text-ink font-medium">Groq GPT-OSS 120B</span>
        </div>
        <button
          type="button"
          onClick={onSummarize}
          disabled={isSummarizing || !transcript}
          className={`w-full sm:w-auto h-9 px-4 rounded-lg font-semibold text-xs sm:text-sm inline-flex items-center justify-center space-x-2 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/70 ${
            isSummarizing || !transcript
              ? 'bg-elevated text-muted cursor-not-allowed border border-line'
              : 'bg-accent hover:bg-accent-hover text-accent-contrast'
          }`}
        >
          {isSummarizing ? (
            <>
              <Loader2 className="w-4 h-4 animate-spin" />
              <span>Synthesizing Key Decisions...</span>
            </>
          ) : (
            <>
              <Sparkles className="w-4 h-4" />
              <span>Generate AI Summary</span>
            </>
          )}
        </button>
      </div>
    </div>
  );
}
