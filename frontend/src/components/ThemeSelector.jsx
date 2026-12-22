import React from 'react';
import { Sun, Moon, Monitor } from 'lucide-react';

const THEME_OPTIONS = [
  { id: 'light', label: 'Light', icon: Sun },
  { id: 'dark', label: 'Dark', icon: Moon },
  { id: 'system', label: 'System', icon: Monitor },
];

export default function ThemeSelector({
  themeMode = 'system',
  effectiveTheme = 'dark',
  onChangeTheme,
  compact = false,
}) {
  const handleKeyDown = (e, index) => {
    if (!onChangeTheme) return;
    if (e.key === 'ArrowRight' || e.key === 'ArrowDown') {
      e.preventDefault();
      const next = THEME_OPTIONS[(index + 1) % THEME_OPTIONS.length];
      onChangeTheme(next.id);
    } else if (e.key === 'ArrowLeft' || e.key === 'ArrowUp') {
      e.preventDefault();
      const prev = THEME_OPTIONS[(index - 1 + THEME_OPTIONS.length) % THEME_OPTIONS.length];
      onChangeTheme(prev.id);
    }
  };

  return (
    <div
      role="radiogroup"
      aria-label="Theme preference"
      title={`Appearance: ${themeMode} (${effectiveTheme})`}
      className={`inline-flex items-center rounded-lg bg-surface border border-line p-0.5 ${
        compact ? 'gap-0.5' : 'gap-0.5'
      }`}
    >
      {THEME_OPTIONS.map((opt, idx) => {
        const Icon = opt.icon;
        const isSelected = themeMode === opt.id;
        return (
          <button
            key={opt.id}
            type="button"
            role="radio"
            aria-checked={isSelected}
            aria-label={`${opt.label} theme`}
            title={`${opt.label} theme${opt.id === 'system' ? ` (${effectiveTheme})` : ''}`}
            onClick={() => onChangeTheme?.(opt.id)}
            onKeyDown={(e) => handleKeyDown(e, idx)}
            className={`inline-flex items-center justify-center rounded-md text-[11px] font-medium transition-colors duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/70 ${
              compact ? 'h-6 w-6' : 'h-6 px-2 gap-1'
            } ${
              isSelected
                ? 'bg-elevated text-ink border border-line shadow-sm'
                : 'text-secondary hover:text-ink border border-transparent'
            }`}
          >
            <Icon className={`w-3.5 h-3.5 flex-shrink-0 ${isSelected ? 'text-accent' : ''}`} />
            {!compact && <span>{opt.label}</span>}
          </button>
        );
      })}
    </div>
  );
}
