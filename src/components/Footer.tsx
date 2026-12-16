import React from 'react';

export const Footer: React.FC = () => {
  return (
    <footer className="max-w-[1440px] mx-auto px-5 md:px-14 pt-8 pb-8 border-t border-white/10 mt-14">
      <div className="flex flex-col sm:flex-row items-center justify-between gap-3 text-xs text-zinc-500">
        <p className="text-zinc-400">
          This product uses the TMDB API but is not endorsed or certified by TMDB.
        </p>
        <span className="text-[11px] text-zinc-600">
          Catalog artwork &amp; metadata powered by TMDB
        </span>
      </div>
    </footer>
  );
};
