import React from 'react';

export const MEETWISE_NAME = 'Meetwise';
export const MEETWISE_TAGLINE = 'Meetings, made actionable.';

export function MeetwiseMark({ className = 'w-7 h-7' }) {
  return (
    <svg
      viewBox="0 0 28 28"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
      className={className}
      aria-hidden="true"
    >
      <rect
        x="1"
        y="1"
        width="26"
        height="26"
        rx="7"
        fill="rgb(var(--bg-elevated, 19 32 39))"
        stroke="rgb(var(--border-default, 36 52 58))"
        strokeWidth="1.25"
      />
      {/* Conversational audio cadence bars */}
      <rect x="6.5" y="11" width="2.4" height="6" rx="1.2" fill="rgb(var(--text-muted, 100 116 139))" />
      <rect x="10.7" y="7" width="2.4" height="14" rx="1.2" fill="rgb(var(--accent-primary, 45 212 191))" />
      <rect x="14.9" y="9.5" width="2.4" height="9" rx="1.2" fill="rgb(var(--text-primary, 230 237 240))" />
      <rect x="19.1" y="6.5" width="2.4" height="11" rx="1.2" fill="rgb(var(--accent-primary, 45 212 191))" />
      <circle cx="20.3" cy="20.3" r="1.35" fill="rgb(var(--accent-primary, 45 212 191))" />
    </svg>
  );
}

export default function MeetwiseBrand({
  showWordmark = true,
  showTagline = false,
  size = 'md',
}) {
  const markSize = size === 'sm' ? 'w-6 h-6' : 'w-7 h-7';
  const wordSize = size === 'sm' ? 'text-sm' : 'text-[15px]';

  return (
    <div className="flex items-center space-x-2.5 min-w-0">
      <MeetwiseMark className={`${markSize} flex-shrink-0`} />
      {showWordmark && (
        <div className="min-w-0">
          <div className="flex items-center space-x-1.5">
            <span className={`font-semibold ${wordSize} text-ink tracking-tight leading-none whitespace-nowrap`}>
              {MEETWISE_NAME}
            </span>
          </div>
          {showTagline && (
            <p className="text-[11px] text-muted mt-1 leading-none truncate">
              {MEETWISE_TAGLINE}
            </p>
          )}
        </div>
      )}
    </div>
  );
}
