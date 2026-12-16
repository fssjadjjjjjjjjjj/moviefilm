import React from 'react';
import { motion } from 'motion/react';
import { ArrowLeft, Lock, Search, ShieldCheck } from 'lucide-react';
import { BrandLogo } from './BrandLogo';
import { PWAInstallButton } from './PWAInstallButton';

export type PageRoute = 'home' | 'series' | 'search' | 'mylist' | 'manage' | 'autoupload';

interface TopNavProps {
  activePage: PageRoute;
  isOwnerAuthenticated: boolean;
  onNavigate: (page: PageRoute) => void;
  onLockOwnerPortal: () => void;
}

export const TopNav: React.FC<TopNavProps> = ({
  activePage,
  isOwnerAuthenticated,
  onNavigate,
  onLockOwnerPortal,
}) => {
  const navLinks: { id: PageRoute; label: string }[] = [
    { id: 'home', label: 'Home' },
    { id: 'search', label: 'Search' },
    { id: 'mylist', label: 'My List' },
  ];

  return (
    <>
      {/* Desktop Frosted Glass Navbar */}
      <header className="hidden md:block fixed top-0 inset-x-0 z-40 bg-black/55 backdrop-blur-[24px] border-b border-white/10">
        <div className="max-w-[1440px] mx-auto px-10 h-16 flex items-center justify-between gap-8">
          {/* Zone 1: Back-to-Home shortcut (on subpages) + White Logo */}
          <div className="flex items-center gap-3 shrink-0">
            {activePage !== 'home' && (
              <motion.button
                type="button"
                whileTap={{ scale: 0.94 }}
                aria-label="Back to Home"
                onClick={() => onNavigate('home')}
                className="h-9 px-3 rounded-full bg-white/12 hover:bg-white/22 border border-white/20 text-white text-xs font-semibold inline-flex items-center gap-1.5 backdrop-blur-xl transition-colors whitespace-nowrap shrink-0"
              >
                <ArrowLeft className="w-3.5 h-3.5" />
                <span>Home</span>
              </motion.button>
            )}
            <motion.button
              type="button"
              whileTap={{ scale: 0.94 }}
              aria-label="Home"
              onClick={() => onNavigate('home')}
              className="flex items-center justify-center py-1 shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/60 rounded"
            >
              <BrandLogo className="h-6 w-auto" />
            </motion.button>
          </div>

          {/* Zone 2: Clean Visitor Links */}
          <nav aria-label="Primary navigation" className="flex items-center gap-8">
            {navLinks.map((link) => {
              const isActive = activePage === link.id;
              return (
                <button
                  key={link.id}
                  type="button"
                  onClick={() => onNavigate(link.id)}
                  className={`relative py-1 text-sm font-medium transition-colors whitespace-nowrap shrink-0 ${
                    isActive ? 'text-white' : 'text-zinc-300/80 hover:text-white'
                  }`}
                >
                  {link.label}
                  {isActive && (
                    <motion.span
                      layoutId="topNavUnderline"
                      transition={{ type: 'spring', stiffness: 260, damping: 30 }}
                      className="absolute left-0 right-0 -bottom-0.5 h-0.5 bg-white rounded-full shadow-[0_0_12px_rgba(255,255,255,0.65)]"
                    />
                  )}
                </button>
              );
            })}
          </nav>

          {/* Zone 3: Install App + Search / Studio + Lock */}
          <div className="flex items-center gap-2.5 shrink-0">
            <PWAInstallButton />
            {isOwnerAuthenticated ? (
              <div className="flex items-center gap-2">
                <motion.button
                  type="button"
                  whileTap={{ scale: 0.95 }}
                  onClick={() => onNavigate('manage')}
                  className="inline-flex items-center gap-1.5 px-4 py-2 rounded-[14px] bg-white/90 backdrop-blur-xl border border-white/40 text-black hover:bg-white shadow-[0_0_22px_rgba(255,255,255,0.22)] text-xs font-semibold transition-colors whitespace-nowrap shrink-0"
                >
                  <ShieldCheck className="w-3.5 h-3.5" />
                  <span>Studio</span>
                </motion.button>
                <motion.button
                  type="button"
                  whileTap={{ scale: 0.94 }}
                  aria-label="Lock Owner Portal"
                  title="Lock Owner Portal"
                  onClick={onLockOwnerPortal}
                  className="w-9 h-9 rounded-[14px] bg-white/12 backdrop-blur-xl border border-white/25 hover:bg-white/22 shadow-[0_0_18px_rgba(255,255,255,0.12)] text-white flex items-center justify-center transition-colors shrink-0"
                >
                  <Lock className="w-3.5 h-3.5" />
                </motion.button>
              </div>
            ) : (
              <motion.button
                type="button"
                whileTap={{ scale: 0.94 }}
                aria-label="Search catalog"
                onClick={() => onNavigate('search')}
                className="w-10 h-10 rounded-full bg-white/12 backdrop-blur-xl border border-white/20 hover:bg-white/20 shadow-[0_0_18px_rgba(255,255,255,0.08)] text-white flex items-center justify-center transition-colors"
              >
                <Search className="w-4 h-4" />
              </motion.button>
            )}
          </div>
        </div>
      </header>

      {/* Mobile Frosted Glass Header */}
      <header className="md:hidden fixed top-0 inset-x-0 z-30 bg-black/55 backdrop-blur-[24px] border-b border-white/10 pt-[env(safe-area-inset-top)]">
        <div className="relative px-4 h-13 flex items-center justify-between">
          <div className="flex items-center min-w-[44px]">
            {activePage !== 'home' ? (
              <motion.button
                type="button"
                whileTap={{ scale: 0.92 }}
                aria-label="Back to Home"
                onClick={() => onNavigate('home')}
                className="w-10 h-10 -ml-1 rounded-full bg-white/12 hover:bg-white/22 border border-white/20 text-white flex items-center justify-center backdrop-blur-xl"
              >
                <ArrowLeft className="w-4 h-4" />
              </motion.button>
            ) : (
              <PWAInstallButton compact />
            )}
          </div>

          <motion.button
            type="button"
            whileTap={{ scale: 0.94 }}
            aria-label="Home"
            onClick={() => onNavigate('home')}
            className="absolute left-1/2 -translate-x-1/2 flex items-center justify-center min-h-[44px] min-w-[44px]"
          >
            <BrandLogo className="h-5 w-auto" />
          </motion.button>

          <div className="flex items-center justify-end gap-1.5 min-w-[44px]">
            {isOwnerAuthenticated && (
              <>
                <button
                  type="button"
                  onClick={() => onNavigate('manage')}
                  className="min-h-[34px] px-2.5 rounded-full bg-white/15 backdrop-blur-xl border border-white/25 shadow-[0_0_16px_rgba(255,255,255,0.14)] text-white text-xs font-medium inline-flex items-center gap-1"
                >
                  <ShieldCheck className="w-3.5 h-3.5" />
                  <span>Studio</span>
                </button>
                <button
                  type="button"
                  aria-label="Lock Owner Portal"
                  title="Lock Owner Portal"
                  onClick={onLockOwnerPortal}
                  className="w-[34px] h-[34px] rounded-full bg-white/15 backdrop-blur-xl border border-white/25 shadow-[0_0_16px_rgba(255,255,255,0.14)] text-white flex items-center justify-center"
                >
                  <Lock className="w-3.5 h-3.5" />
                </button>
              </>
            )}
          </div>
        </div>
      </header>
    </>
  );
};
