import React, { useEffect, useRef, useState } from 'react';
import { motion } from 'motion/react';
import {
  Check,
  Film,
  Loader2,
  Move,
  Play,
  RotateCcw,
  SlidersHorizontal,
  Tv,
  X,
} from 'lucide-react';
import { MediaTitleItem } from '../types/cinema';
import { saveStudioTickSettings } from '../services/firestoreService';
import {
  clampTickPct,
  computeTickPositionStyle,
  cornerPresetCoords,
  DEFAULT_WATCHED_TICK_SETTINGS,
  detectNearestCorner,
  isCardBottomRightConfig,
  TickCornerPosition,
  TickViewType,
  useWatchedTickSettings,
  ViewTickConfig,
} from '../services/watchedTickSettings';
import { WatchedTickBadge, WatchedTickSvg } from './WatchedTickBadge';

interface SettingsModalProps {
  catalog: MediaTitleItem[];
  onClose: () => void;
}

const EASE_CINEMA = [0.22, 1, 0.36, 1] as const;

const CORNER_OPTIONS: { id: TickCornerPosition; label: string }[] = [
  { id: 'top-left', label: 'Top Left' },
  { id: 'top-right', label: 'Top Right' },
  { id: 'bottom-left', label: 'Bottom Left' },
  { id: 'bottom-right', label: 'Bottom Right' },
];

const SIZE_PRESETS = [
  { label: 'S', px: 16 },
  { label: 'M', px: 22 },
  { label: 'L', px: 30 },
  { label: 'XL', px: 38 },
];

type TargetScope = 'all' | TickViewType;

export const SettingsModal: React.FC<SettingsModalProps> = ({ catalog, onClose }) => {
  const [settings, setSettings] = useWatchedTickSettings();
  const [activeScope, setActiveScope] = useState<TargetScope>('card');
  const [isSavingCloud, setIsSavingCloud] = useState(false);

  const cardBoxRef = useRef<HTMLDivElement>(null);
  const draggingViewRef = useRef<TickViewType | null>(null);

  useEffect(() => {
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') void handleSaveAndClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => {
      document.body.style.overflow = prevOverflow;
      window.removeEventListener('keydown', onKeyDown);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [settings]);

  const sampleWithBanner =
    catalog.find((m) => m.heroBannerUrl && m.posterUrl) || catalog[0] || null;
  const sampleSeriesEp =
    catalog.find((m) => (m.episodes?.length || 0) > 0)?.episodes?.[0] || null;

  const activeConfig: ViewTickConfig =
    activeScope === 'all' ? settings.card : settings[activeScope];

  const updateConfigForScope = (scope: TargetScope, patch: Partial<ViewTickConfig>) => {
    if (scope === 'all') {
      setSettings({
        card: { ...settings.card, ...patch },
        episode: { ...settings.episode, ...patch },
        hero: { ...settings.hero, enabled: false },
      });
    } else {
      setSettings({
        ...settings,
        [scope]: { ...settings[scope], ...patch },
        hero: { ...settings.hero, enabled: false },
      });
    }
  };

  const applyCornerPreset = (corner: TickCornerPosition) => {
    if (activeScope === 'all') {
      const c = cornerPresetCoords(corner, 'card');
      const e = cornerPresetCoords(corner, 'episode');
      setSettings({
        card: { ...settings.card, ...c, enabled: true },
        episode: { ...settings.episode, ...e, enabled: true },
        hero: { ...settings.hero, enabled: false },
      });
    } else {
      const coords = cornerPresetCoords(corner, activeScope);
      updateConfigForScope(activeScope, { ...coords, enabled: true });
    }
  };

  const applyToAllFromCurrent = () => {
    setSettings({
      card: { ...activeConfig },
      episode: { ...activeConfig },
      hero: { ...settings.hero, enabled: false },
    });
  };

  const handleSaveAndClose = async () => {
    setIsSavingCloud(true);
    try {
      await saveStudioTickSettings(settings);
    } finally {
      setIsSavingCloud(false);
      onClose();
    }
  };

  const updatePositionFromPointer = (
    view: TickViewType,
    boxEl: HTMLDivElement | null,
    clientX: number,
    clientY: number
  ) => {
    if (!boxEl) return;
    const rect = boxEl.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return;
    const rawX = ((clientX - rect.left) / rect.width) * 100;
    const rawY = ((clientY - rect.top) / rect.height) * 100;
    const xPct = clampTickPct(rawX, settings[view].xPct);
    const yPct = clampTickPct(rawY, settings[view].yPct);
    updateConfigForScope(activeScope === 'all' ? 'all' : view, {
      xPct,
      yPct,
      enabled: true,
    });
  };

  const handlePointerDownPreview = (
    view: TickViewType,
    boxEl: HTMLDivElement | null,
    e: React.PointerEvent<HTMLDivElement>
  ) => {
    e.preventDefault();
    setActiveScope(view);
    draggingViewRef.current = view;
    e.currentTarget.setPointerCapture(e.pointerId);
    updatePositionFromPointer(view, boxEl, e.clientX, e.clientY);
  };

  const handlePointerMovePreview = (
    view: TickViewType,
    boxEl: HTMLDivElement | null,
    e: React.PointerEvent<HTMLDivElement>
  ) => {
    if (draggingViewRef.current !== view) return;
    updatePositionFromPointer(view, boxEl, e.clientX, e.clientY);
  };

  const handlePointerUpPreview = (e: React.PointerEvent<HTMLDivElement>) => {
    if (draggingViewRef.current) {
      draggingViewRef.current = null;
      try {
        e.currentTarget.releasePointerCapture(e.pointerId);
      } catch {
        // Ignore
      }
    }
  };

  const activeCorner = detectNearestCorner(activeConfig);

  return (
    <div
      className="fixed inset-0 z-50 flex items-end sm:items-center justify-center sm:p-6"
      onClick={() => void handleSaveAndClose()}
    >
      <motion.div
        aria-hidden="true"
        initial={{ opacity: 0 }}
        animate={{ opacity: 1 }}
        exit={{ opacity: 0 }}
        transition={{ duration: 0.2 }}
        className="fixed inset-0 bg-black/80 backdrop-blur-2xl"
      />

      <motion.div
        initial={{ opacity: 0, y: 60, scale: 0.98 }}
        animate={{ opacity: 1, y: 0, scale: 1 }}
        exit={{ opacity: 0, y: 60, scale: 0.98 }}
        transition={{ duration: 0.32, ease: EASE_CINEMA }}
        onClick={(e) => e.stopPropagation()}
        className="relative z-10 w-full max-w-2xl max-h-[92dvh] bg-[#09090b] border-t sm:border border-white/15 rounded-t-[28px] sm:rounded-[28px] overflow-y-auto shadow-[0_32px_90px_rgba(0,0,0,0.95)] pb-[env(safe-area-inset-bottom)]"
      >
        {/* Header */}
        <div className="sticky top-0 z-30 flex items-center justify-between gap-3 px-5 sm:px-6 py-4 bg-[#09090b]/95 backdrop-blur-xl border-b border-white/10">
          <div className="flex items-center gap-2.5">
            <div className="w-9 h-9 rounded-xl bg-white/10 border border-white/15 flex items-center justify-center">
              <SlidersHorizontal className="w-4 h-4 text-white" />
            </div>
            <div>
              <h2 className="text-base sm:text-lg font-bold text-white leading-tight">
                Studio Tick Placement & Size
              </h2>
              <p className="text-[11px] text-zinc-400">
                Drag or move the watched SVG icon on any poster preview — applies globally
              </p>
            </div>
          </div>
          <button
            type="button"
            aria-label="Close settings"
            onClick={() => void handleSaveAndClose()}
            className="w-9 h-9 rounded-full bg-white/10 hover:bg-white/20 border border-white/15 text-white flex items-center justify-center transition-colors"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-5 sm:p-6 space-y-6">
          {/* Interactive Draggable Live Example Previews */}
          <div className="space-y-3">
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs font-semibold uppercase tracking-wider text-zinc-400 inline-flex items-center gap-1.5">
                <Move className="w-3.5 h-3.5 text-[#22c55e]" />
                <span>Drag or Tap Inside Poster to Place Tick</span>
              </span>
              <div className="flex items-center gap-1.5 text-xs text-zinc-400">
                <WatchedTickSvg sizePx={18} />
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5 items-stretch">
              {/* 1. Poster Card Live Draggable Example */}
              <div
                onClick={() => setActiveScope('card')}
                className={`text-left rounded-2xl overflow-hidden border transition-all bg-black flex flex-col justify-between cursor-pointer ${
                  activeScope === 'card' || activeScope === 'all'
                    ? 'border-white/60 shadow-[0_0_24px_rgba(255,255,255,0.14)]'
                    : 'border-white/10 hover:border-white/30'
                }`}
              >
                <div className="p-3.5 flex-1 flex items-center justify-center bg-zinc-950/60">
                  <div
                    ref={cardBoxRef}
                    onPointerDown={(e) => handlePointerDownPreview('card', cardBoxRef.current, e)}
                    onPointerMove={(e) => handlePointerMovePreview('card', cardBoxRef.current, e)}
                    onPointerUp={handlePointerUpPreview}
                    onPointerCancel={handlePointerUpPreview}
                    className="relative aspect-[2/3] w-full max-w-[168px] rounded-xl overflow-hidden bg-gradient-to-br from-indigo-950 via-zinc-900 to-black ring-1 ring-white/10 touch-none select-none cursor-crosshair"
                  >
                    {sampleWithBanner?.posterUrl && (
                      <img
                        src={sampleWithBanner.posterUrl}
                        alt=""
                        draggable={false}
                        referrerPolicy="no-referrer"
                        className="w-full h-full object-cover pointer-events-none"
                      />
                    )}
                    <div className="absolute inset-x-0 bottom-0 h-12 bg-gradient-to-t from-black/85 to-transparent pointer-events-none" />
                    {settings.card.enabled && !isCardBottomRightConfig(settings.card) && (
                      <span
                        style={computeTickPositionStyle(settings.card)}
                        className="absolute z-20 inline-flex items-center justify-center pointer-events-none"
                      >
                        <WatchedTickSvg sizePx={settings.card.sizePx} />
                      </span>
                    )}
                    {settings.card.enabled && isCardBottomRightConfig(settings.card) ? (
                      <div className="absolute right-2 bottom-2 z-20 w-7 h-7 flex items-center justify-center pointer-events-none">
                        <WatchedTickSvg sizePx={settings.card.sizePx} />
                      </div>
                    ) : (
                      <div className="absolute right-2 bottom-2 z-20 w-7 h-7 rounded-full bg-white text-black flex items-center justify-center shadow pointer-events-none">
                        <Play className="w-3 h-3 fill-black ml-0.5" />
                      </div>
                    )}
                  </div>
                </div>
                <div className="px-3 py-2 flex items-center justify-between text-[11px] bg-zinc-950/90 border-t border-white/10">
                  <span className="font-semibold text-white inline-flex items-center gap-1.5">
                    <Film className="w-3 h-3 text-zinc-400" />
                    Poster Cards
                  </span>
                  <span className="text-zinc-400 font-mono-num">
                    {settings.card.enabled
                      ? `${Math.round(settings.card.xPct)}%, ${Math.round(settings.card.yPct)}% · ${settings.card.sizePx}px`
                      : 'Off'}
                  </span>
                </div>
              </div>

              {/* 2. Episode Box Live Preview */}
              <div
                onClick={() => setActiveScope('episode')}
                className={`text-left rounded-2xl overflow-hidden border transition-all bg-black flex flex-col justify-between cursor-pointer ${
                  activeScope === 'episode' || activeScope === 'all'
                    ? 'border-white/60 shadow-[0_0_24px_rgba(255,255,255,0.14)]'
                    : 'border-white/10 hover:border-white/30'
                }`}
              >
                <div className="p-3.5 flex-1 flex flex-col justify-center bg-zinc-950/60">
                  <div className="rounded-xl overflow-hidden border border-white/10 bg-black">
                    <div className="relative aspect-video w-full overflow-hidden bg-gradient-to-br from-zinc-800 via-zinc-900 to-black select-none">
                      {(sampleSeriesEp?.thumbnailUrl || sampleWithBanner?.heroBannerUrl) && (
                        <img
                          src={sampleSeriesEp?.thumbnailUrl || sampleWithBanner?.heroBannerUrl}
                          alt=""
                          draggable={false}
                          referrerPolicy="no-referrer"
                          className="w-full h-full object-cover pointer-events-none"
                        />
                      )}
                      <WatchedTickBadge view="episode" overrideConfig={settings.episode} />
                      <div className="absolute left-1.5 bottom-1.5 w-6 h-6 rounded-full bg-white text-black flex items-center justify-center shadow pointer-events-none">
                        <Play className="w-2.5 h-2.5 fill-black ml-0.5" />
                      </div>
                      <div className="absolute inset-x-0 bottom-0 h-1 bg-[#22c55e] z-30 pointer-events-none" />
                    </div>
                    <div className="p-2.5 space-y-0.5 pointer-events-none">
                      <p className="text-[10px] text-zinc-400 font-mono-num">S1 · E1</p>
                      <p className="text-xs font-semibold text-white truncate">
                        {sampleSeriesEp?.episodeTitle || 'Pilot Episode'}
                      </p>
                    </div>
                  </div>
                </div>
                <div className="px-3 py-2 flex items-center justify-between text-[11px] bg-zinc-950/90 border-t border-white/10">
                  <span className="font-semibold text-white inline-flex items-center gap-1.5">
                    <Tv className="w-3 h-3 text-zinc-400" />
                    Episodes
                  </span>
                  <span className="text-zinc-400 font-mono-num">
                    {settings.episode.enabled ? `${settings.episode.sizePx}px` : 'Off'}
                  </span>
                </div>
              </div>
            </div>
          </div>

          {/* Target Scope & Controls */}
          <div className="space-y-4 bg-white/[0.03] border border-white/10 rounded-2xl p-4 sm:p-5">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-center gap-1 p-1 rounded-xl bg-black/60 border border-white/10 overflow-x-auto max-w-full no-scrollbar">
                {(
                  [
                    { id: 'card', label: 'Poster Cards' },
                    { id: 'episode', label: 'Episodes' },
                    { id: 'all', label: 'Both Views' },
                  ] as const
                ).map((tab) => (
                  <button
                    key={tab.id}
                    type="button"
                    onClick={() => setActiveScope(tab.id)}
                    className={`px-3 py-1.5 rounded-lg text-xs font-semibold transition-colors whitespace-nowrap ${
                      activeScope === tab.id
                        ? 'bg-white text-black'
                        : 'text-zinc-300 hover:text-white hover:bg-white/5'
                    }`}
                  >
                    {tab.label}
                  </button>
                ))}
              </div>

              <button
                type="button"
                onClick={() =>
                  updateConfigForScope(activeScope, { enabled: !activeConfig.enabled })
                }
                className={`px-3.5 py-1.5 rounded-xl text-xs font-semibold border transition-colors inline-flex items-center gap-1.5 ${
                  activeConfig.enabled
                    ? 'bg-emerald-500/20 border-emerald-500/50 text-emerald-200'
                    : 'bg-white/5 border-white/15 text-zinc-400'
                }`}
              >
                {activeConfig.enabled && <Check className="w-3.5 h-3.5" />}
                <span>{activeConfig.enabled ? 'Tick Visible' : 'Tick Hidden'}</span>
              </button>
            </div>

            {activeScope === 'episode' ? (
              <div className="px-3.5 py-2.5 rounded-xl bg-emerald-500/10 border border-emerald-500/25 text-xs text-emerald-200">
                Watched series episodes show a right-side frosted blur (&lt;50% width) with the green watched icon centered inside it. Adjust icon size below.
              </div>
            ) : (
              <>
                {/* Quick Corner Presets */}
                <div className="space-y-2">
                  <label className="text-xs font-medium text-zinc-300 block">
                    Quick Corner Snap ({activeScope === 'all' ? 'All Views' : activeScope})
                  </label>
                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                    {CORNER_OPTIONS.map((opt) => {
                      const isSelected = activeCorner === opt.id;
                      return (
                        <button
                          key={opt.id}
                          type="button"
                          onClick={() => applyCornerPreset(opt.id)}
                          className={`min-h-[38px] px-3 py-1.5 rounded-xl text-xs font-semibold border transition-all ${
                            isSelected
                              ? 'bg-white text-black border-white shadow-[0_0_16px_rgba(255,255,255,0.22)]'
                              : 'bg-black/40 border-white/15 text-zinc-300 hover:text-white hover:border-white/30'
                          }`}
                        >
                          {opt.label}
                        </button>
                      );
                    })}
                  </div>
                </div>

                {/* Fine-Tune Horizontal (X%) & Vertical (Y%) Position */}
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 pt-1">
                  <div className="space-y-1.5">
                    <div className="flex items-center justify-between">
                      <label className="text-xs font-medium text-zinc-300">
                        Left / Right Position
                      </label>
                      <span className="font-mono-num text-xs font-semibold text-white">
                        {Math.round(activeConfig.xPct)}%
                      </span>
                    </div>
                    <input
                      type="range"
                      min={6}
                      max={94}
                      step={1}
                      value={activeConfig.xPct}
                      onChange={(e) =>
                        updateConfigForScope(activeScope, {
                          xPct: Number(e.target.value),
                          enabled: true,
                        })
                      }
                      className="w-full cinema-slider"
                    />
                  </div>

                  <div className="space-y-1.5">
                    <div className="flex items-center justify-between">
                      <label className="text-xs font-medium text-zinc-300">
                        Top / Bottom Position
                      </label>
                      <span className="font-mono-num text-xs font-semibold text-white">
                        {Math.round(activeConfig.yPct)}%
                      </span>
                    </div>
                    <input
                      type="range"
                      min={6}
                      max={94}
                      step={1}
                      value={activeConfig.yPct}
                      onChange={(e) =>
                        updateConfigForScope(activeScope, {
                          yPct: Number(e.target.value),
                          enabled: true,
                        })
                      }
                      className="w-full cinema-slider"
                    />
                  </div>
                </div>
              </>
            )}

            {/* Size Control Slider + Presets */}
            <div className="space-y-2.5 pt-1">
              <div className="flex items-center justify-between gap-2">
                <label className="text-xs font-medium text-zinc-300">
                  Tick Size
                </label>
                <div className="flex items-center gap-1.5">
                  {SIZE_PRESETS.map((preset) => (
                    <button
                      key={preset.label}
                      type="button"
                      onClick={() =>
                        updateConfigForScope(activeScope, {
                          sizePx: preset.px,
                          enabled: true,
                        })
                      }
                      className={`px-2.5 py-1 rounded-lg text-[11px] font-semibold border transition-colors ${
                        activeConfig.sizePx === preset.px
                          ? 'bg-white text-black border-white'
                          : 'bg-black/40 border-white/15 text-zinc-300 hover:text-white'
                      }`}
                    >
                      {preset.label}
                    </button>
                  ))}
                  <span className="ml-1 font-mono-num text-xs font-semibold text-white min-w-[38px] text-right">
                    {activeConfig.sizePx}px
                  </span>
                </div>
              </div>
              <input
                type="range"
                min={10}
                max={56}
                step={1}
                value={activeConfig.sizePx}
                onChange={(e) =>
                  updateConfigForScope(activeScope, {
                    sizePx: Number(e.target.value),
                    enabled: true,
                  })
                }
                className="w-full cinema-slider"
              />
            </div>
          </div>

          {/* Footer Quick Actions */}
          <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => setSettings(DEFAULT_WATCHED_TICK_SETTINGS)}
                className="min-h-[40px] px-3.5 py-2 rounded-xl bg-white/8 hover:bg-white/15 border border-white/15 text-xs font-medium text-zinc-200 inline-flex items-center gap-1.5 transition-colors"
              >
                <RotateCcw className="w-3.5 h-3.5" />
                <span>Reset Default</span>
              </button>
              {activeScope !== 'all' && (
                <button
                  type="button"
                  onClick={applyToAllFromCurrent}
                  className="min-h-[40px] px-3.5 py-2 rounded-xl bg-white/8 hover:bg-white/15 border border-white/15 text-xs font-medium text-zinc-200 transition-colors"
                >
                  Apply to All Views
                </button>
              )}
            </div>

            <button
              type="button"
              disabled={isSavingCloud}
              onClick={() => void handleSaveAndClose()}
              className="min-h-[42px] px-6 py-2 rounded-xl bg-white hover:bg-zinc-100 text-black text-xs sm:text-sm font-semibold shadow-[0_0_20px_rgba(255,255,255,0.2)] transition-colors inline-flex items-center gap-2 disabled:opacity-60"
            >
              {isSavingCloud && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
              <span>{isSavingCloud ? 'Saving...' : 'Save & Apply'}</span>
            </button>
          </div>
        </div>
      </motion.div>
    </div>
  );
};
