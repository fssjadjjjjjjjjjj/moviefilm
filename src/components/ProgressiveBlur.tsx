import React from 'react';
import { motion, MotionValue } from 'motion/react';

const SVG_GRAIN_DATA_URI =
  "url(\"data:image/svg+xml,%3Csvg viewBox='0 0 200 200' xmlns='http://www.w3.org/2000/svg'%3E%3Cfilter id='n'%3E%3CfeTurbulence type='fractalNoise' baseFrequency='0.88' numOctaves='3' stitchTiles='stitch'/%3E%3C/filter%3E%3Crect width='100%25' height='100%25' filter='url(%23n)'/%3E%3C/svg%3E\")";

// Full-height multi-stop alpha mask so the blurred image fades smoothly without any container seam line on mobile
const HERO_BLUR_MASK =
  'linear-gradient(to bottom, rgba(0,0,0,0) 0%, rgba(0,0,0,0) 30%, rgba(0,0,0,0.03) 38%, rgba(0,0,0,0.09) 46%, rgba(0,0,0,0.22) 54%, rgba(0,0,0,0.44) 63%, rgba(0,0,0,0.72) 73%, rgba(0,0,0,0.92) 84%, rgba(0,0,0,1) 94%, rgba(0,0,0,1) 100%)';

const POPUP_BLUR_MASK =
  'linear-gradient(to bottom, rgba(0,0,0,0) 0%, rgba(0,0,0,0) 20%, rgba(0,0,0,0.12) 38%, rgba(0,0,0,0.45) 58%, rgba(0,0,0,0.85) 78%, rgba(0,0,0,1) 92%)';

function hexToRgbTuple(hex: string): string {
  const clean = hex.replace('#', '').trim();
  if (clean.length === 6) {
    const r = parseInt(clean.slice(0, 2), 16);
    const g = parseInt(clean.slice(2, 4), 16);
    const b = parseInt(clean.slice(4, 6), 16);
    if (!Number.isNaN(r) && !Number.isNaN(g) && !Number.isNaN(b)) {
      return `${r}, ${g}, ${b}`;
    }
  }
  return '0, 0, 0';
}

interface ProgressiveBlurProps {
  variant?: 'hero' | 'popup';
  targetColor?: string;
  imageSrc?: string;
  fadeInOnMount?: boolean;
  scrollDarkenOpacity?: MotionValue<number>;
}

export const ProgressiveBlur: React.FC<ProgressiveBlurProps> = ({
  variant = 'hero',
  targetColor = '#000000',
  imageSrc,
  fadeInOnMount = false,
  scrollDarkenOpacity,
}) => {
  const rgb = hexToRgbTuple(targetColor);
  const blurMask = variant === 'hero' ? HERO_BLUR_MASK : POPUP_BLUR_MASK;

  // Full-height continuous multi-stop fade from transparent top to targetColor bottom (zero box edges)
  const gradientBackground =
    variant === 'hero'
      ? `linear-gradient(to bottom, rgba(${rgb}, 0) 0%, rgba(${rgb}, 0) 36%, rgba(${rgb}, 0.08) 48%, rgba(${rgb}, 0.24) 60%, rgba(${rgb}, 0.48) 72%, rgba(${rgb}, 0.78) 84%, rgba(${rgb}, 0.96) 94%, ${targetColor} 100%)`
      : `linear-gradient(to bottom, rgba(${rgb}, 0) 0%, rgba(${rgb}, 0.12) 32%, rgba(${rgb}, 0.48) 62%, rgba(${rgb}, 0.88) 86%, ${targetColor} 100%)`;

  return (
    <div
      aria-hidden="true"
      className="pointer-events-none absolute inset-0 select-none overflow-hidden"
    >
      {/* Full-bleed blurred artwork layer masked cleanly from top transparent to bottom opaque (no backdrop-filter box seam on mobile) */}
      {imageSrc && (
        <div
          style={{
            position: 'absolute',
            inset: 0,
            maskImage: blurMask,
            WebkitMaskImage: blurMask,
            transform: 'translateZ(0)',
          }}
        >
          <img
            src={imageSrc}
            alt=""
            referrerPolicy="no-referrer"
            className="w-full h-full object-cover object-center scale-[1.16] filter blur-[38px] saturate-[1.24] brightness-[0.76]"
          />
        </div>
      )}

      {/* Soft translucent bottom-to-top scrim melting blurred color seamlessly into pure black */}
      {fadeInOnMount ? (
        <motion.div
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          transition={{ duration: 0.55, ease: [0.22, 1, 0.36, 1] }}
          style={{
            position: 'absolute',
            inset: 0,
            background: gradientBackground,
          }}
        />
      ) : (
        <div
          style={{
            position: 'absolute',
            inset: 0,
            background: gradientBackground,
          }}
        />
      )}

      {/* Optional subtle scroll-linked darkening scrim */}
      {scrollDarkenOpacity && (
        <motion.div
          style={{
            position: 'absolute',
            inset: 0,
            background: `linear-gradient(to top, ${targetColor} 0%, rgba(${rgb}, 0) 85%)`,
            opacity: scrollDarkenOpacity,
          }}
        />
      )}

      {/* Very fine SVG noise grain across the full surface to eliminate 8-bit gradient banding */}
      <div
        style={{
          position: 'absolute',
          inset: 0,
          backgroundImage: SVG_GRAIN_DATA_URI,
          backgroundRepeat: 'repeat',
          opacity: 0.04,
          maskImage: 'linear-gradient(to bottom, rgba(0,0,0,0) 35%, rgba(0,0,0,1) 80%)',
          WebkitMaskImage: 'linear-gradient(to bottom, rgba(0,0,0,0) 35%, rgba(0,0,0,1) 80%)',
        }}
      />
    </div>
  );
};
