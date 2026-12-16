import React from 'react';
import { AnimatePresence, motion } from 'motion/react';
import { ArrowLeft, Bookmark } from 'lucide-react';
import { MediaTitleItem, WatchProgressItem } from '../types/cinema';
import { MovieCard } from './MediaShelf';

interface MyListPageProps {
  items: MediaTitleItem[];
  progressMap: Record<string, WatchProgressItem>;
  onPlay: (item: MediaTitleItem) => void;
  onSelect: (item: MediaTitleItem, layoutId: string) => void;
  onRemoveFromMyList: (item: MediaTitleItem) => void;
  onBrowseHome: () => void;
}

export const MyListPage: React.FC<MyListPageProps> = ({
  items,
  progressMap,
  onPlay,
  onSelect,
  onRemoveFromMyList,
  onBrowseHome,
}) => {
  return (
    <div className="min-h-screen pt-20 md:pt-24 pb-32 px-5 md:px-14 max-w-[1440px] mx-auto space-y-8">
      <div className="space-y-1.5 border-b border-white/10 pb-6">
        <div className="flex items-center gap-3">
          <button
            type="button"
            onClick={onBrowseHome}
            className="min-h-[40px] px-3.5 py-2 rounded-full bg-white/10 hover:bg-white/20 border border-white/15 text-xs font-semibold text-white inline-flex items-center gap-1.5 backdrop-blur-xl transition-colors whitespace-nowrap shrink-0"
          >
            <ArrowLeft className="w-3.5 h-3.5" />
            <span>Home</span>
          </button>
          <h1 className="text-3xl md:text-4xl font-bold tracking-tight text-white">My List</h1>
        </div>
        <p className="text-sm text-zinc-400">
          {items.length > 0
            ? `${items.length} saved ${items.length === 1 ? 'title' : 'titles'} ready to watch`
            : 'Your personal watchlist'}
        </p>
      </div>

      {items.length === 0 ? (
        <div className="bg-[#0b0b0d] border border-white/10 rounded-[22px] p-12 text-center space-y-4 max-w-lg mx-auto">
          <div className="w-12 h-12 rounded-2xl bg-white/10 flex items-center justify-center mx-auto text-zinc-300">
            <Bookmark className="w-6 h-6" />
          </div>
          <div className="space-y-1">
            <h2 className="text-lg font-semibold text-white">Nothing in My List yet</h2>
            <p className="text-sm text-zinc-400">
              Open any movie or series and select &quot;Add to My List&quot; to save it here.
            </p>
          </div>
          <motion.button
            type="button"
            whileTap={{ scale: 0.95 }}
            onClick={onBrowseHome}
            className="min-h-[44px] px-6 py-2.5 rounded-[14px] bg-white/90 hover:bg-white text-black text-sm font-semibold backdrop-blur-xl shadow-[0_0_24px_rgba(255,255,255,0.25)] transition-all"
          >
            Explore Home
          </motion.button>
        </div>
      ) : (
        <motion.div
          layout
          className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 xl:grid-cols-6 gap-4 sm:gap-6"
        >
          <AnimatePresence mode="popLayout">
            {items.map((item, idx) => (
              <motion.div
                key={`mylist-${item.id}`}
                layout
                initial={{ opacity: 0, scale: 0.94 }}
                animate={{ opacity: 1, scale: 1 }}
                exit={{ opacity: 0, scale: 0.86 }}
                transition={{ duration: 0.28, ease: [0.22, 1, 0.36, 1] }}
                className="[&>article]:w-full"
              >
                <MovieCard
                  item={item}
                  layoutId={`card-mylist-${item.id}`}
                  index={idx}
                  progress={progressMap[item.id]}
                  onPlay={onPlay}
                  onSelect={onSelect}
                  onRemove={onRemoveFromMyList}
                />
              </motion.div>
            ))}
          </AnimatePresence>
        </motion.div>
      )}
    </div>
  );
};
