import React, { useState } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import { Download, PlusSquare, Share, X } from 'lucide-react';
import { usePWAInstall } from '../hooks/usePWAInstall';

const EASE_CINEMA = [0.22, 1, 0.36, 1] as const;

interface PWAInstallButtonProps {
  compact?: boolean;
}

export const PWAInstallButton: React.FC<PWAInstallButtonProps> = ({ compact = false }) => {
  const { isInstallable, isInstalled, isIOS, install } = usePWAInstall();
  const [showIOSGuide, setShowIOSGuide] = useState(false);

  if (isInstalled) {
    return null;
  }

  if (isInstallable) {
    return (
      <motion.button
        type="button"
        whileHover={{ scale: 1.03 }}
        whileTap={{ scale: 0.94 }}
        transition={{ duration: 0.2, ease: EASE_CINEMA }}
        onClick={install}
        aria-label="Install app"
        className={`inline-flex items-center justify-center gap-1.5 rounded-full bg-white/14 hover:bg-white/22 backdrop-blur-xl border border-white/25 text-white shadow-[0_0_18px_rgba(255,255,255,0.10)] transition-colors whitespace-nowrap shrink-0 ${
          compact ? 'min-h-[34px] px-3 text-[11px] font-medium' : 'h-9 px-3.5 text-xs font-medium'
        }`}
      >
        <Download className="w-3.5 h-3.5" />
        <span>{compact ? 'App' : 'Install App'}</span>
      </motion.button>
    );
  }

  if (isIOS) {
    return (
      <>
        <motion.button
          type="button"
          whileHover={{ scale: 1.03 }}
          whileTap={{ scale: 0.94 }}
          transition={{ duration: 0.2, ease: EASE_CINEMA }}
          onClick={() => setShowIOSGuide(true)}
          aria-label="Install app on iOS"
          className={`inline-flex items-center justify-center gap-1.5 rounded-full bg-white/14 hover:bg-white/22 backdrop-blur-xl border border-white/25 text-white shadow-[0_0_18px_rgba(255,255,255,0.10)] transition-colors whitespace-nowrap shrink-0 ${
            compact ? 'min-h-[34px] px-3 text-[11px] font-medium' : 'h-9 px-3.5 text-xs font-medium'
          }`}
        >
          <Download className="w-3.5 h-3.5" />
          <span>{compact ? 'App' : 'Install App'}</span>
        </motion.button>

        <AnimatePresence>
          {showIOSGuide && (
            <div
              className="fixed inset-0 z-50 flex items-end sm:items-center justify-center p-4"
              onClick={() => setShowIOSGuide(false)}
            >
              <motion.div
                aria-hidden="true"
                initial={{ opacity: 0 }}
                animate={{ opacity: 1 }}
                exit={{ opacity: 0 }}
                transition={{ duration: 0.25 }}
                className="fixed inset-0 bg-black/80 backdrop-blur-xl"
              />
              <motion.div
                initial={{ opacity: 0, y: 24, scale: 0.96 }}
                animate={{ opacity: 1, y: 0, scale: 1 }}
                exit={{ opacity: 0, y: 16, scale: 0.96 }}
                transition={{ duration: 0.32, ease: EASE_CINEMA }}
                onClick={(e) => e.stopPropagation()}
                className="relative z-10 w-full max-w-sm rounded-[24px] bg-[#0b0b0d] border border-white/15 p-6 shadow-[0_28px_80px_rgba(0,0,0,0.9)] space-y-4"
              >
                <div className="flex items-start justify-between gap-3">
                  <div>
                    <h3 className="text-lg font-semibold text-white">Install Full-Screen App</h3>
                    <p className="text-xs text-zinc-400 mt-0.5">
                      Add to your iPhone or iPad Home Screen for a full-screen theater experience.
                    </p>
                  </div>
                  <button
                    type="button"
                    aria-label="Close"
                    onClick={() => setShowIOSGuide(false)}
                    className="w-8 h-8 rounded-full bg-white/10 hover:bg-white/20 text-white flex items-center justify-center"
                  >
                    <X className="w-4 h-4" />
                  </button>
                </div>

                <div className="space-y-3 text-sm text-zinc-200">
                  <div className="flex items-center gap-3 p-3 rounded-[14px] bg-white/[0.05] border border-white/10">
                    <div className="w-8 h-8 rounded-lg bg-white/10 flex items-center justify-center shrink-0">
                      <Share className="w-4 h-4 text-white" />
                    </div>
                    <p className="text-xs sm:text-sm">
                      1. Tap the <strong className="text-white">Share</strong> button in Safari.
                    </p>
                  </div>
                  <div className="flex items-center gap-3 p-3 rounded-[14px] bg-white/[0.05] border border-white/10">
                    <div className="w-8 h-8 rounded-lg bg-white/10 flex items-center justify-center shrink-0">
                      <PlusSquare className="w-4 h-4 text-white" />
                    </div>
                    <p className="text-xs sm:text-sm">
                      2. Scroll down and tap <strong className="text-white">Add to Home Screen</strong>.
                    </p>
                  </div>
                </div>

                <button
                  type="button"
                  onClick={() => setShowIOSGuide(false)}
                  className="w-full h-11 rounded-[14px] bg-white text-black text-sm font-semibold hover:bg-zinc-200 transition-colors"
                >
                  Done
                </button>
              </motion.div>
            </div>
          )}
        </AnimatePresence>
      </>
    );
  }

  return null;
};
