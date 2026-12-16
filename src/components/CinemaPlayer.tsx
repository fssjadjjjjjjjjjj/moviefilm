import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import Hls from 'hls.js';
import VimeoPlayer from '@vimeo/player';
import { AnimatePresence, motion } from 'motion/react';
import {
  ArrowLeft,
  Maximize,
  Minimize,
  Pause,
  Play,
  RotateCcw,
  RotateCw,
  Volume2,
  VolumeX,
  X,
} from 'lucide-react';
import { idbGetFileBlob } from '../services/indexedDbService';
import { EpisodeItem, MediaTitleItem } from '../types/cinema';
import {
  classifyStreamSource,
  extractUrlInput,
  extractVimeoId,
  extractYouTubeId,
  formatTimecode,
} from '../utils/streamUrl';
import {
  isProgressWatched,
  parseDurationLabelToSeconds,
} from '../utils/watchProgress';

interface YTPlayerInstance {
  destroy?: () => void;
  getCurrentTime?: () => number;
  getDuration?: () => number;
  seekTo?: (seconds: number, allowSeekAhead?: boolean) => void;
  playVideo?: () => void;
  pauseVideo?: () => void;
}

declare global {
  interface Window {
    YT?: {
      Player: new (
        element: HTMLElement | string,
        options: {
          videoId: string;
          width?: string | number;
          height?: string | number;
          playerVars?: Record<string, string | number>;
          events?: {
            onReady?: (e: { target: YTPlayerInstance }) => void;
            onStateChange?: (e: { data: number; target: YTPlayerInstance }) => void;
          };
        }
      ) => YTPlayerInstance;
      PlayerState?: {
        ENDED: number;
        PLAYING: number;
        PAUSED: number;
      };
    };
    onYouTubeIframeAPIReady?: () => void;
  }
}

function loadYouTubeIframeApi(): Promise<void> {
  if (typeof window === 'undefined') return Promise.resolve();
  if (window.YT?.Player) return Promise.resolve();

  return new Promise((resolve) => {
    const existing = document.querySelector<HTMLScriptElement>(
      'script[src="https://www.youtube.com/iframe_api"]'
    );
    const prevReady = window.onYouTubeIframeAPIReady;
    window.onYouTubeIframeAPIReady = () => {
      prevReady?.();
      resolve();
    };
    if (!existing) {
      const script = document.createElement('script');
      script.src = 'https://www.youtube.com/iframe_api';
      script.async = true;
      document.head.appendChild(script);
    }
  });
}

interface CinemaPlayerProps {
  titleItem: MediaTitleItem;
  activeEpisode: EpisodeItem | null;
  playbackMode?: 'main' | 'trailer';
  initialPositionSeconds?: number;
  backControlRef?: React.MutableRefObject<(() => boolean) | null>;
  onEnterFullscreen?: () => void;
  onSelectEpisode: (episode: EpisodeItem) => void;
  onBackgroundEpisodeShift?: (
    titleId: string,
    nextEpisode: EpisodeItem,
    positionSeconds: number,
    durationSeconds: number
  ) => void;
  onSaveProgress: (
    titleId: string,
    episodeId: string,
    positionSeconds: number,
    durationSeconds: number
  ) => void;
  onClose: () => void;
}

interface SeekRippleFeedback {
  direction: 'back' | 'forward';
  totalDelta: number;
  key: number;
}

const PLAYBACK_SPEEDS = [0.75, 1, 1.25, 1.5, 2] as const;
const EASE_CINEMA = [0.22, 1, 0.36, 1] as const;

export const CinemaPlayer: React.FC<CinemaPlayerProps> = ({
  titleItem,
  activeEpisode,
  playbackMode = 'main',
  initialPositionSeconds = 0,
  backControlRef,
  onEnterFullscreen,
  onSelectEpisode,
  onBackgroundEpisodeShift,
  onSaveProgress,
  onClose,
}) => {
  const containerRef = useRef<HTMLDivElement>(null);
  const stageRef = useRef<HTMLDivElement>(null);
  const videoRef = useRef<HTMLVideoElement>(null);
  const iframeRef = useRef<HTMLIFrameElement>(null);
  const vimeoMountRef = useRef<HTMLDivElement>(null);
  const ytMountRef = useRef<HTMLDivElement>(null);

  const vimeoInstanceRef = useRef<VimeoPlayer | null>(null);
  const ytInstanceRef = useRef<YTPlayerInstance | null>(null);
  const hlsRef = useRef<Hls | null>(null);

  const hideTimerRef = useRef<number | null>(null);
  const tapActionTimerRef = useRef<number | null>(null);
  const lastTouchSeekTimeRef = useRef<number>(0);
  const lastPinchTimeRef = useRef<number>(0);
  const lastFullscreenExitAtRef = useRef<number>(0);
  const lastTapRef = useRef<{ time: number; side: 'left' | 'right' } | null>(null);
  const seekStreakRef = useRef<{ side: 'left' | 'right'; total: number; time: number } | null>(
    null
  );
  const estimatedEmbedDuration = useMemo(() => {
    const parsed = parseDurationLabelToSeconds(
      activeEpisode?.durationLabel || titleItem.durationLabel
    );
    if (parsed > 0) return parsed;
    if (activeEpisode) return 2700;
    return 5400;
  }, [activeEpisode, titleItem.durationLabel]);
  const apiClockRef = useRef<{ position: number; duration: number }>({
    position: initialPositionSeconds || 0,
    duration: estimatedEmbedDuration,
  });

  // Invisible background tracker for embed episode shifts (BingeAPI floating Next Episode / autonext)
  const trackedEpisodeRef = useRef<EpisodeItem | null>(activeEpisode);
  const embedLoadCountRef = useRef<number>(0);
  const hasRealEmbedClockRef = useRef<boolean>(false);
  const hasRealEmbedPlaybackRef = useRef<boolean>(false);
  const hasAppliedInitialSeekRef = useRef<boolean>(false);
  const endedTriggeredRef = useRef<boolean>(false);
  const maxPlayedTimeRef = useRef<number>(0);
  const embedMountedAtRef = useRef<number>(Date.now());
  const onBackgroundEpisodeShiftRef = useRef(onBackgroundEpisodeShift);
  onBackgroundEpisodeShiftRef.current = onBackgroundEpisodeShift;

  // Silent Two-Finger Pinch-to-Zoom & Pan state (no visible UI/toast/buttons)
  const [zoomScale, setZoomScale] = useState<number>(1);
  const [zoomPan, setZoomPan] = useState<{ x: number; y: number }>({ x: 0, y: 0 });
  const [isPinching, setIsPinching] = useState<boolean>(false);

  const zoomScaleRef = useRef(1);
  zoomScaleRef.current = zoomScale;
  const zoomPanRef = useRef({ x: 0, y: 0 });
  zoomPanRef.current = zoomPan;

  const pinchGestureRef = useRef<{
    active: boolean;
    startDist: number;
    startScale: number;
    startMidX: number;
    startMidY: number;
    startPanX: number;
    startPanY: number;
  }>({
    active: false,
    startDist: 0,
    startScale: 1,
    startMidX: 0,
    startMidY: 0,
    startPanX: 0,
    startPanY: 0,
  });

  const panGestureRef = useRef<{
    active: boolean;
    moved: boolean;
    startX: number;
    startY: number;
    startPanX: number;
    startPanY: number;
  }>({
    active: false,
    moved: false,
    startX: 0,
    startY: 0,
    startPanX: 0,
    startPanY: 0,
  });

  const [localVideoObjectUrl, setLocalVideoObjectUrl] = useState<string | null>(null);
  const [loadingLocalVideo, setLoadingLocalVideo] = useState(false);

  const sortedEpisodes = useMemo(
    () =>
      [...(titleItem.episodes || [])].sort(
        (a, b) => a.seasonNumber - b.seasonNumber || a.episodeNumber - b.episodeNumber
      ),
    [titleItem.episodes]
  );

  const currentEpIndex = useMemo(() => {
    if (!activeEpisode) return -1;
    return sortedEpisodes.findIndex((e) => e.id === activeEpisode.id);
  }, [sortedEpisodes, activeEpisode]);

  const nextEpisode = useMemo(() => {
    if (sortedEpisodes.length === 0) return null;
    if (currentEpIndex >= 0 && currentEpIndex + 1 < sortedEpisodes.length) {
      return sortedEpisodes[currentEpIndex + 1];
    }
    return null;
  }, [sortedEpisodes, currentEpIndex]);

  const rawSourceUrl = useMemo(() => {
    if (playbackMode === 'trailer') {
      return titleItem.trailerUrl || titleItem.embedUrl || '';
    }
    if (activeEpisode?.embedUrl) return activeEpisode.embedUrl;
    if (titleItem.embedUrl) return titleItem.embedUrl;
    if (!titleItem.hasLocalVideoBlob && titleItem.trailerUrl) return titleItem.trailerUrl;
    return '';
  }, [playbackMode, activeEpisode, titleItem.embedUrl, titleItem.trailerUrl, titleItem.hasLocalVideoBlob]);

  const isPlayingTrailerOnly =
    playbackMode === 'trailer' ||
    (!activeEpisode?.embedUrl && !titleItem.embedUrl && !titleItem.hasLocalVideoBlob && Boolean(titleItem.trailerUrl));

  const activeSourceType = isPlayingTrailerOnly
    ? 'youtube'
    : activeEpisode?.sourceType || titleItem.sourceType;
  const cleanExternalUrl = useMemo(() => extractUrlInput(rawSourceUrl), [rawSourceUrl]);

  // Load IndexedDB local video Blob when playing local file
  useEffect(() => {
    let activeObjUrl: string | null = null;
    let cancelled = false;

    const shouldUseLocalBlob =
      !isPlayingTrailerOnly &&
      !activeEpisode?.embedUrl &&
      !titleItem.embedUrl &&
      Boolean(titleItem.hasLocalVideoBlob);

    if (shouldUseLocalBlob) {
      setLoadingLocalVideo(true);
      idbGetFileBlob(titleItem.id, 'video')
        .then((blob) => {
          if (!cancelled && blob) {
            activeObjUrl = URL.createObjectURL(blob);
            setLocalVideoObjectUrl(activeObjUrl);
          }
        })
        .finally(() => {
          if (!cancelled) setLoadingLocalVideo(false);
        });
    } else {
      setLocalVideoObjectUrl(null);
      setLoadingLocalVideo(false);
    }

    return () => {
      cancelled = true;
      if (activeObjUrl) {
        URL.revokeObjectURL(activeObjUrl);
      }
    };
  }, [titleItem.id, titleItem.hasLocalVideoBlob, activeEpisode?.embedUrl, cleanExternalUrl]);

  const activePlaybackUrl = localVideoObjectUrl || cleanExternalUrl;

  const streamKind = useMemo(() => {
    if (localVideoObjectUrl) return 'html5';
    return classifyStreamSource(cleanExternalUrl, activeSourceType);
  }, [localVideoObjectUrl, cleanExternalUrl, activeSourceType]);

  const vimeoId = useMemo(
    () => (streamKind === 'vimeo' ? extractVimeoId(cleanExternalUrl) : null),
    [streamKind, cleanExternalUrl]
  );

  const youtubeId = useMemo(
    () => (streamKind === 'youtube' ? extractYouTubeId(cleanExternalUrl) : null),
    [streamKind, cleanExternalUrl]
  );

  const initialEmbedSrc = useMemo(() => {
    if (streamKind !== 'embed') return '';
    return cleanExternalUrl;
  }, [streamKind, cleanExternalUrl]);

  const [isPlaying, setIsPlaying] = useState(true);
  const [isMuted, setIsMuted] = useState(false);
  const [volume, setVolume] = useState(1);
  const [playbackSpeed, setPlaybackSpeed] = useState<number>(1);
  const [currentTime, setCurrentTime] = useState(initialPositionSeconds);
  const [duration, setDuration] = useState(0);
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [landscapeFallback, setLandscapeFallback] = useState(false);
  const landscapeFallbackRef = useRef(false);
  landscapeFallbackRef.current = landscapeFallback;
  const isFullscreenRef = useRef(false);
  isFullscreenRef.current = isFullscreen;
  const [showHud, setShowHud] = useState(true);
  const [seekFeedback, setSeekFeedback] = useState<SeekRippleFeedback | null>(null);
  const [upNextCountdown, setUpNextCountdown] = useState<number | null>(null);
  const [upNextDismissed, setUpNextDismissed] = useState(false);

  useEffect(() => {
    trackedEpisodeRef.current = activeEpisode;
    embedLoadCountRef.current = 0;
    hasRealEmbedClockRef.current = false;
    hasRealEmbedPlaybackRef.current = false;
    hasAppliedInitialSeekRef.current = false;
    endedTriggeredRef.current = false;
    maxPlayedTimeRef.current = 0;
    embedMountedAtRef.current = Date.now();
    apiClockRef.current = {
      position: initialPositionSeconds || 0,
      duration: estimatedEmbedDuration,
    };
    setCurrentTime(initialPositionSeconds || 0);
    setDuration(estimatedEmbedDuration);
    setUpNextCountdown(null);
    setUpNextDismissed(false);
    setZoomScale(1);
    setZoomPan({ x: 0, y: 0 });
  }, [activePlaybackUrl, activeEpisode, initialPositionSeconds, estimatedEmbedDuration]);

  const computeFillScale = useCallback(() => {
    const stage = stageRef.current;
    const video = videoRef.current;
    if (stage && video && video.videoWidth > 0 && video.videoHeight > 0) {
      const stageRatio = stage.clientWidth / Math.max(1, stage.clientHeight);
      const videoRatio = video.videoWidth / video.videoHeight;
      const ratio = Math.max(stageRatio / videoRatio, videoRatio / stageRatio);
      if (Number.isFinite(ratio) && ratio > 1.06 && ratio < 2.6) {
        return Number(ratio.toFixed(2));
      }
    }
    return 1.28;
  }, []);

  const clampPanForScale = useCallback((x: number, y: number, scale: number) => {
    if (scale <= 1.01) return { x: 0, y: 0 };
    const stage = stageRef.current;
    const w = stage?.clientWidth || window.innerWidth;
    const h = stage?.clientHeight || window.innerHeight;
    const maxX = ((scale - 1) * w) / 2;
    const maxY = ((scale - 1) * h) / 2;
    return {
      x: Math.max(-maxX, Math.min(maxX, x)),
      y: Math.max(-maxY, Math.min(maxY, y)),
    };
  }, []);

  // Silent Non-passive Two-Finger Pinch-to-Zoom & Trackpad Ctrl+Wheel Pinch Listeners
  useEffect(() => {
    const el = stageRef.current;
    if (!el) return;

    const getTouchDist = (t1: Touch, t2: Touch) =>
      Math.hypot(t2.clientX - t1.clientX, t2.clientY - t1.clientY);

    const onTouchStart = (e: TouchEvent) => {
      if (e.touches.length === 2) {
        if (tapActionTimerRef.current) {
          window.clearTimeout(tapActionTimerRef.current);
          tapActionTimerRef.current = null;
        }
        lastTapRef.current = null;
        lastPinchTimeRef.current = Date.now();
        panGestureRef.current.active = false;

        const t1 = e.touches[0];
        const t2 = e.touches[1];
        pinchGestureRef.current = {
          active: true,
          startDist: Math.max(12, getTouchDist(t1, t2)),
          startScale: zoomScaleRef.current,
          startMidX: (t1.clientX + t2.clientX) / 2,
          startMidY: (t1.clientY + t2.clientY) / 2,
          startPanX: zoomPanRef.current.x,
          startPanY: zoomPanRef.current.y,
        };
        setIsPinching(true);
      } else if (e.touches.length === 1 && zoomScaleRef.current > 1.03) {
        const t = e.touches[0];
        panGestureRef.current = {
          active: true,
          moved: false,
          startX: t.clientX,
          startY: t.clientY,
          startPanX: zoomPanRef.current.x,
          startPanY: zoomPanRef.current.y,
        };
      }
    };

    const onTouchMove = (e: TouchEvent) => {
      if (e.touches.length === 2 && pinchGestureRef.current.active) {
        e.preventDefault();
        const t1 = e.touches[0];
        const t2 = e.touches[1];
        const dist = getTouchDist(t1, t2);
        const ratio = dist / pinchGestureRef.current.startDist;
        const rawScale = pinchGestureRef.current.startScale * ratio;
        const clampedScale = Math.max(0.92, Math.min(3.0, rawScale));

        const midX = (t1.clientX + t2.clientX) / 2;
        const midY = (t1.clientY + t2.clientY) / 2;
        const dx = midX - pinchGestureRef.current.startMidX;
        const dy = midY - pinchGestureRef.current.startMidY;

        const nextPan = clampPanForScale(
          pinchGestureRef.current.startPanX + dx,
          pinchGestureRef.current.startPanY + dy,
          Math.max(1, clampedScale)
        );

        setZoomScale(clampedScale);
        setZoomPan(nextPan);
      } else if (
        e.touches.length === 1 &&
        panGestureRef.current.active &&
        zoomScaleRef.current > 1.03
      ) {
        const t = e.touches[0];
        const dx = t.clientX - panGestureRef.current.startX;
        const dy = t.clientY - panGestureRef.current.startY;
        if (Math.hypot(dx, dy) > 8) {
          e.preventDefault();
          panGestureRef.current.moved = true;
          lastPinchTimeRef.current = Date.now();
          const nextPan = clampPanForScale(
            panGestureRef.current.startPanX + dx,
            panGestureRef.current.startPanY + dy,
            zoomScaleRef.current
          );
          setZoomPan(nextPan);
        }
      }
    };

    const onTouchEnd = (e: TouchEvent) => {
      if (pinchGestureRef.current.active && e.touches.length < 2) {
        pinchGestureRef.current.active = false;
        lastPinchTimeRef.current = Date.now();
        setIsPinching(false);

        const cur = zoomScaleRef.current;
        const fill = computeFillScale();
        if (cur < 1.08) {
          setZoomScale(1);
          setZoomPan({ x: 0, y: 0 });
        } else if (fill > 1.08 && Math.abs(cur - fill) < 0.09) {
          setZoomScale(fill);
          setZoomPan({ x: 0, y: 0 });
        } else {
          const finalScale = Math.max(1, Math.min(3.0, cur));
          setZoomScale(finalScale);
          setZoomPan((prev) => clampPanForScale(prev.x, prev.y, finalScale));
        }
      }

      if (e.touches.length === 0) {
        if (panGestureRef.current.moved) {
          lastPinchTimeRef.current = Date.now();
        }
        panGestureRef.current.active = false;
        panGestureRef.current.moved = false;
      }
    };

    const onWheel = (e: WheelEvent) => {
      if (!e.ctrlKey && !e.metaKey) return;
      e.preventDefault();
      const delta = -e.deltaY * 0.006;
      const nextScale = Math.max(1, Math.min(3.0, zoomScaleRef.current + delta));
      setIsPinching(false);
      setZoomScale(nextScale);
      setZoomPan((prev) => clampPanForScale(prev.x, prev.y, nextScale));
    };

    el.addEventListener('touchstart', onTouchStart, { passive: true });
    el.addEventListener('touchmove', onTouchMove, { passive: false });
    el.addEventListener('touchend', onTouchEnd, { passive: true });
    el.addEventListener('touchcancel', onTouchEnd, { passive: true });
    el.addEventListener('wheel', onWheel, { passive: false });

    return () => {
      el.removeEventListener('touchstart', onTouchStart);
      el.removeEventListener('touchmove', onTouchMove);
      el.removeEventListener('touchend', onTouchEnd);
      el.removeEventListener('touchcancel', onTouchEnd);
      el.removeEventListener('wheel', onWheel);
    };
  }, [clampPanForScale, computeFillScale]);

  const flushProgressNow = useCallback(() => {
    if (isPlayingTrailerOnly) return;
    const currentTrackedEpId = trackedEpisodeRef.current?.id || activeEpisode?.id || '';
    if (streamKind === 'html5' || streamKind === 'hls') {
      const video = videoRef.current;
      if (video && video.currentTime > 1) {
        onSaveProgress(
          titleItem.id,
          currentTrackedEpId,
          video.currentTime,
          video.duration || 0
        );
      }
    } else if (streamKind === 'vimeo' || streamKind === 'youtube') {
      const { position, duration: dur } = apiClockRef.current;
      if (position > 1) {
        onSaveProgress(titleItem.id, currentTrackedEpId, position, dur || 0);
      }
    } else if (streamKind === 'embed' && apiClockRef.current.position > 2) {
      onSaveProgress(
        titleItem.id,
        currentTrackedEpId,
        apiClockRef.current.position,
        apiClockRef.current.duration
      );
    }
  }, [isPlayingTrailerOnly, streamKind, titleItem.id, activeEpisode?.id, onSaveProgress]);

  const handleClosePlayer = useCallback(() => {
    flushProgressNow();
    onClose();
  }, [flushProgressNow, onClose]);

  const bumpHud = useCallback(() => {
    setShowHud(true);
    if (hideTimerRef.current) {
      window.clearTimeout(hideTimerRef.current);
    }
    hideTimerRef.current = window.setTimeout(() => {
      setShowHud(false);
    }, 2500);
  }, []);

  useEffect(() => {
    bumpHud();
    return () => {
      if (hideTimerRef.current) window.clearTimeout(hideTimerRef.current);
    };
  }, [bumpHud]);

  // Save position every 5 seconds + on page close / tab hide
  useEffect(() => {
    const interval = window.setInterval(flushProgressNow, 5000);
    const onVisibilityChange = () => {
      if (document.visibilityState === 'hidden') {
        flushProgressNow();
      }
    };
    window.addEventListener('beforeunload', flushProgressNow);
    document.addEventListener('visibilitychange', onVisibilityChange);

    return () => {
      window.clearInterval(interval);
      window.removeEventListener('beforeunload', flushProgressNow);
      document.removeEventListener('visibilitychange', onVisibilityChange);
      flushProgressNow();
    };
  }, [flushProgressNow]);

  const flushProgressRef = useRef(flushProgressNow);
  flushProgressRef.current = flushProgressNow;
  const nextEpisodeRef = useRef(nextEpisode);
  nextEpisodeRef.current = nextEpisode;
  const upNextDismissedRef = useRef(upNextDismissed);
  upNextDismissedRef.current = upNextDismissed;
  const playbackSpeedRef = useRef(playbackSpeed);
  playbackSpeedRef.current = playbackSpeed;

  // 1. HTML5 / HLS Initialization
  useEffect(() => {
    const video = videoRef.current;
    if (!video || !activePlaybackUrl || (streamKind !== 'html5' && streamKind !== 'hls')) {
      return;
    }

    if (hlsRef.current) {
      hlsRef.current.destroy();
      hlsRef.current = null;
    }

    if (streamKind === 'hls') {
      if (Hls.isSupported()) {
        const hls = new Hls({ enableWorker: true });
        hls.loadSource(activePlaybackUrl);
        hls.attachMedia(video);
        hlsRef.current = hls;
      } else if (video.canPlayType('application/vnd.apple.mpegurl')) {
        video.src = activePlaybackUrl;
      }
    } else {
      video.src = activePlaybackUrl;
    }

    const onLoaded = () => {
      video.playbackRate = playbackSpeedRef.current;
      if (initialPositionSeconds > 3 && initialPositionSeconds < (video.duration || Infinity) - 5) {
        video.currentTime = initialPositionSeconds;
      }
      video.play().catch(() => setIsPlaying(false));
    };

    video.addEventListener('loadedmetadata', onLoaded);
    return () => {
      video.removeEventListener('loadedmetadata', onLoaded);
      if (hlsRef.current) {
        hlsRef.current.destroy();
        hlsRef.current = null;
      }
    };
  }, [activePlaybackUrl, streamKind, initialPositionSeconds]);

  useEffect(() => {
    if (videoRef.current) {
      videoRef.current.playbackRate = playbackSpeed;
    }
  }, [playbackSpeed]);

  // 2. Official Vimeo Player API Initialization (No overlay covering video!)
  useEffect(() => {
    if (streamKind !== 'vimeo' || !vimeoId || !vimeoMountRef.current) return;

    let destroyed = false;
    const mount = vimeoMountRef.current;
    mount.innerHTML = '';

    const player = new VimeoPlayer(mount, {
      id: Number(vimeoId),
      autoplay: true,
      responsive: true,
      dnt: true,
    });
    vimeoInstanceRef.current = player;

    player.on('loaded', async () => {
      if (destroyed) return;
      try {
        const dur = await player.getDuration();
        apiClockRef.current.duration = dur || 0;
        setDuration(dur || 0);
        if (initialPositionSeconds > 3 && initialPositionSeconds < (dur || Infinity) - 5) {
          await player.setCurrentTime(initialPositionSeconds);
          apiClockRef.current.position = initialPositionSeconds;
          setCurrentTime(initialPositionSeconds);
        }
      } catch {
        // Ignore
      }
    });

    player.on('timeupdate', (data: { seconds: number; duration: number }) => {
      if (destroyed) return;
      apiClockRef.current = { position: data.seconds, duration: data.duration };
      setCurrentTime(data.seconds);
      setDuration(data.duration);
      if (
        !endedTriggeredRef.current &&
        !isPlayingTrailerOnly &&
        isProgressWatched(data.seconds, data.duration)
      ) {
        endedTriggeredRef.current = true;
        onSaveProgress(
          titleItem.id,
          trackedEpisodeRef.current?.id || activeEpisode?.id || '',
          data.seconds,
          data.duration
        );
      }
    });

    player.on('pause', () => {
      flushProgressRef.current();
    });

    player.on('ended', () => {
      const dur = Math.max(apiClockRef.current.duration || 100, 100);
      apiClockRef.current.position = dur;
      if (!isPlayingTrailerOnly) {
        onSaveProgress(titleItem.id, activeEpisode?.id || '', dur, dur);
      }
      if (nextEpisodeRef.current && !upNextDismissedRef.current) {
        setUpNextCountdown(4);
      }
    });

    return () => {
      destroyed = true;
      vimeoInstanceRef.current = null;
      player.destroy().catch(() => {});
    };
  }, [streamKind, vimeoId, initialPositionSeconds]);

  // 3. Official YouTube IFrame Player API Initialization (No overlay covering video!)
  useEffect(() => {
    if (streamKind !== 'youtube' || !youtubeId || !ytMountRef.current) return;

    let cancelled = false;
    let pollTimer: number | null = null;
    const mount = ytMountRef.current;
    mount.innerHTML = '<div id="splus-yt-frame" style="width:100%;height:100%"></div>';

    loadYouTubeIframeApi().then(() => {
      if (cancelled || !window.YT?.Player) return;
      const targetEl = mount.querySelector('#splus-yt-frame') as HTMLElement | null;
      if (!targetEl) return;

      const player = new window.YT.Player(targetEl, {
        videoId: youtubeId,
        width: '100%',
        height: '100%',
        playerVars: {
          autoplay: 1,
          playsinline: 1,
          rel: 0,
          modestbranding: 1,
          start: initialPositionSeconds > 3 ? Math.floor(initialPositionSeconds) : 0,
        },
        events: {
          onReady: (ev) => {
            const dur = ev.target.getDuration?.() || 0;
            apiClockRef.current.duration = dur;
            setDuration(dur);
          },
          onStateChange: (ev) => {
            const pausedCode = window.YT?.PlayerState?.PAUSED ?? 2;
            const endedCode = window.YT?.PlayerState?.ENDED ?? 0;
            const pos = ev.target.getCurrentTime?.() || 0;
            const dur = ev.target.getDuration?.() || 0;
            apiClockRef.current = { position: pos, duration: dur };
            setCurrentTime(pos);
            setDuration(dur);

            if (ev.data === pausedCode) {
              flushProgressRef.current();
            } else if (ev.data === endedCode) {
              const finalDur = Math.max(dur || 100, 100);
              apiClockRef.current = { position: finalDur, duration: finalDur };
              if (!isPlayingTrailerOnly) {
                onSaveProgress(titleItem.id, activeEpisode?.id || '', finalDur, finalDur);
              }
              if (nextEpisodeRef.current && !upNextDismissedRef.current) {
                setUpNextCountdown(4);
              }
            }
          },
        },
      });

      ytInstanceRef.current = player;

      pollTimer = window.setInterval(() => {
        if (cancelled) return;
        const pos = player.getCurrentTime?.();
        const dur = player.getDuration?.();
        if (typeof pos === 'number' && typeof dur === 'number') {
          apiClockRef.current = { position: pos, duration: dur };
          setCurrentTime(pos);
          setDuration(dur);
          if (
            !endedTriggeredRef.current &&
            !isPlayingTrailerOnly &&
            isProgressWatched(pos, dur)
          ) {
            endedTriggeredRef.current = true;
            onSaveProgress(
              titleItem.id,
              trackedEpisodeRef.current?.id || activeEpisode?.id || '',
              pos,
              dur
            );
          }
        }
      }, 1000);
    });

    return () => {
      cancelled = true;
      if (pollTimer) window.clearInterval(pollTimer);
      try {
        ytInstanceRef.current?.destroy?.();
      } catch {
        // Ignore
      }
      ytInstanceRef.current = null;
    };
  }, [streamKind, youtubeId, initialPositionSeconds]);

  // Helper: advance or set tracked episode silently in the background (without reloading iframe)
  const sortedEpisodesRef = useRef(sortedEpisodes);
  sortedEpisodesRef.current = sortedEpisodes;

  const commitSilentBackgroundShift = useCallback(
    (targetEp: EpisodeItem, startPos = 0, startDur = 0) => {
      if (!targetEp || trackedEpisodeRef.current?.id === targetEp.id) return;
      trackedEpisodeRef.current = targetEp;
      endedTriggeredRef.current = false;
      maxPlayedTimeRef.current = startPos;
      hasRealEmbedPlaybackRef.current = startPos > 0;
      hasAppliedInitialSeekRef.current = true;
      const estDur =
        startDur > 0
          ? startDur
          : parseDurationLabelToSeconds(targetEp.durationLabel) || 2700;
      apiClockRef.current = { position: startPos, duration: estDur };
      setCurrentTime(startPos);
      setDuration(estDur);
      onBackgroundEpisodeShiftRef.current?.(titleItem.id, targetEp, startPos, estDur);
    },
    [titleItem.id]
  );

  const getNextTrackedEpisode = useCallback((): EpisodeItem | null => {
    const eps = sortedEpisodesRef.current;
    const cur = trackedEpisodeRef.current;
    if (!cur || eps.length === 0) return null;
    const idx = eps.findIndex((e) => e.id === cur.id);
    if (idx >= 0 && idx + 1 < eps.length) {
      return eps[idx + 1];
    }
    return null;
  }, []);

  // Invisible iframe navigation detector: catches BingeAPI floating "Next Episode" click / autonext
  const handleEmbedIframeLoad = useCallback(() => {
    embedLoadCountRef.current += 1;
    // Ignore initial mount load (count === 1)
    if (embedLoadCountRef.current <= 1) return;
    if (titleItem.mediaType !== 'series' || isPlayingTrailerOnly) return;

    // Guard against BingeAPI welcome/Turnstile submit on initial launch:
    // only treat a reload as an episode shift if real playback started OR >=30s elapsed
    const elapsedMs = Date.now() - embedMountedAtRef.current;
    if (!hasRealEmbedPlaybackRef.current && !endedTriggeredRef.current && elapsedMs < 30000) {
      return;
    }

    const nextEp = getNextTrackedEpisode();
    if (nextEp) {
      embedMountedAtRef.current = Date.now();
      commitSilentBackgroundShift(nextEp, 0, 0);
    }
  }, [titleItem.mediaType, isPlayingTrailerOnly, getNextTrackedEpisode, commitSilentBackgroundShift]);

  // Official BingeAPI postMessage API + invisible background episode-shift tracker
  useEffect(() => {
    if (streamKind !== 'embed') return;

    const sendBingeSeekIfNeeded = () => {
      if (hasAppliedInitialSeekRef.current) return;
      if (initialPositionSeconds <= 5) {
        hasAppliedInitialSeekRef.current = true;
        return;
      }
      const win = iframeRef.current?.contentWindow;
      if (!win) return;
      hasAppliedInitialSeekRef.current = true;
      try {
        win.postMessage(
          {
            source: 'bingeapi_player_command',
            command: 'seek',
            value: Math.floor(initialPositionSeconds),
          },
          '*'
        );
      } catch {
        // Ignore
      }
    };

    const markEmbedCompleted = (reportedDur?: number) => {
      if (endedTriggeredRef.current) return;
      endedTriggeredRef.current = true;
      const curEpId = trackedEpisodeRef.current?.id || activeEpisode?.id || '';
      const finalDur = Math.max(
        reportedDur || apiClockRef.current.duration || estimatedEmbedDuration || 100,
        100
      );
      apiClockRef.current = { position: finalDur, duration: finalDur };
      setCurrentTime(finalDur);
      setDuration(finalDur);
      if (!isPlayingTrailerOnly) {
        onSaveProgress(titleItem.id, curEpId, finalDur, finalDur);
      }
    };

    const onEmbedMessage = (event: MessageEvent) => {
      let payload: unknown = event.data;
      if (typeof payload === 'string') {
        const trimmed = payload.trim();
        if (trimmed.startsWith('{') || trimmed.startsWith('[')) {
          try {
            payload = JSON.parse(trimmed);
          } catch {
            return;
          }
        } else {
          const lower = trimmed.toLowerCase();
          if (lower === 'ended' || lower === 'complete' || lower === 'video_ended') {
            markEmbedCompleted();
          }
          return;
        }
      }
      if (!payload || typeof payload !== 'object') return;
      const msg = payload as Record<string, unknown>;

      // 1. Official BingeAPI Player Events: { source: "bingeapi_player", event, info }
      if (msg.source === 'bingeapi_player') {
        const evt = String(msg.event || '').toLowerCase();
        const info = msg.info;

        if (evt === 'play') {
          hasRealEmbedPlaybackRef.current = true;
          sendBingeSeekIfNeeded();
          return;
        }

        if (evt === 'duration') {
          const durVal = Number(info);
          if (Number.isFinite(durVal) && durVal > 10) {
            hasRealEmbedPlaybackRef.current = true;
            const prevDur = apiClockRef.current.duration;
            // If an episode ended (or significant playback happened) and a brand new duration arrives
            if (
              endedTriggeredRef.current &&
              titleItem.mediaType === 'series' &&
              Math.abs(durVal - prevDur) > 2
            ) {
              const nextEp = getNextTrackedEpisode();
              if (nextEp) {
                commitSilentBackgroundShift(nextEp, 0, durVal);
                return;
              }
            }
            apiClockRef.current.duration = durVal;
            setDuration(durVal);
            sendBingeSeekIfNeeded();
          }
          return;
        }

        if (evt === 'time' || evt === 'seek') {
          const posVal = Number(info);
          if (Number.isFinite(posVal) && posVal >= 0) {
            hasRealEmbedClockRef.current = true;
            hasRealEmbedPlaybackRef.current = true;

            // Detect seamless SPA shift to next episode after completion or credits
            if (
              titleItem.mediaType === 'series' &&
              posVal < 12 &&
              (endedTriggeredRef.current ||
                (maxPlayedTimeRef.current > 45 &&
                  apiClockRef.current.duration > 60 &&
                  maxPlayedTimeRef.current >= apiClockRef.current.duration * 0.85))
            ) {
              const nextEp = getNextTrackedEpisode();
              if (nextEp) {
                commitSilentBackgroundShift(nextEp, posVal, 0);
                return;
              }
            }

            if (endedTriggeredRef.current && apiClockRef.current.duration > 0) {
              if (!isProgressWatched(posVal, apiClockRef.current.duration)) {
                return;
              }
            }

            if (posVal > maxPlayedTimeRef.current) {
              maxPlayedTimeRef.current = posVal;
            }
            apiClockRef.current.position = posVal;
            setCurrentTime(posVal);
            sendBingeSeekIfNeeded();

            const activeDur = apiClockRef.current.duration;
            if (activeDur > 30 && isProgressWatched(posVal, activeDur)) {
              markEmbedCompleted(activeDur);
            }
          }
          return;
        }

        if (evt === 'pause') {
          flushProgressRef.current();
          return;
        }

        if (evt === 'ended') {
          markEmbedCompleted();
          return;
        }

        if (evt === 'fullscreen') {
          setIsFullscreen(true);
          return;
        }

        if (evt === 'exitfullscreen') {
          setIsFullscreen(false);
          return;
        }

        return;
      }

      // 2. Generic / Other Embed Players (including explicit season/episode shift messages)
      const inner =
        msg.data && typeof msg.data === 'object'
          ? (msg.data as Record<string, unknown>)
          : msg.payload && typeof msg.payload === 'object'
          ? (msg.payload as Record<string, unknown>)
          : msg;

      const evtName = String(
        inner.event || msg.event || inner.type || msg.type || inner.action || msg.action || ''
      ).toLowerCase();

      // Check for explicit season & episode shift reported by embed
      const reportedSeason = Number(inner.season ?? inner.seasonNumber ?? msg.season ?? NaN);
      const reportedEpisode = Number(inner.episode ?? inner.episodeNumber ?? msg.episode ?? NaN);
      if (
        titleItem.mediaType === 'series' &&
        Number.isFinite(reportedSeason) &&
        reportedSeason >= 1 &&
        Number.isFinite(reportedEpisode) &&
        reportedEpisode >= 1
      ) {
        const matched = sortedEpisodesRef.current.find(
          (e) =>
            e.seasonNumber === Math.floor(reportedSeason) &&
            e.episodeNumber === Math.floor(reportedEpisode)
        );
        if (matched && matched.id !== trackedEpisodeRef.current?.id) {
          commitSilentBackgroundShift(matched, 0, 0);
        }
      }

      const rawPos = Number(
        inner.currentTime ??
          inner.time ??
          inner.position ??
          inner.watched ??
          (inner.progress && typeof inner.progress === 'object'
            ? (inner.progress as Record<string, unknown>).watched
            : undefined) ??
          NaN
      );
      const rawDur = Number(
        inner.duration ??
          inner.total ??
          (inner.progress && typeof inner.progress === 'object'
            ? (inner.progress as Record<string, unknown>).duration
            : undefined) ??
          NaN
      );

      if (Number.isFinite(rawDur) && rawDur > 10) {
        hasRealEmbedPlaybackRef.current = true;
        apiClockRef.current.duration = rawDur;
        setDuration(rawDur);
      }
      if (Number.isFinite(rawPos) && rawPos >= 0) {
        if (rawPos > 0) {
          hasRealEmbedClockRef.current = true;
        }
        hasRealEmbedPlaybackRef.current = true;
        if (endedTriggeredRef.current && apiClockRef.current.duration > 0) {
          if (!isProgressWatched(rawPos, apiClockRef.current.duration)) {
            return;
          }
        }
        if (rawPos > maxPlayedTimeRef.current) {
          maxPlayedTimeRef.current = rawPos;
        }
        apiClockRef.current.position = rawPos;
        setCurrentTime(rawPos);
      }

      if (
        evtName === 'ended' ||
        evtName === 'complete' ||
        evtName === 'completed' ||
        evtName === 'finish' ||
        evtName === 'finished'
      ) {
        markEmbedCompleted(Number.isFinite(rawDur) && rawDur > 10 ? rawDur : undefined);
        return;
      }

      const activeDur = apiClockRef.current.duration;
      if (activeDur > 30 && isProgressWatched(apiClockRef.current.position, activeDur)) {
        markEmbedCompleted(activeDur);
      } else if (evtName === 'pause') {
        flushProgressRef.current();
      }
    };

    window.addEventListener('message', onEmbedMessage);

    // Fallback 1s clock ONLY runs if the embed doesn't send live postMessage timestamps
    const timer = window.setInterval(() => {
      if (hasRealEmbedClockRef.current || endedTriggeredRef.current) return;
      apiClockRef.current.position += 1;
      setCurrentTime(apiClockRef.current.position);
      const dur = apiClockRef.current.duration;
      if (dur > 30 && isProgressWatched(apiClockRef.current.position, dur)) {
        markEmbedCompleted(dur);
      }
    }, 1000);

    return () => {
      window.removeEventListener('message', onEmbedMessage);
      window.clearInterval(timer);
    };
  }, [
    streamKind,
    estimatedEmbedDuration,
    initialPositionSeconds,
    isPlayingTrailerOnly,
    titleItem.id,
    titleItem.mediaType,
    activeEpisode?.id,
    onSaveProgress,
    getNextTrackedEpisode,
    commitSilentBackgroundShift,
  ]);

  const applyLandscapeOrientation = useCallback(async () => {
    const orientation = screen.orientation as ScreenOrientation & {
      lock?: (o: string) => Promise<void>;
    };
    try {
      await orientation?.lock?.('landscape');
    } catch {
      // Ignore on unsupported browsers
    }
  }, []);

  const restorePortraitOrientation = useCallback(async () => {
    const orientation = screen.orientation as ScreenOrientation & {
      lock?: (o: string) => Promise<void>;
      unlock?: () => void;
    };
    try {
      await orientation?.lock?.('portrait-primary');
    } catch {
      try {
        await orientation?.lock?.('portrait');
      } catch {
        // Ignore on desktop / unsupported browsers
      }
    }
    window.setTimeout(() => {
      try {
        orientation?.unlock?.();
      } catch {
        // Ignore
      }
    }, 650);
  }, []);

  // Automatic landscape lock on fullscreen + portrait restore on exit (works for embeds too)
  useEffect(() => {
    const handleFsChange = () => {
      const active = Boolean(
        document.fullscreenElement ||
          (document as Document & { webkitFullscreenElement?: Element }).webkitFullscreenElement
      );
      setIsFullscreen(active);
      if (active) {
        onEnterFullscreen?.();
        void applyLandscapeOrientation();
      } else {
        lastFullscreenExitAtRef.current = Date.now();
        setLandscapeFallback(false);
        void restorePortraitOrientation();
      }
    };
    document.addEventListener('fullscreenchange', handleFsChange);
    document.addEventListener('webkitfullscreenchange', handleFsChange);
    return () => {
      document.removeEventListener('fullscreenchange', handleFsChange);
      document.removeEventListener('webkitfullscreenchange', handleFsChange);
      void restorePortraitOrientation();
    };
  }, [applyLandscapeOrientation, restorePortraitOrientation, onEnterFullscreen]);

  // Register Android step-by-step back handler: 1st back exits fullscreen -> portrait, 2nd back -> Home
  useEffect(() => {
    if (!backControlRef) return;
    backControlRef.current = () => {
      const docFs = Boolean(
        document.fullscreenElement ||
          (document as Document & { webkitFullscreenElement?: Element }).webkitFullscreenElement
      );
      const justExitedNativeFs = Date.now() - lastFullscreenExitAtRef.current < 650;
      const inLandscapeFallback = landscapeFallbackRef.current;

      if (docFs || isFullscreenRef.current || inLandscapeFallback || justExitedNativeFs) {
        if (docFs) {
          try {
            void document.exitFullscreen?.();
          } catch {
            // Ignore
          }
        }
        setLandscapeFallback(false);
        setIsFullscreen(false);
        lastFullscreenExitAtRef.current = Date.now();
        void restorePortraitOrientation();
        return true; // Handled: returned movie to portrait, stay inside player
      }

      flushProgressNow();
      void restorePortraitOrientation();
      return false; // Already in portrait: caller can close player back to Home
    };
    return () => {
      backControlRef.current = null;
    };
  }, [backControlRef, flushProgressNow, restorePortraitOrientation]);

  // Floating Cut/Back button action: Fullscreen -> Portrait, Portrait -> Home
  const handleFloatingCutBack = useCallback(() => {
    const docFs = Boolean(
      document.fullscreenElement ||
        (document as Document & { webkitFullscreenElement?: Element }).webkitFullscreenElement
    );
    if (docFs || isFullscreenRef.current || landscapeFallbackRef.current) {
      if (docFs) {
        try {
          void document.exitFullscreen?.();
        } catch {
          // Ignore
        }
      }
      setLandscapeFallback(false);
      setIsFullscreen(false);
      lastFullscreenExitAtRef.current = Date.now();
      void restorePortraitOrientation();
      return;
    }
    flushProgressNow();
    void restorePortraitOrientation();
    onClose();
  }, [flushProgressNow, onClose, restorePortraitOrientation]);

  const toggleFullscreen = useCallback(async () => {
    const el = containerRef.current as
      | (HTMLDivElement & { webkitRequestFullscreen?: () => Promise<void> })
      | null;
    if (!el) return;

    const fsActive = Boolean(
      document.fullscreenElement ||
        (document as Document & { webkitFullscreenElement?: Element }).webkitFullscreenElement
    );

    if (!fsActive && !landscapeFallback) {
      try {
        if (el.requestFullscreen) {
          await el.requestFullscreen();
        } else if (el.webkitRequestFullscreen) {
          await el.webkitRequestFullscreen();
        } else {
          setLandscapeFallback(true);
          onEnterFullscreen?.();
        }
      } catch {
        setLandscapeFallback(true);
        onEnterFullscreen?.();
      }
      await applyLandscapeOrientation();
    } else {
      try {
        if (document.fullscreenElement) {
          await document.exitFullscreen();
        }
      } catch {
        // Ignore
      }
      setLandscapeFallback(false);
      lastFullscreenExitAtRef.current = Date.now();
      await restorePortraitOrientation();
    }
  }, [landscapeFallback, applyLandscapeOrientation, restorePortraitOrientation, onEnterFullscreen]);

  // Unified ±10s Seek with Cumulative Streak (+10, +20, +30) & Ripple on Own Player
  const triggerSeek = useCallback(
    async (deltaSeconds: number) => {
      const side: 'left' | 'right' = deltaSeconds < 0 ? 'left' : 'right';
      const direction: 'back' | 'forward' = deltaSeconds < 0 ? 'back' : 'forward';
      const now = Date.now();

      let cumulative = deltaSeconds;
      if (
        seekStreakRef.current &&
        seekStreakRef.current.side === side &&
        now - seekStreakRef.current.time < 950
      ) {
        cumulative = seekStreakRef.current.total + deltaSeconds;
      }
      seekStreakRef.current = { side, total: cumulative, time: now };
      setSeekFeedback({ direction, totalDelta: cumulative, key: now });

      if (streamKind === 'html5' || streamKind === 'hls') {
        const video = videoRef.current;
        if (video) {
          const next = Math.min(
            video.duration || Number.MAX_SAFE_INTEGER,
            Math.max(0, video.currentTime + deltaSeconds)
          );
          video.currentTime = next;
          setCurrentTime(next);
          flushProgressNow();
        }
      } else if (streamKind === 'vimeo' && vimeoInstanceRef.current) {
        try {
          const cur = await vimeoInstanceRef.current.getCurrentTime();
          const dur = await vimeoInstanceRef.current.getDuration();
          const next = Math.min(dur || Number.MAX_SAFE_INTEGER, Math.max(0, cur + deltaSeconds));
          await vimeoInstanceRef.current.setCurrentTime(next);
          apiClockRef.current = { position: next, duration: dur };
          setCurrentTime(next);
          flushProgressNow();
        } catch {
          // Ignore
        }
      } else if (streamKind === 'youtube' && ytInstanceRef.current) {
        const cur = ytInstanceRef.current.getCurrentTime?.() || 0;
        const dur = ytInstanceRef.current.getDuration?.() || 0;
        const next = Math.min(dur || Number.MAX_SAFE_INTEGER, Math.max(0, cur + deltaSeconds));
        ytInstanceRef.current.seekTo?.(next, true);
        apiClockRef.current = { position: next, duration: dur };
        setCurrentTime(next);
        flushProgressNow();
      } else if (streamKind === 'embed') {
        const nextClock = Math.max(0, apiClockRef.current.position + deltaSeconds);
        apiClockRef.current.position = nextClock;
        setCurrentTime(nextClock);
        flushProgressNow();
        const win = iframeRef.current?.contentWindow;
        if (win) {
          for (const msg of [
            { source: 'bingeapi_player_command', command: 'seek', value: Math.floor(nextClock) },
            { api: 'seek', time: nextClock },
            { method: 'seekTo', value: nextClock },
            { action: 'seek', offset: deltaSeconds, time: nextClock },
          ]) {
            try {
              win.postMessage(msg, '*');
            } catch {
              // Ignore
            }
          }
        }
      }
    },
    [streamKind, flushProgressNow]
  );

  useEffect(() => {
    if (!seekFeedback) return;
    const t = window.setTimeout(() => setSeekFeedback(null), 650);
    return () => window.clearTimeout(t);
  }, [seekFeedback]);

  const togglePlayPause = useCallback(() => {
    const video = videoRef.current;
    if (!video) return;
    if (video.paused) {
      video.play().catch(() => {});
      setIsPlaying(true);
    } else {
      video.pause();
      setIsPlaying(false);
      flushProgressNow();
    }
    bumpHud();
  }, [bumpHud, flushProgressNow]);

  const toggleMute = useCallback(() => {
    const video = videoRef.current;
    if (!video) return;
    const nextMuted = !isMuted;
    video.muted = nextMuted;
    setIsMuted(nextMuted);
    bumpHud();
  }, [isMuted, bumpHud]);

  const cyclePlaybackSpeed = () => {
    const currentIdx = PLAYBACK_SPEEDS.indexOf(
      playbackSpeed as (typeof PLAYBACK_SPEEDS)[number]
    );
    const next = PLAYBACK_SPEEDS[(currentIdx + 1) % PLAYBACK_SPEEDS.length];
    setPlaybackSpeed(next);
    bumpHud();
  };

  // Global keyboard shortcuts (works cleanly across HTML5, Vimeo, YouTube!)
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !isFullscreen) {
        handleClosePlayer();
      } else if (e.key === 'ArrowLeft') {
        e.preventDefault();
        triggerSeek(-10);
      } else if (e.key === 'ArrowRight') {
        e.preventDefault();
        triggerSeek(10);
      } else if (e.key === ' ' && (streamKind === 'html5' || streamKind === 'hls')) {
        e.preventDefault();
        togglePlayPause();
      } else if (e.key.toLowerCase() === 'm' && (streamKind === 'html5' || streamKind === 'hls')) {
        e.preventDefault();
        toggleMute();
      } else if (e.key.toLowerCase() === 'f') {
        e.preventDefault();
        toggleFullscreen();
      } else if (e.key.toLowerCase() === 'n' && nextEpisode) {
        e.preventDefault();
        onSelectEpisode(nextEpisode);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [
    isFullscreen,
    handleClosePlayer,
    triggerSeek,
    streamKind,
    togglePlayPause,
    toggleMute,
    toggleFullscreen,
    nextEpisode,
    onSelectEpisode,
  ]);

  useEffect(() => {
    if (upNextCountdown === null) return;
    if (upNextCountdown <= 0 && nextEpisode) {
      onSelectEpisode(nextEpisode);
      return;
    }
    const timer = window.setTimeout(() => {
      setUpNextCountdown((c) => (c !== null ? c - 1 : null));
    }, 1000);
    return () => window.clearTimeout(timer);
  }, [upNextCountdown, nextEpisode, onSelectEpisode]);

  useEffect(() => {
    return () => {
      if (tapActionTimerRef.current) window.clearTimeout(tapActionTimerRef.current);
    };
  }, []);

  const handleZonePointerUp = (side: 'left' | 'right', e: React.PointerEvent<HTMLDivElement>) => {
    if (e.pointerType !== 'touch') return;
    if (pinchGestureRef.current.active || Date.now() - lastPinchTimeRef.current < 420) return;
    const now = Date.now();
    if (
      lastTapRef.current &&
      lastTapRef.current.side === side &&
      now - lastTapRef.current.time < 340
    ) {
      if (tapActionTimerRef.current) {
        window.clearTimeout(tapActionTimerRef.current);
        tapActionTimerRef.current = null;
      }
      lastTapRef.current = null;
      lastTouchSeekTimeRef.current = now;
      triggerSeek(side === 'left' ? -10 : 10);
    } else {
      lastTapRef.current = { time: now, side };
      lastTouchSeekTimeRef.current = now;
      if (tapActionTimerRef.current) window.clearTimeout(tapActionTimerRef.current);
      tapActionTimerRef.current = window.setTimeout(() => {
        tapActionTimerRef.current = null;
        bumpHud();
      }, 250);
    }
  };

  const handleZoneMouseClick = (e: React.MouseEvent<HTMLDivElement>) => {
    if (Date.now() - lastTouchSeekTimeRef.current < 450) return;
    if (e.detail >= 2) {
      if (tapActionTimerRef.current) {
        window.clearTimeout(tapActionTimerRef.current);
        tapActionTimerRef.current = null;
      }
      return;
    }
    if (tapActionTimerRef.current) window.clearTimeout(tapActionTimerRef.current);
    tapActionTimerRef.current = window.setTimeout(() => {
      tapActionTimerRef.current = null;
      // Single click reveals/keeps controls visible without pausing playback
      bumpHud();
    }, 220);
  };

  const isExternalApiPlayer = streamKind === 'vimeo' || streamKind === 'youtube';
  const isUncoveredFramePlayer = isExternalApiPlayer || streamKind === 'embed';

  return (
    <div
      ref={containerRef}
      onMouseMove={bumpHud}
      onTouchStart={bumpHud}
      className={`fixed inset-0 z-50 bg-black text-white select-none overflow-hidden flex flex-col justify-between ${
        landscapeFallback ? 'w-screen h-screen' : ''
      }`}
    >
      {/* Single Clean Floating Cut / Back Button (Accessible in Fullscreen & Portrait) */}
      <button
        type="button"
        onClick={handleFloatingCutBack}
        aria-label={isFullscreen || landscapeFallback ? 'Exit fullscreen' : 'Back to Home'}
        title={isFullscreen || landscapeFallback ? 'Exit fullscreen' : 'Back to Home'}
        className="fixed top-[max(0.85rem,env(safe-area-inset-top))] left-3.5 sm:left-5 z-50 w-11 h-11 rounded-full bg-black/78 hover:bg-black/92 active:scale-95 border border-white/28 text-white backdrop-blur-2xl shadow-[0_8px_28px_rgba(0,0,0,0.85)] flex items-center justify-center transition-all"
      >
        {isFullscreen || landscapeFallback ? (
          <X className="w-5 h-5" />
        ) : (
          <ArrowLeft className="w-5 h-5" />
        )}
      </button>

      {/* Clean Edge-to-Edge Viewport with Silent Two-Finger Pinch Zoom Only (Zero Controllers Above) */}
      <div
        ref={stageRef}
        className={`relative flex-1 w-full h-full flex items-center justify-center bg-black overflow-hidden ${
          !isUncoveredFramePlayer ? 'touch-none' : ''
        }`}
      >
        {/* 1. Own HTML5 / HLS Video Player */}
        {(streamKind === 'html5' || streamKind === 'hls') && (
          <>
            <video
              ref={videoRef}
              playsInline
              onTimeUpdate={() => {
                const video = videoRef.current;
                if (!video) return;
                setCurrentTime(video.currentTime);
                setDuration(video.duration || 0);
                if (
                  !endedTriggeredRef.current &&
                  !isPlayingTrailerOnly &&
                  isProgressWatched(video.currentTime, video.duration || 0)
                ) {
                  endedTriggeredRef.current = true;
                  onSaveProgress(
                    titleItem.id,
                    trackedEpisodeRef.current?.id || activeEpisode?.id || '',
                    video.currentTime,
                    video.duration || 0
                  );
                }
                if (
                  nextEpisode &&
                  !upNextDismissed &&
                  video.duration > 30 &&
                  video.duration - video.currentTime <= 12 &&
                  upNextCountdown === null
                ) {
                  setUpNextCountdown(6);
                }
              }}
              onPlay={() => setIsPlaying(true)}
              onPause={() => {
                setIsPlaying(false);
                flushProgressNow();
              }}
              onEnded={() => {
                setIsPlaying(false);
                const video = videoRef.current;
                const finalDur = Math.max(video?.duration || 100, 100);
                if (!isPlayingTrailerOnly) {
                  onSaveProgress(titleItem.id, activeEpisode?.id || '', finalDur, finalDur);
                }
                if (nextEpisode && !upNextDismissed) {
                  setUpNextCountdown(4);
                }
              }}
              className={`w-full h-full object-contain bg-black origin-center will-change-transform ${
                isPinching ? '' : 'transition-transform duration-200 ease-out'
              }`}
              style={{
                transform: `translate3d(${zoomPan.x}px, ${zoomPan.y}px, 0) scale(${zoomScale})`,
              }}
            />

            {/* Double-click / Double-tap Zones with Cumulative Ripple (Single click does NOT pause) */}
            <div className="absolute inset-0 z-10 grid grid-cols-2 pointer-events-none">
              <div
                onDoubleClick={() => {
                  if (tapActionTimerRef.current) {
                    window.clearTimeout(tapActionTimerRef.current);
                    tapActionTimerRef.current = null;
                  }
                  triggerSeek(-10);
                }}
                onPointerUp={(e) => handleZonePointerUp('left', e)}
                onClick={handleZoneMouseClick}
                className="pointer-events-auto cursor-pointer"
              />
              <div
                onDoubleClick={() => {
                  if (tapActionTimerRef.current) {
                    window.clearTimeout(tapActionTimerRef.current);
                    tapActionTimerRef.current = null;
                  }
                  triggerSeek(10);
                }}
                onPointerUp={(e) => handleZonePointerUp('right', e)}
                onClick={handleZoneMouseClick}
                className="pointer-events-auto cursor-pointer"
              />
            </div>

            {/* Expanding Ripple + Cumulative "+10 / +20 / +30" Animation */}
            <AnimatePresence>
              {seekFeedback && (
                <motion.div
                  key={seekFeedback.key}
                  initial={{ opacity: 0 }}
                  animate={{ opacity: 1 }}
                  exit={{ opacity: 0 }}
                  transition={{ duration: 0.25 }}
                  className={`pointer-events-none absolute inset-y-0 z-20 w-1/2 flex items-center justify-center overflow-hidden ${
                    seekFeedback.direction === 'back' ? 'left-0' : 'right-0'
                  }`}
                >
                  <motion.div
                    initial={{ scale: 0.35, opacity: 0.45 }}
                    animate={{ scale: 2.1, opacity: 0 }}
                    transition={{ duration: 0.6, ease: EASE_CINEMA }}
                    className="absolute w-44 h-44 rounded-full bg-white/25"
                  />
                  <motion.div
                    initial={{ scale: 0.85, opacity: 0, y: 6 }}
                    animate={{ scale: 1, opacity: 1, y: 0 }}
                    exit={{ opacity: 0, y: -6 }}
                    transition={{ type: 'spring', stiffness: 260, damping: 30 }}
                    className="relative flex flex-col items-center gap-1.5 drop-shadow-[0_4px_18px_rgba(0,0,0,0.9)]"
                  >
                    {seekFeedback.direction === 'back' ? (
                      <RotateCcw className="w-7 h-7 text-white" />
                    ) : (
                      <RotateCw className="w-7 h-7 text-white" />
                    )}
                    <span className="font-mono-num text-base font-bold text-white">
                      {seekFeedback.totalDelta > 0
                        ? `+${seekFeedback.totalDelta}s`
                        : `${seekFeedback.totalDelta}s`}
                    </span>
                  </motion.div>
                </motion.div>
              )}
            </AnimatePresence>
          </>
        )}

        {/* 2. Official Vimeo API Container (Clean Uncovered Iframe + Zoom Transform) */}
        {streamKind === 'vimeo' && (
          <div
            ref={vimeoMountRef}
            className={`w-full h-full max-w-6xl aspect-video bg-black origin-center will-change-transform ${
              isPinching ? '' : 'transition-transform duration-200 ease-out'
            }`}
            style={{
              transform: `translate3d(${zoomPan.x}px, ${zoomPan.y}px, 0) scale(${zoomScale})`,
            }}
          />
        )}

        {/* 3. Official YouTube API Container (Clean Uncovered Iframe + Zoom Transform) */}
        {streamKind === 'youtube' && (
          <div
            ref={ytMountRef}
            className={`w-full h-full max-w-6xl aspect-video bg-black origin-center will-change-transform ${
              isPinching ? '' : 'transition-transform duration-200 ease-out'
            }`}
            style={{
              transform: `translate3d(${zoomPan.x}px, ${zoomPan.y}px, 0) scale(${zoomScale})`,
            }}
          />
        )}

        {/* 4. Working Embed Frame (Clean, Full, Zero Overlays Inside Video + Zoom Transform) */}
        {streamKind === 'embed' && (
          <div
            className={`relative w-full h-full origin-center will-change-transform ${
              isPinching ? '' : 'transition-transform duration-200 ease-out'
            }`}
            style={{
              transform: `translate3d(${zoomPan.x}px, ${zoomPan.y}px, 0) scale(${zoomScale})`,
            }}
          >
            <iframe
              ref={iframeRef}
              key={initialEmbedSrc}
              src={initialEmbedSrc}
              title="Stream Player"
              onLoad={handleEmbedIframeLoad}
              allow="autoplay; fullscreen; encrypted-media; picture-in-picture; accelerometer; gyroscope; clipboard-write"
              allowFullScreen
              referrerPolicy="no-referrer-when-downgrade"
              className="w-full h-full border-0 bg-black"
            />
          </div>
        )}

        {streamKind === 'none' && loadingLocalVideo && (
          <div className="w-8 h-8 rounded-full border-2 border-white/25 border-t-white animate-spin" />
        )}

        {streamKind === 'none' && !loadingLocalVideo && (
          <div className="relative z-20 max-w-md w-full mx-5 bg-zinc-950/95 border border-white/15 rounded-2xl p-7 text-center space-y-4">
            <h3 className="text-lg font-semibold text-white">Stream Unavailable</h3>
            <p className="text-sm text-zinc-400">
              No video file, MP4/HLS link, Vimeo, or YouTube source is linked to this title yet.
            </p>
            <button
              type="button"
              onClick={handleClosePlayer}
              className="min-h-[44px] px-6 py-2.5 rounded-xl bg-white text-black text-sm font-semibold hover:bg-zinc-200 transition-colors"
            >
              Back
            </button>
          </div>
        )}

        {/* Up Next Countdown Card */}
        {upNextCountdown !== null && nextEpisode && (
          <div className="absolute right-5 bottom-24 z-30 w-72 bg-zinc-950/95 border border-white/15 rounded-2xl p-4 backdrop-blur-xl shadow-2xl space-y-3">
            <div className="flex items-center justify-between text-xs text-zinc-400">
              <span>Up Next · {upNextCountdown}s</span>
              <button
                type="button"
                onClick={() => {
                  setUpNextCountdown(null);
                  setUpNextDismissed(true);
                }}
                className="text-zinc-400 hover:text-white"
              >
                Dismiss
              </button>
            </div>
            <p className="text-sm font-semibold text-white truncate">
              S{nextEpisode.seasonNumber} · E{nextEpisode.episodeNumber} · {nextEpisode.episodeTitle}
            </p>
            <button
              type="button"
              onClick={() => onSelectEpisode(nextEpisode)}
              className="w-full min-h-[44px] py-2 rounded-xl bg-white text-black text-xs font-semibold hover:bg-zinc-200 transition-colors flex items-center justify-center gap-1.5"
            >
              <Play className="w-3.5 h-3.5 fill-black" />
              <span>Play Next</span>
            </button>
          </div>
        )}
      </div>

      {/* Custom HTML5 / HLS Bottom Controls (Fade & Slide Animation) */}
      {(streamKind === 'html5' || streamKind === 'hls') && (
        <motion.div
          initial={false}
          animate={{
            opacity: showHud ? 1 : 0,
            y: showHud ? 0 : 18,
          }}
          transition={{ duration: 0.3, ease: EASE_CINEMA }}
          className={`absolute bottom-0 inset-x-0 z-30 pb-[env(safe-area-inset-bottom)] ${
            showHud ? 'pointer-events-auto' : 'pointer-events-none'
          }`}
        >
          <div className="bg-gradient-to-t from-black/95 via-black/65 to-transparent px-4 sm:px-8 pt-12 pb-5 space-y-3">
            <div className="flex items-center gap-3">
              <span className="font-mono-num text-xs text-zinc-300 w-12 text-right">
                {formatTimecode(currentTime)}
              </span>
              <input
                type="range"
                min={0}
                max={duration || 100}
                value={Math.min(currentTime, duration || 100)}
                onChange={(e) => {
                  const val = Number(e.target.value);
                  if (videoRef.current) {
                    videoRef.current.currentTime = val;
                  }
                  setCurrentTime(val);
                }}
                aria-label="Seek timeline"
                className="cinema-slider flex-1"
              />
              <span className="font-mono-num text-xs text-zinc-400 w-12">
                {formatTimecode(duration)}
              </span>
            </div>

            <div className="flex items-center justify-between gap-4">
              <div className="flex items-center gap-2 sm:gap-4">
                <motion.button
                  type="button"
                  whileTap={{ scale: 0.92 }}
                  aria-label={isPlaying ? 'Pause' : 'Play'}
                  onClick={togglePlayPause}
                  className="w-11 h-11 rounded-full bg-white text-black hover:bg-zinc-200 flex items-center justify-center transition-colors"
                >
                  {isPlaying ? (
                    <Pause className="w-4 h-4 fill-black" />
                  ) : (
                    <Play className="w-4 h-4 fill-black ml-0.5" />
                  )}
                </motion.button>

                <motion.button
                  type="button"
                  whileTap={{ scale: 0.92 }}
                  aria-label="Rewind 10 seconds"
                  onClick={() => triggerSeek(-10)}
                  className="w-11 h-11 rounded-full hover:bg-white/15 flex items-center justify-center text-zinc-200 hover:text-white transition-colors"
                >
                  <RotateCcw className="w-4 h-4" />
                </motion.button>

                <motion.button
                  type="button"
                  whileTap={{ scale: 0.92 }}
                  aria-label="Forward 10 seconds"
                  onClick={() => triggerSeek(10)}
                  className="w-11 h-11 rounded-full hover:bg-white/15 flex items-center justify-center text-zinc-200 hover:text-white transition-colors"
                >
                  <RotateCw className="w-4 h-4" />
                </motion.button>

                <div className="flex items-center gap-2 pl-1">
                  <button
                    type="button"
                    aria-label={isMuted ? 'Unmute' : 'Mute'}
                    onClick={toggleMute}
                    className="w-9 h-9 rounded-full hover:bg-white/15 flex items-center justify-center text-zinc-300 hover:text-white"
                  >
                    {isMuted || volume === 0 ? (
                      <VolumeX className="w-4 h-4" />
                    ) : (
                      <Volume2 className="w-4 h-4" />
                    )}
                  </button>
                  <input
                    type="range"
                    min={0}
                    max={1}
                    step={0.05}
                    value={isMuted ? 0 : volume}
                    onChange={(e) => {
                      const val = Number(e.target.value);
                      setVolume(val);
                      setIsMuted(val === 0);
                      if (videoRef.current) {
                        videoRef.current.volume = val;
                        videoRef.current.muted = val === 0;
                      }
                    }}
                    aria-label="Volume"
                    className="cinema-slider hidden sm:block w-20"
                  />
                </div>
              </div>

              <div className="flex items-center gap-2">
                <button
                  type="button"
                  aria-label="Playback speed"
                  onClick={cyclePlaybackSpeed}
                  className="min-h-[38px] px-3 rounded-xl bg-white/12 hover:bg-white/20 text-xs font-mono-num font-semibold text-white transition-colors"
                >
                  {playbackSpeed}x
                </button>

                <button
                  type="button"
                  aria-label="Toggle fullscreen landscape"
                  onClick={toggleFullscreen}
                  className="w-11 h-11 rounded-full hover:bg-white/15 flex items-center justify-center text-zinc-200 hover:text-white transition-colors"
                >
                  {isFullscreen || landscapeFallback ? (
                    <Minimize className="w-4 h-4" />
                  ) : (
                    <Maximize className="w-4 h-4" />
                  )}
                </button>
              </div>
            </div>
          </div>
        </motion.div>
      )}
    </div>
  );
};
