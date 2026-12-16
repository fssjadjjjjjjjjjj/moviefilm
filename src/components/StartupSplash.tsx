import React, { useEffect, useMemo, useState } from 'react';
import { motion } from 'motion/react';
import { ArrowRight, Film } from 'lucide-react';
import { BrandLogo } from './BrandLogo';
import { TMDB_API_KEY, TMDB_IMG } from '../services/tmdbService';

interface StartupSplashProps {
  isFirstOpen: boolean;
  posterUrls: string[];
  onComplete: () => void;
}

const EASE_CINEMA = [0.22, 1, 0.36, 1] as const;

const ROW_CONFIG = [
  { durationSec: 36, offsetIndex: 0 },
  { durationSec: 46, offsetIndex: 7 },
  { durationSec: 32, offsetIndex: 14 },
  { durationSec: 42, offsetIndex: 21 },
  { durationSec: 50, offsetIndex: 28 },
];

interface PosterTileData {
  id: string;
  src: string;
  title?: string;
}

const WallPosterTile: React.FC<{ tile: PosterTileData }> = ({ tile }) => {
  const [loaded, setLoaded] = useState(false);
  const [failed, setFailed] = useState(false);

  return (
    <div className="relative shrink-0 w-[108px] sm:w-[138px] md:w-[160px] aspect-[2/3] rounded-lg sm:rounded-xl overflow-hidden bg-gradient-to-br from-zinc-900 via-zinc-950 to-black border border-white/[0.08] shadow-[0_12px_32px_rgba(0,0,0,0.65)]">
      {/* Resilient Cinema Fallback Surface */}
      <div className="absolute inset-0 flex flex-col items-center justify-center p-2.5 text-center bg-gradient-to-br from-white/[0.06] via-zinc-950 to-black">
        <Film className="w-5 h-5 text-white/20 mb-1.5" />
        {tile.title && (
          <span className="text-[10px] font-medium text-white/30 line-clamp-2 leading-tight">
            {tile.title}
          </span>
        )}
      </div>

      {tile.src && !failed && (
        <img
          src={tile.src}
          alt={tile.title || ''}
          referrerPolicy="no-referrer"
          loading="eager"
          onLoad={() => setLoaded(true)}
          onError={() => setFailed(true)}
          className={`relative z-10 w-full h-full object-cover transition-opacity duration-500 ${
            loaded ? 'opacity-100' : 'opacity-0'
          }`}
        />
      )}

      {/* Subtle cinema sheen */}
      <div
        aria-hidden="true"
        className="absolute inset-0 z-20 bg-gradient-to-t from-black/40 via-transparent to-white/[0.04] pointer-events-none"
      />
    </div>
  );
};

export const StartupSplash: React.FC<StartupSplashProps> = ({
  isFirstOpen,
  posterUrls,
  onComplete,
}) => {
  const [liveTmdbTiles, setLiveTmdbTiles] = useState<PosterTileData[]>([]);

  // Fetch trending TMDB posters as backup for brand-new devices before user catalog hydrates
  useEffect(() => {
    if (!isFirstOpen) return;
    if (posterUrls.length >= 20) return;

    let cancelled = false;
    const controller = new AbortController();

    fetch(
      `https://api.themoviedb.org/3/trending/all/week?api_key=${TMDB_API_KEY}&language=en-US`,
      { signal: controller.signal }
    )
      .then((res) => (res.ok ? res.json() : null))
      .then((data: { results?: Array<{ id?: number; poster_path?: string; title?: string; name?: string }> } | null) => {
        if (cancelled || !data?.results) return;
        const tiles: PosterTileData[] = data.results
          .filter((entry) => Boolean(entry.poster_path))
          .slice(0, 24)
          .map((entry, idx) => ({
            id: `tmdb-wall-${entry.id || idx}`,
            src: TMDB_IMG.poster(entry.poster_path!),
            title: entry.title || entry.name,
          }));
        if (tiles.length > 0) {
          setLiveTmdbTiles(tiles);
        }
      })
      .catch(() => {
        // Offline or network restricted — fallback gradient cards remain seamless
      });

    return () => {
      cancelled = true;
      controller.abort();
    };
  }, [isFirstOpen, posterUrls.length]);

  useEffect(() => {
    const durationMs = isFirstOpen ? 4200 : 1250;
    const timer = window.setTimeout(() => {
      onComplete();
    }, durationMs);
    return () => window.clearTimeout(timer);
  }, [isFirstOpen, onComplete]);

  const wallPool = useMemo<PosterTileData[]>(() => {
    const seen = new Set<string>();
    const combined: PosterTileData[] = [];

    for (let i = 0; i < posterUrls.length; i++) {
      const url = posterUrls[i];
      if (!url || seen.has(url)) continue;
      seen.add(url);
      combined.push({ id: `cat-wall-${i}`, src: url });
    }

    for (const item of liveTmdbTiles) {
      if (!item.src || seen.has(item.src)) continue;
      seen.add(item.src);
      combined.push(item);
    }

    if (combined.length === 0) {
      // Guaranteed rich dark cinema tiles while offline or loading
      return Array.from({ length: 18 }, (_, i) => ({
        id: `placeholder-wall-${i}`,
        src: '',
      }));
    }

    return combined;
  }, [posterUrls, liveTmdbTiles]);

  const rows = useMemo(() => {
    return ROW_CONFIG.map((cfg, rowIdx) => {
      const cardsPerTrack = 14;
      const track: PosterTileData[] = [];
      for (let i = 0; i < cardsPerTrack; i++) {
        const item = wallPool[(cfg.offsetIndex + i + rowIdx * 3) % wallPool.length];
        track.push({
          ...item,
          id: `${rowIdx}-${i}-${item.id}`,
        });
      }
      return {
        durationSec: cfg.durationSec,
        doubled: [...track, ...track],
      };
    });
  }, [wallPool]);

  return (
    <motion.div
      initial={{ opacity: 1 }}
      animate={{ opacity: 1 }}
      exit={{ opacity: 0, scale: 1.03 }}
      transition={{ duration: 0.5, ease: EASE_CINEMA }}
      onClick={onComplete}
      className="fixed inset-0 z-[100] bg-black flex flex-col items-center justify-center overflow-hidden px-6 select-none cursor-pointer"
    >
      {/* First-Time Opening: Netflix-Style Tilted Multi-Row Left-to-Right Scrolling Poster Wall */}
      {isFirstOpen && (
        <motion.div
          aria-hidden="true"
          initial={{ opacity: 0, scale: 1.08 }}
          animate={{ opacity: 1, scale: 1 }}
          transition={{ duration: 0.9, ease: EASE_CINEMA }}
          className="absolute inset-0 overflow-hidden pointer-events-none"
        >
          <div className="absolute -inset-x-[30%] -inset-y-[22%] flex flex-col justify-center gap-3 sm:gap-4 -rotate-[11deg] scale-[1.12] sm:scale-[1.18] opacity-85">
            {rows.map((row, rowIdx) => (
              <div key={rowIdx} className="w-full overflow-hidden">
                <div
                  className="flex gap-3 sm:gap-4 w-max animate-wall-ltr"
                  style={{ '--wall-duration': `${row.durationSec}s` } as React.CSSProperties}
                >
                  {row.doubled.map((tile, cardIdx) => (
                    <WallPosterTile key={`${tile.id}-${cardIdx}`} tile={tile} />
                  ))}
                </div>
              </div>
            ))}
          </div>

          {/* Cinematic Vignette + Dark Center Spotlight Framing the Logo */}
          <div
            className="absolute inset-0"
            style={{
              background:
                'radial-gradient(circle at center, rgba(0,0,0,0.42) 0%, rgba(0,0,0,0.74) 54%, rgba(0,0,0,0.96) 100%)',
            }}
          />
          <div className="absolute inset-x-0 top-0 h-32 bg-gradient-to-b from-black via-black/60 to-transparent" />
          <div className="absolute inset-x-0 bottom-0 h-44 bg-gradient-to-t from-black via-black/75 to-transparent" />
        </motion.div>
      )}

      {/* Subtle Ambient Theater Glow */}
      <motion.div
        aria-hidden="true"
        initial={{ opacity: 0, scale: 0.85 }}
        animate={{ opacity: isFirstOpen ? 0.28 : 0.18, scale: 1 }}
        transition={{ duration: 0.9, ease: EASE_CINEMA }}
        className="absolute w-72 h-72 rounded-full bg-white/15 blur-[95px] pointer-events-none"
      />

      {/* Centered Brand Logo & First-Time Greeting */}
      <motion.div
        initial={{ opacity: 0, scale: 0.88, y: 10 }}
        animate={{ opacity: 1, scale: 1, y: 0 }}
        transition={{ duration: 0.65, ease: EASE_CINEMA }}
        className="relative z-10 flex flex-col items-center justify-center text-center space-y-5"
      >
        <BrandLogo
          className={`${
            isFirstOpen ? 'h-20 sm:h-28' : 'h-16 sm:h-20'
          } w-auto drop-shadow-[0_14px_48px_rgba(0,0,0,0.9)]`}
        />

        {isFirstOpen && (
          <motion.div
            initial={{ opacity: 0, y: 8 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.55, delay: 0.22, ease: EASE_CINEMA }}
            className="space-y-4"
          >
            <p className="text-sm sm:text-base font-medium tracking-wide text-zinc-200 drop-shadow-[0_2px_10px_rgba(0,0,0,0.9)]">
              Welcome to Cinema
            </p>
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                onComplete();
              }}
              className="min-h-[44px] inline-flex items-center gap-2 px-6 py-2.5 rounded-full bg-white text-black text-xs sm:text-sm font-semibold shadow-[0_10px_30px_rgba(0,0,0,0.65)] hover:bg-zinc-200 active:scale-95 transition-all"
            >
              <span>Enter Theater</span>
              <ArrowRight className="w-4 h-4" />
            </button>
          </motion.div>
        )}
      </motion.div>
    </motion.div>
  );
};
