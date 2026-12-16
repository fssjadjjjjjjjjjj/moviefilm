import React, { useEffect, useState } from 'react';

export type TickCornerPosition = 'top-right' | 'top-left' | 'bottom-right' | 'bottom-left';
export type TickViewType = 'card' | 'episode' | 'hero';

export interface ViewTickConfig {
  enabled: boolean;
  xPct: number;
  yPct: number;
  sizePx: number;
}

export interface WatchedTickSettings {
  card: ViewTickConfig;
  episode: ViewTickConfig;
  hero: ViewTickConfig;
}

const STORAGE_KEY = 'splus_watched_tick_settings_v7';
const CHANGE_EVENT = 'splus:watched-tick-settings-changed';

export const DEFAULT_WATCHED_TICK_SETTINGS: WatchedTickSettings = {
  card: {
    enabled: true,
    xPct: 87,
    yPct: 91.5,
    sizePx: 28,
  },
  episode: {
    enabled: true,
    xPct: 80,
    yPct: 50,
    sizePx: 24,
  },
  hero: {
    enabled: false,
    xPct: 90,
    yPct: 12,
    sizePx: 26,
  },
};

export function clampTickSize(val: number, fallback = 22): number {
  if (!Number.isFinite(val)) return fallback;
  return Math.min(56, Math.max(10, Math.round(val)));
}

export function clampTickPct(val: number, fallback: number): number {
  if (!Number.isFinite(val)) return fallback;
  return Math.min(94, Math.max(6, Math.round(val * 10) / 10));
}

function sanitizeViewConfig(
  raw: unknown,
  fallback: ViewTickConfig
): ViewTickConfig {
  if (!raw || typeof raw !== 'object') return fallback;
  const obj = raw as Record<string, unknown>;
  const enabled = typeof obj.enabled === 'boolean' ? obj.enabled : fallback.enabled;
  const sizePx = clampTickSize(Number(obj.sizePx), fallback.sizePx);
  const xPct = clampTickPct(Number(obj.xPct), fallback.xPct);
  const yPct = clampTickPct(Number(obj.yPct), fallback.yPct);
  return { enabled, xPct, yPct, sizePx };
}

export function sanitizeWatchedTickSettings(raw: unknown): WatchedTickSettings {
  if (!raw || typeof raw !== 'object') return DEFAULT_WATCHED_TICK_SETTINGS;
  const obj = raw as Record<string, unknown>;
  return {
    card: sanitizeViewConfig(obj.card, DEFAULT_WATCHED_TICK_SETTINGS.card),
    episode: sanitizeViewConfig(obj.episode, DEFAULT_WATCHED_TICK_SETTINGS.episode),
    hero: sanitizeViewConfig(obj.hero, DEFAULT_WATCHED_TICK_SETTINGS.hero),
  };
}

export function readWatchedTickSettings(): WatchedTickSettings {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return DEFAULT_WATCHED_TICK_SETTINGS;
    return sanitizeWatchedTickSettings(JSON.parse(raw));
  } catch {
    return DEFAULT_WATCHED_TICK_SETTINGS;
  }
}

export function saveWatchedTickSettingsLocal(next: WatchedTickSettings): WatchedTickSettings {
  const sanitized = sanitizeWatchedTickSettings(next);
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(sanitized));
    window.dispatchEvent(new CustomEvent(CHANGE_EVENT, { detail: sanitized }));
  } catch {
    // Ignore storage restriction
  }
  return sanitized;
}

export function useWatchedTickSettings(): [
  WatchedTickSettings,
  (next: WatchedTickSettings) => void
] {
  const [settings, setSettings] = useState<WatchedTickSettings>(() => readWatchedTickSettings());

  useEffect(() => {
    const handleCustom = (e: Event) => {
      const custom = e as CustomEvent<WatchedTickSettings>;
      if (custom.detail) {
        setSettings(custom.detail);
      } else {
        setSettings(readWatchedTickSettings());
      }
    };
    const handleStorage = (e: StorageEvent) => {
      if (e.key === STORAGE_KEY) {
        setSettings(readWatchedTickSettings());
      }
    };
    window.addEventListener(CHANGE_EVENT, handleCustom);
    window.addEventListener('storage', handleStorage);
    return () => {
      window.removeEventListener(CHANGE_EVENT, handleCustom);
      window.removeEventListener('storage', handleStorage);
    };
  }, []);

  const updateSettings = (next: WatchedTickSettings) => {
    const sanitized = saveWatchedTickSettingsLocal(next);
    setSettings(sanitized);
  };

  return [settings, updateSettings];
}

export function cornerPresetCoords(
  corner: TickCornerPosition,
  view: TickViewType
): { xPct: number; yPct: number } {
  const topY = view === 'hero' ? 12 : view === 'episode' ? 14 : 8.5;
  const bottomY = view === 'hero' ? 86 : view === 'episode' ? 86 : 91.5;
  const leftX = view === 'hero' ? 9 : 13;
  const rightX = view === 'hero' ? 91 : 87;

  switch (corner) {
    case 'top-left':
      return { xPct: leftX, yPct: topY };
    case 'bottom-left':
      return { xPct: leftX, yPct: bottomY };
    case 'bottom-right':
      return { xPct: rightX, yPct: bottomY };
    case 'top-right':
    default:
      return { xPct: rightX, yPct: topY };
  }
}

export function detectNearestCorner(config: ViewTickConfig): TickCornerPosition {
  const isLeft = config.xPct < 50;
  const isTop = config.yPct < 50;
  if (isTop && isLeft) return 'top-left';
  if (isTop && !isLeft) return 'top-right';
  if (!isTop && isLeft) return 'bottom-left';
  return 'bottom-right';
}

export function isCardBottomRightConfig(config: ViewTickConfig): boolean {
  return config.xPct >= 62 && config.yPct >= 70;
}

export function computeTickPositionStyle(
  config: ViewTickConfig,
  extraRightOffsetPx = 0
): React.CSSProperties {
  const shiftRightBtn =
    extraRightOffsetPx > 0 && config.xPct > 72 && config.yPct < 26
      ? `calc(${config.xPct}% - ${extraRightOffsetPx}px)`
      : `${config.xPct}%`;

  return {
    left: shiftRightBtn,
    top: `${config.yPct}%`,
    transform: 'translate(-50%, -50%)',
  };
}
