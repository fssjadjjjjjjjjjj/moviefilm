import React from 'react';
import { motion } from 'motion/react';
import { Bookmark, Home, Search, ShieldCheck } from 'lucide-react';
import { PageRoute } from './TopNav';

interface MobileTabBarProps {
  activePage: PageRoute;
  isOwnerAuthenticated: boolean;
  onNavigate: (page: PageRoute) => void;
}

export const MobileTabBar: React.FC<MobileTabBarProps> = ({
  activePage,
  isOwnerAuthenticated,
  onNavigate,
}) => {
  const tabs: {
    id: PageRoute;
    label: string;
    icon: React.FC<{ className?: string }>;
  }[] = isOwnerAuthenticated
    ? [
        { id: 'home', label: 'Home', icon: Home },
        { id: 'search', label: 'Search', icon: Search },
        { id: 'mylist', label: 'My List', icon: Bookmark },
        { id: 'manage', label: 'Studio', icon: ShieldCheck },
      ]
    : [
        { id: 'home', label: 'Home', icon: Home },
        { id: 'search', label: 'Search', icon: Search },
        { id: 'mylist', label: 'My List', icon: Bookmark },
      ];

  return (
    <div className="md:hidden fixed bottom-3 inset-x-3 z-40 pb-[env(safe-area-inset-bottom)] pointer-events-none">
      <nav
        aria-label="Mobile navigation"
        className={`pointer-events-auto relative mx-auto max-w-md rounded-[26px] bg-black/74 backdrop-blur-[26px] backdrop-saturate-150 border border-white/20 shadow-[0_18px_50px_rgba(0,0,0,0.9),inset_0_1px_0_rgba(255,255,255,0.18)] p-1.5 grid items-center ${
          isOwnerAuthenticated ? 'grid-cols-4' : 'grid-cols-3'
        }`}
      >
        {tabs.map((tab) => {
          const Icon = tab.icon;
          const active =
            activePage === tab.id || (tab.id === 'manage' && activePage === 'autoupload');
          return (
            <button
              key={tab.id}
              type="button"
              onClick={() => onNavigate(tab.id)}
              className={`relative min-h-[46px] rounded-[20px] flex flex-col items-center justify-center gap-0.5 transition-colors z-10 ${
                active ? 'text-white' : 'text-zinc-200/85 active:text-white'
              }`}
            >
              {active && (
                <motion.span
                  layoutId="liquidGlassActivePill"
                  transition={{ type: 'spring', stiffness: 260, damping: 30 }}
                  className="absolute inset-0 rounded-[20px] bg-white/[0.20] border border-white/25 shadow-[inset_0_1px_1px_rgba(255,255,255,0.35)] -z-10"
                />
              )}
              <Icon className="w-5 h-5 drop-shadow-[0_1px_4px_rgba(0,0,0,0.65)]" />
              <span className="text-[10px] font-medium tracking-tight drop-shadow-[0_1px_4px_rgba(0,0,0,0.65)]">
                {tab.label}
              </span>
            </button>
          );
        })}
      </nav>
    </div>
  );
};
