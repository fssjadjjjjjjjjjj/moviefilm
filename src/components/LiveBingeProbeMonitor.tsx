import React, { useEffect, useRef, useState } from 'react';
import { Loader2, Trash2, VolumeX } from 'lucide-react';
import {
  extractBingeErrorText,
  formatProbeDuration,
  isTerminalBingeError,
  LiveProbeSlot,
  PlaybackProbeResult,
} from '../utils/embedPlaybackProbe';

interface LiveBingeProbeMonitorProps {
  slot: LiveProbeSlot;
  sessionHealthy: boolean;
  onBingeEventSeen: () => void;
  onResolve: (slotId: number, result: PlaybackProbeResult) => void;
}

const TERMINAL_ERROR_GRACE_MS = 1400;
const SERVER_ERROR_GRACE_MS = 5500;
const DURATION_CONFIRM_MS = 2200;
const ACTIVE_PLAYER_TIMEOUT_MS = 22000;
const SILENT_PLAYER_TIMEOUT_MS = 18000;

export const LiveBingeProbeMonitor: React.FC<LiveBingeProbeMonitorProps> = ({
  slot,
  sessionHealthy,
  onBingeEventSeen,
  onResolve,
}) => {
  const iframeRef = useRef<HTMLIFrameElement>(null);
  const settledRef = useRef(false);
  const sessionHealthyRef = useRef(sessionHealthy);
  const onBingeEventSeenRef = useRef(onBingeEventSeen);
  const onResolveRef = useRef(onResolve);

  const [liveStage, setLiveStage] = useState('Loading embed player...');
  const [elapsedSec, setElapsedSec] = useState(0);

  useEffect(() => {
    sessionHealthyRef.current = sessionHealthy;
  }, [sessionHealthy]);

  useEffect(() => {
    onBingeEventSeenRef.current = onBingeEventSeen;
    onResolveRef.current = onResolve;
  }, [onBingeEventSeen, onResolve]);

  // Live elapsed timer for visual clarity
  useEffect(() => {
    const start = Date.now();
    const id = window.setInterval(() => {
      setElapsedSec(Math.floor((Date.now() - start) / 1000));
    }, 500);
    return () => window.clearInterval(id);
  }, [slot.movie.id, slot.startedAt]);

  const sendCommand = (command: string, value?: number) => {
    const win = iframeRef.current?.contentWindow;
    if (!win) return;
    try {
      const payload: Record<string, unknown> = {
        source: 'bingeapi_player_command',
        command,
      };
      if (value !== undefined) payload.value = value;
      win.postMessage(payload, '*');
    } catch {
      // ignore cross-origin command error
    }
  };

  useEffect(() => {
    settledRef.current = false;
    let sawAnyBingeEvent = false;
    let iframeLoaded = false;
    let durationSec = 0;
    let lastServer = '';
    let lastError = '';

    let errorGraceTimer: number | null = null;
    let durationConfirmTimer: number | null = null;
    let hardTimeoutTimer: number | null = null;
    let nudgeTimer1: number | null = null;
    let nudgeTimer2: number | null = null;

    const clearAllTimers = () => {
      if (errorGraceTimer !== null) window.clearTimeout(errorGraceTimer);
      if (durationConfirmTimer !== null) window.clearTimeout(durationConfirmTimer);
      if (hardTimeoutTimer !== null) window.clearTimeout(hardTimeoutTimer);
      if (nudgeTimer1 !== null) window.clearTimeout(nudgeTimer1);
      if (nudgeTimer2 !== null) window.clearTimeout(nudgeTimer2);
      errorGraceTimer = null;
      durationConfirmTimer = null;
      hardTimeoutTimer = null;
      nudgeTimer1 = null;
      nudgeTimer2 = null;
    };

    const finish = (result: PlaybackProbeResult) => {
      if (settledRef.current) return;
      settledRef.current = true;
      clearAllTimers();
      // Silence and pause before unmount
      sendCommand('mute');
      sendCommand('pause');
      onResolveRef.current(slot.slotId, result);
    };

    const scheduleHardTimeout = (ms: number) => {
      if (hardTimeoutTimer !== null) window.clearTimeout(hardTimeoutTimer);
      hardTimeoutTimer = window.setTimeout(() => {
        if (settledRef.current) return;
        if (durationSec > 20) {
          const dur = formatProbeDuration(durationSec);
          finish({
            id: slot.movie.id,
            title: slot.movie.title,
            available: true,
            status: 'available',
            reason: dur ? `Stream verified (${dur})` : 'Stream verified',
          });
          return;
        }
        if (sawAnyBingeEvent) {
          finish({
            id: slot.movie.id,
            title: slot.movie.title,
            available: false,
            status: 'unavailable',
            reason: lastError || 'No stream available (servers failed to play)',
          });
          return;
        }
        if (iframeLoaded && sessionHealthyRef.current) {
          finish({
            id: slot.movie.id,
            title: slot.movie.title,
            available: false,
            status: 'unavailable',
            reason: 'No stream available (video did not start)',
          });
          return;
        }
        finish({
          id: slot.movie.id,
          title: slot.movie.title,
          available: true,
          status: 'uncertain',
          reason: 'No player response (check connection / VPN) — kept safely',
        });
      }, ms);
    };

    scheduleHardTimeout(SILENT_PLAYER_TIMEOUT_MS);

    // Gentle mute + play nudges after iframe loads in case autoplay waits
    nudgeTimer1 = window.setTimeout(() => {
      sendCommand('mute');
      sendCommand('volume', 0);
      sendCommand('play');
    }, 2800);

    nudgeTimer2 = window.setTimeout(() => {
      sendCommand('mute');
      sendCommand('volume', 0);
      sendCommand('play');
    }, 6500);

    const matchesThisIframe = (source: MessageEventSource | null): boolean => {
      const win = iframeRef.current?.contentWindow;
      if (!win || !source) return false;
      if (source === win) return true;
      try {
        if ((source as Window).parent === win) return true;
      } catch {
        // cross-origin parent read blocked
      }
      return false;
    };

    const handleMessage = (e: MessageEvent) => {
      if (settledRef.current) return;
      if (!e.data || typeof e.data !== 'object') return;
      const data = e.data as Record<string, unknown>;
      if (data.source !== 'bingeapi_player') return;
      if (!matchesThisIframe(e.source)) return;

      if (!sawAnyBingeEvent) {
        sawAnyBingeEvent = true;
        onBingeEventSeenRef.current();
        scheduleHardTimeout(ACTIVE_PLAYER_TIMEOUT_MS);
      }

      // Keep probe player strictly silent
      sendCommand('mute');
      sendCommand('volume', 0);

      const ev = typeof data.event === 'string' ? data.event.toLowerCase() : '';
      const info = data.info;

      // 1. Video actually started playing!
      if (ev === 'play') {
        const dur = formatProbeDuration(durationSec);
        setLiveStage(dur ? `Video playing (${dur})` : 'Video playing');
        finish({
          id: slot.movie.id,
          title: slot.movie.title,
          available: true,
          status: 'available',
          reason: dur ? `Video playing (${dur})` : 'Video playing',
        });
        return;
      }

      // 2. Real playback clock advancing -> video is playing!
      if (ev === 'time') {
        const t = Number(info);
        if (Number.isFinite(t) && t > 0.15) {
          const dur = formatProbeDuration(durationSec);
          setLiveStage(dur ? `Video playing (${dur})` : 'Video playing');
          finish({
            id: slot.movie.id,
            title: slot.movie.title,
            available: true,
            status: 'available',
            reason: dur ? `Video playing (${dur})` : 'Video playing',
          });
          return;
        }
      }

      // 3. Real stream duration loaded (> 20s)
      if (ev === 'duration') {
        const d = Number(info);
        if (Number.isFinite(d) && d > 20) {
          durationSec = d;
          const durLabel = formatProbeDuration(d);
          setLiveStage(`Stream loaded (${durLabel}) — starting play...`);
          if (errorGraceTimer !== null) {
            window.clearTimeout(errorGraceTimer);
            errorGraceTimer = null;
          }
          sendCommand('mute');
          sendCommand('volume', 0);
          sendCommand('play');

          if (durationConfirmTimer === null) {
            durationConfirmTimer = window.setTimeout(() => {
              if (settledRef.current) return;
              finish({
                id: slot.movie.id,
                title: slot.movie.title,
                available: true,
                status: 'available',
                reason: durLabel ? `Stream playable (${durLabel})` : 'Stream playable',
              });
            }, DURATION_CONFIRM_MS);
          }
          return;
        }
      }

      // 4. Server switch — player is trying a streaming server
      if (ev === 'serverchange') {
        lastServer = extractBingeErrorText(info);
        setLiveStage(lastServer ? `Testing server ${lastServer}...` : 'Switching stream server...');
        if (errorGraceTimer !== null) {
          window.clearTimeout(errorGraceTimer);
          errorGraceTimer = null;
        }
        return;
      }

      // 5. Buffering state
      if (ev === 'buffering') {
        if (info === true) {
          setLiveStage(lastServer ? `Buffering on ${lastServer}...` : 'Buffering stream...');
        }
        return;
      }

      // 6. Error event — e.g. "No stream available", "No sources for this title", or server failure
      if (ev === 'error') {
        const errMsg = extractBingeErrorText(info) || 'No stream available';
        lastError = errMsg;
        setLiveStage(errMsg);

        if (durationConfirmTimer !== null) {
          window.clearTimeout(durationConfirmTimer);
          durationConfirmTimer = null;
        }

        const isTerminal = isTerminalBingeError(errMsg);
        const graceMs = isTerminal ? TERMINAL_ERROR_GRACE_MS : SERVER_ERROR_GRACE_MS;

        if (errorGraceTimer !== null) window.clearTimeout(errorGraceTimer);
        errorGraceTimer = window.setTimeout(() => {
          if (settledRef.current) return;
          finish({
            id: slot.movie.id,
            title: slot.movie.title,
            available: false,
            status: 'unavailable',
            reason: errMsg || 'No stream available',
          });
        }, graceMs);
      }
    };

    const iframeEl = iframeRef.current;
    const handleLoad = () => {
      iframeLoaded = true;
      setLiveStage((prev) => (prev === 'Loading embed player...' ? 'Checking stream servers...' : prev));
      sendCommand('mute');
      sendCommand('volume', 0);
    };

    window.addEventListener('message', handleMessage);
    iframeEl?.addEventListener('load', handleLoad);

    return () => {
      settledRef.current = true;
      clearAllTimers();
      window.removeEventListener('message', handleMessage);
      iframeEl?.removeEventListener('load', handleLoad);
    };
  }, [slot.movie.id, slot.movie.title, slot.probeUrl, slot.slotId, slot.startedAt]);

  const handleManualDelete = () => {
    if (settledRef.current) return;
    settledRef.current = true;
    sendCommand('mute');
    sendCommand('pause');
    onResolveRef.current(slot.slotId, {
      id: slot.movie.id,
      title: slot.movie.title,
      available: false,
      status: 'unavailable',
      reason: 'Deleted (no stream available)',
    });
  };

  return (
    <div className="rounded-[16px] bg-black border border-white/12 overflow-hidden flex flex-col">
      <div className="relative w-full aspect-video bg-black overflow-hidden">
        <iframe
          ref={iframeRef}
          src={slot.probeUrl}
          title={`AI Check stream probe for ${slot.movie.title}`}
          allow="autoplay; fullscreen; picture-in-picture; encrypted-media"
          referrerPolicy="origin"
          className="w-full h-full border-0 bg-black"
        />
        <div className="pointer-events-none absolute top-2 left-2 inline-flex items-center gap-1.5 px-2 py-1 rounded-md bg-black/75 text-[10px] font-medium text-zinc-200">
          <VolumeX className="w-3 h-3 text-zinc-400" />
          <span className="font-mono-num">{elapsedSec}s</span>
        </div>
      </div>

      <div className="p-3 flex items-center justify-between gap-2 bg-[#0b0b0d] border-t border-white/10">
        <div className="min-w-0 space-y-0.5">
          <p className="text-xs font-semibold text-white truncate">{slot.movie.title}</p>
          <p className="text-[11px] text-zinc-400 truncate inline-flex items-center gap-1.5">
            <Loader2 className="w-3 h-3 animate-spin text-emerald-400 shrink-0" />
            <span className="truncate">{liveStage}</span>
          </p>
        </div>

        <button
          type="button"
          onClick={handleManualDelete}
          title="Delete immediately if no stream available"
          className="shrink-0 min-h-[34px] inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-red-950/60 hover:bg-red-900/70 border border-red-500/35 text-[11px] font-semibold text-red-200 hover:text-white transition-colors"
        >
          <Trash2 className="w-3 h-3" />
          <span>Delete</span>
        </button>
      </div>
    </div>
  );
};
