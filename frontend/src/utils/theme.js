export const THEME_STORAGE_KEY = 'meetwise_theme';
export const THEME_MODES = ['light', 'dark', 'system'];
export const DEFAULT_THEME_MODE = 'system';

export function isValidThemeMode(value) {
  return typeof value === 'string' && THEME_MODES.includes(value);
}

export function getStoredThemePreference(storage = null) {
  const targetStorage = storage ?? (typeof window !== 'undefined' ? window.localStorage : null);
  if (!targetStorage) return DEFAULT_THEME_MODE;
  try {
    const raw = targetStorage.getItem(THEME_STORAGE_KEY);
    return isValidThemeMode(raw) ? raw : DEFAULT_THEME_MODE;
  } catch {
    return DEFAULT_THEME_MODE;
  }
}

export function saveThemePreference(mode, storage = null) {
  if (!isValidThemeMode(mode)) return false;
  const targetStorage = storage ?? (typeof window !== 'undefined' ? window.localStorage : null);
  if (!targetStorage) return false;
  try {
    targetStorage.setItem(THEME_STORAGE_KEY, mode);
    return true;
  } catch {
    return false;
  }
}

export function getSystemPrefersDark(win = null) {
  const targetWindow = win ?? (typeof window !== 'undefined' ? window : null);
  if (!targetWindow || typeof targetWindow.matchMedia !== 'function') {
    return true;
  }
  try {
    return Boolean(targetWindow.matchMedia('(prefers-color-scheme: dark)').matches);
  } catch {
    return true;
  }
}

export function resolveEffectiveTheme(mode, prefersDark = true) {
  if (mode === 'light') return 'light';
  if (mode === 'dark') return 'dark';
  return prefersDark ? 'dark' : 'light';
}

export function applyThemeToDocument(effectiveTheme, doc = null) {
  const targetDoc = doc ?? (typeof document !== 'undefined' ? document : null);
  if (!targetDoc?.documentElement) return effectiveTheme;

  const isDark = effectiveTheme !== 'light';
  const root = targetDoc.documentElement;
  root.classList.toggle('dark', isDark);
  root.classList.toggle('light', !isDark);
  root.dataset.theme = isDark ? 'dark' : 'light';
  if (root.style) {
    root.style.colorScheme = isDark ? 'dark' : 'light';
  }
  return isDark ? 'dark' : 'light';
}

export function subscribeSystemThemeChange(callback, win = null) {
  const targetWindow = win ?? (typeof window !== 'undefined' ? window : null);
  if (!targetWindow || typeof targetWindow.matchMedia !== 'function') {
    return () => {};
  }
  try {
    const mediaQuery = targetWindow.matchMedia('(prefers-color-scheme: dark)');
    const handler = (event) => {
      callback(Boolean(event?.matches));
    };
    if (typeof mediaQuery.addEventListener === 'function') {
      mediaQuery.addEventListener('change', handler);
      return () => mediaQuery.removeEventListener('change', handler);
    }
    if (typeof mediaQuery.addListener === 'function') {
      mediaQuery.addListener(handler);
      return () => mediaQuery.removeListener(handler);
    }
  } catch {
    return () => {};
  }
  return () => {};
}
