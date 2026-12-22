import React, { useState, useRef, useEffect, forwardRef, useImperativeHandle } from 'react';
import { Play, Pause, Volume2, VolumeX, Loader2 } from 'lucide-react';

const PLAYBACK_SPEEDS = [1, 1.25, 1.5, 2];

function formatDuration(seconds) {
  if (!Number.isFinite(seconds) || seconds < 0) return '00:00';
  const totalSec = Math.floor(seconds);
  const hrs = Math.floor(totalSec / 3600);
  const mins = Math.floor((totalSec % 3600) / 60);
  const secs = totalSec % 60;
  if (hrs > 0) {
    return `${hrs}:${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
  }
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}

const AudioPlayer = forwardRef(function AudioPlayer(
  {
    src,
    preload = 'metadata',
    label = 'Audio playback',
    subtitle = null,
    compact = false,
    onTimeUpdate,
    onLoadedData,
    onCanPlay,
    onError,
  },
  forwardedRef
) {
  const internalRef = useRef(null);
  const [isPlaying, setIsPlaying] = useState(false);
  const [isBuffering, setIsBuffering] = useState(false);
  const [currentTime, setCurrentTime] = useState(0);
  const [duration, setDuration] = useState(0);
  const [volume, setVolume] = useState(1);
  const [isMuted, setIsMuted] = useState(false);
  const [playbackRate, setPlaybackRate] = useState(1);

  useImperativeHandle(forwardedRef, () => internalRef.current, []);

  // Reset playback metrics cleanly when audio source URL changes
  useEffect(() => {
    setIsPlaying(false);
    setIsBuffering(false);
    setCurrentTime(0);
    setDuration(0);
  }, [src]);

  // Sync playbackRate and volume to underlying <audio> element
  useEffect(() => {
    const el = internalRef.current;
    if (!el) return;
    el.playbackRate = playbackRate;
    el.volume = isMuted ? 0 : volume;
    el.muted = isMuted;
  }, [playbackRate, volume, isMuted, src]);

  const handleTogglePlay = async () => {
    const el = internalRef.current;
    if (!el) return;
    if (el.paused) {
      setIsBuffering(true);
      try {
        await el.play();
      } catch {
        setIsBuffering(false);
      }
    } else {
      el.pause();
    }
  };

  const handleSeek = (e) => {
    const nextTime = Number(e.target.value);
    setCurrentTime(nextTime);
    if (internalRef.current && Number.isFinite(nextTime)) {
      internalRef.current.currentTime = nextTime;
    }
  };

  const handleToggleMute = () => {
    setIsMuted((prev) => !prev);
  };

  const handleVolumeChange = (e) => {
    const nextVol = Number(e.target.value);
    setVolume(nextVol);
    if (nextVol > 0 && isMuted) {
      setIsMuted(false);
    } else if (nextVol === 0 && !isMuted) {
      setIsMuted(true);
    }
  };

  const handleRateChange = (rate) => {
    setPlaybackRate(rate);
    if (internalRef.current) {
      internalRef.current.playbackRate = rate;
    }
  };

  const handleRegionKeyDown = (e) => {
    if (e.code === 'Space' && e.target.tagName !== 'BUTTON') {
      e.preventDefault();
      handleTogglePlay();
    }
  };

  const progressPct = duration > 0 ? Math.min(100, (currentTime / duration) * 100) : 0;
  const effectiveVolPct = (isMuted ? 0 : volume) * 100;

  return (
    <div
      role="region"
      aria-label={label}
      tabIndex={0}
      onKeyDown={handleRegionKeyDown}
      className={`rounded-xl bg-canvas border border-line ${
        compact ? 'p-3' : 'p-3 sm:px-4 sm:py-3'
      } space-y-2.5 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/70`}
    >
      {/* Hidden native engine preserved for real audio streaming, seeking, and tests */}
      <audio
        ref={internalRef}
        src={src}
        preload={preload}
        onLoadedMetadata={(e) => {
          const el = e.currentTarget;
          if (Number.isFinite(el.duration)) setDuration(el.duration);
          el.playbackRate = playbackRate;
          setIsBuffering(false);
        }}
        onDurationChange={(e) => {
          const d = e.currentTarget.duration;
          if (Number.isFinite(d)) setDuration(d);
        }}
        onTimeUpdate={(e) => {
          setCurrentTime(e.currentTarget.currentTime || 0);
          onTimeUpdate?.(e);
        }}
        onPlay={() => {
          setIsPlaying(true);
          setIsBuffering(false);
        }}
        onPause={() => {
          setIsPlaying(false);
          setIsBuffering(false);
        }}
        onEnded={() => {
          setIsPlaying(false);
          setIsBuffering(false);
        }}
        onWaiting={() => setIsBuffering(true)}
        onLoadedData={(e) => {
          setIsBuffering(false);
          if (Number.isFinite(e.currentTarget.duration)) {
            setDuration(e.currentTarget.duration);
          }
          onLoadedData?.(e);
        }}
        onCanPlay={(e) => {
          setIsBuffering(false);
          onCanPlay?.(e);
        }}
        onError={(e) => {
          setIsPlaying(false);
          setIsBuffering(false);
          onError?.(e);
        }}
        className="hidden"
      />

      {subtitle && (
        <div className="flex items-center justify-between gap-2 text-xs">
          <span className="font-medium text-ink truncate">{label}</span>
          <span className="text-[11px] text-secondary hidden sm:inline truncate">{subtitle}</span>
        </div>
      )}

      {/* Primary Transport & Seek Row */}
      <div className="flex items-center gap-2.5 sm:gap-3">
        <button
          type="button"
          onClick={handleTogglePlay}
          aria-label={isPlaying ? 'Pause audio' : 'Play audio'}
          className="w-9 h-9 rounded-lg bg-accent hover:bg-accent-hover active:scale-[0.98] text-accent-contrast flex items-center justify-center flex-shrink-0 transition-all duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/70 focus-visible:ring-offset-2 focus-visible:ring-offset-canvas"
        >
          {isBuffering ? (
            <Loader2 className="w-4 h-4 animate-spin" />
          ) : isPlaying ? (
            <Pause className="w-4 h-4 fill-current" />
          ) : (
            <Play className="w-4 h-4 fill-current ml-0.5" />
          )}
        </button>

        {/* Time & Seek Bar */}
        <div className="flex-1 min-w-0 flex items-center gap-2.5">
          <span className="font-mono text-[11px] text-ink tabular-nums flex-shrink-0">
            {formatDuration(currentTime)}
          </span>

          <div className="relative flex-1 h-5 flex items-center">
            <div className="w-full h-1 rounded-full bg-subtle overflow-hidden pointer-events-none">
              <div
                className="h-full bg-accent rounded-full"
                style={{ width: `${progressPct}%` }}
              />
            </div>
            <input
              type="range"
              min={0}
              max={duration > 0 ? duration : 0}
              step={0.1}
              value={duration > 0 ? Math.min(currentTime, duration) : 0}
              disabled={!src || duration <= 0}
              onChange={handleSeek}
              aria-label="Seek audio position"
              aria-valuetext={`${formatDuration(currentTime)} of ${formatDuration(duration)}`}
              className="audio-range absolute inset-0 w-full h-full m-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/70 rounded"
            />
          </div>

          <span className="font-mono text-[11px] text-secondary tabular-nums flex-shrink-0">
            {formatDuration(duration)}
          </span>
        </div>
      </div>

      {/* Secondary Controls: Volume & Speed */}
      <div className="flex flex-wrap items-center justify-between gap-2 pt-0.5">
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={handleToggleMute}
            aria-label={isMuted || volume === 0 ? 'Unmute audio' : 'Mute audio'}
            className="p-1.5 rounded-md text-secondary hover:text-ink hover:bg-elevated transition-colors duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/70"
          >
            {isMuted || volume === 0 ? (
              <VolumeX className="w-3.5 h-3.5" />
            ) : (
              <Volume2 className="w-3.5 h-3.5" />
            )}
          </button>

          <div className="relative w-16 sm:w-20 h-4 flex items-center">
            <div className="w-full h-1 rounded-full bg-subtle overflow-hidden pointer-events-none">
              <div
                className="h-full bg-secondary rounded-full"
                style={{ width: `${effectiveVolPct}%` }}
              />
            </div>
            <input
              type="range"
              min={0}
              max={1}
              step={0.05}
              value={isMuted ? 0 : volume}
              onChange={handleVolumeChange}
              aria-label="Audio volume"
              className="audio-range absolute inset-0 w-full h-full m-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/70 rounded"
            />
          </div>
        </div>

        {/* Playback Speed Selector */}
        <div className="flex items-center gap-1" role="group" aria-label="Playback speed">
          {PLAYBACK_SPEEDS.map((rate) => {
            const isSelected = playbackRate === rate;
            return (
              <button
                key={rate}
                type="button"
                aria-pressed={isSelected}
                onClick={() => handleRateChange(rate)}
                className={`px-2 py-1 rounded text-[11px] font-mono tabular-nums transition-colors duration-150 active:scale-[0.98] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/70 ${
                  isSelected
                    ? 'bg-elevated text-accent border border-line font-medium'
                    : 'text-secondary hover:text-ink border border-transparent'
                }`}
              >
                {rate}×
              </button>
            );
          })}
        </div>
      </div>
    </div>
  );
});

export default AudioPlayer;
