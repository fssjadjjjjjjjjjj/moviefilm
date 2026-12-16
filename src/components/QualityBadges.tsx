import React, { useId } from 'react';
import { QualityBadgeId } from '../types/cinema';

export interface QualityBadgeMeta {
  id: QualityBadgeId;
  label: string;
  heroClass: string;
  popupClass: string;
}

export const QUALITY_BADGE_CATALOG: QualityBadgeMeta[] = [
  {
    id: '4k',
    label: '4K Ultra HD',
    heroClass: 'h-[19px] sm:h-[22px] w-auto',
    popupClass: 'h-[17px] sm:h-[19px] w-auto',
  },
  {
    id: 'dolby_vision',
    label: 'Dolby Vision',
    heroClass: 'h-[18px] sm:h-[21px] w-auto',
    popupClass: 'h-[16px] sm:h-[18px] w-auto',
  },
  {
    id: 'dolby_atmos',
    label: 'Dolby Atmos',
    heroClass: 'h-[18px] sm:h-[21px] w-auto',
    popupClass: 'h-[16px] sm:h-[18px] w-auto',
  },
  {
    id: 'dolby',
    label: 'Dolby',
    heroClass: 'h-[18px] sm:h-[21px] w-auto',
    popupClass: 'h-[16px] sm:h-[18px] w-auto',
  },
  {
    id: 'bose',
    label: 'Sound by Bose',
    heroClass: 'h-[11px] sm:h-[13px] w-auto',
    popupClass: 'h-[10px] sm:h-[11.5px] w-auto',
  },
];

interface QualityBadgeIconProps {
  id: QualityBadgeId;
  className?: string;
}

export const QualityBadgeIcon: React.FC<QualityBadgeIconProps> = ({
  id,
  className = 'h-4 w-auto',
}) => {
  const uid = useId().replace(/:/g, '');
  const goldGradId = `gold4k_${uid}`;

  if (id === '4k') {
    return (
      <svg
        viewBox="0 0 24 24"
        xmlns="http://www.w3.org/2000/svg"
        role="img"
        aria-label="4K"
        className={`${className} drop-shadow-[0_2px_10px_rgba(245,196,81,0.35)] select-none`}
      >
        <defs>
          <linearGradient id={goldGradId} x1="0%" y1="0%" x2="100%" y2="100%">
            <stop offset="0%" stopColor="#FFF3B8" />
            <stop offset="38%" stopColor="#F5C451" />
            <stop offset="72%" stopColor="#D49520" />
            <stop offset="100%" stopColor="#FCE28B" />
          </linearGradient>
        </defs>
        <path fill="none" d="M0 0h24v24H0z" />
        <path
          fill={`url(#${goldGradId})`}
          d="M3 3h18a1 1 0 0 1 1 1v16a1 1 0 0 1-1 1H3a1 1 0 0 1-1-1V4a1 1 0 0 1 1-1zm8.5 10.5V12h-1V9H9v3H7.5V9H6v4.5h3V15h1.5v-1.5h1zM18 15l-2.25-3L18 9h-1.75l-1.75 2.25V9H13v6h1.5v-2.25L16.25 15H18z"
        />
      </svg>
    );
  }

  if (id === 'dolby') {
    return (
      <svg
        viewBox="0 0 24 24"
        role="img"
        aria-label="Dolby"
        xmlns="http://www.w3.org/2000/svg"
        className={`${className} text-white drop-shadow-[0_2px_8px_rgba(0,0,0,0.85)] select-none`}
      >
        <path
          fill="currentColor"
          d="M24,20.352V3.648H0v16.704H24z M18.433,5.806h2.736v12.387h-2.736c-2.839,0-5.214-2.767-5.214-6.194S15.594,5.806,18.433,5.806z M2.831,5.806h2.736c2.839,0,5.214,2.767,5.214,6.194s-2.374,6.194-5.214,6.194H2.831V5.806z"
        />
      </svg>
    );
  }

  if (id === 'dolby_atmos') {
    return (
      <svg
        viewBox="0 0 88 24"
        role="img"
        aria-label="Dolby Atmos"
        xmlns="http://www.w3.org/2000/svg"
        className={`${className} text-white drop-shadow-[0_2px_8px_rgba(0,0,0,0.85)] select-none`}
      >
        <path
          fill="currentColor"
          d="M24,20.352V3.648H0v16.704H24z M18.433,5.806h2.736v12.387h-2.736c-2.839,0-5.214-2.767-5.214-6.194S15.594,5.806,18.433,5.806z M2.831,5.806h2.736c2.839,0,5.214,2.767,5.214,6.194s-2.374,6.194-5.214,6.194H2.831V5.806z"
        />
        <text
          x="30"
          y="16.5"
          fill="currentColor"
          fontSize="11.5"
          fontWeight="700"
          letterSpacing="1.6"
          fontFamily="Inter, -apple-system, BlinkMacSystemFont, sans-serif"
        >
          ATMOS
        </text>
      </svg>
    );
  }

  if (id === 'dolby_vision') {
    return (
      <svg
        viewBox="0 0 90 24"
        role="img"
        aria-label="Dolby Vision"
        xmlns="http://www.w3.org/2000/svg"
        className={`${className} text-white drop-shadow-[0_2px_8px_rgba(0,0,0,0.85)] select-none`}
      >
        <path
          fill="currentColor"
          d="M24,20.352V3.648H0v16.704H24z M18.433,5.806h2.736v12.387h-2.736c-2.839,0-5.214-2.767-5.214-6.194S15.594,5.806,18.433,5.806z M2.831,5.806h2.736c2.839,0,5.214,2.767,5.214,6.194s-2.374,6.194-5.214,6.194H2.831V5.806z"
        />
        <text
          x="30"
          y="16.5"
          fill="currentColor"
          fontSize="11.5"
          fontWeight="700"
          letterSpacing="1.4"
          fontFamily="Inter, -apple-system, BlinkMacSystemFont, sans-serif"
        >
          VISION
        </text>
      </svg>
    );
  }

  // Bose SVG (cropped viewBox around vector artwork for crisp scale)
  return (
    <svg
      viewBox="0 10.2 24 3.6"
      role="img"
      aria-label="Bose"
      xmlns="http://www.w3.org/2000/svg"
      className={`${className} text-white drop-shadow-[0_2px_8px_rgba(0,0,0,0.85)] select-none`}
    >
      <path
        fill="currentColor"
        d="M14.051 10.555a.686.686 0 0 0-.588.34c-.11.194-.426.742-.54.936a.27.27 0 0 0 .236.409h1.873l-.336.582a.271.271 0 0 1-.24.142h-.29c-.097 0-.137-.105-.103-.168.035-.063.112-.194.112-.194h-1.698l-.246.426c-.115.2.038.416.233.416h3.173a.69.69 0 0 0 .598-.349c.121-.21.405-.706.528-.916a.27.27 0 0 0-.228-.42h-1.873l.346-.6a.274.274 0 0 1 .231-.125h.292c.096 0 .136.104.106.159a14.05 14.05 0 0 1-.118.204h1.696l.255-.44a.273.273 0 0 0-.24-.402h-3.179m-2.94.65a1307.162 1307.217 0 0 0-.936 1.622.275.275 0 0 1-.236.137h-.295c-.095 0-.138-.104-.102-.168l.94-1.629a.275.275 0 0 1 .236-.133h.295a.113.113 0 0 1 .098.171m1.597-.65h-3.17a.695.695 0 0 0-.593.337l-1.238 2.145c-.11.19.04.407.236.407h3.176c.256 0 .48-.145.593-.338l1.236-2.143a.272.272 0 0 0-.24-.408m-5.723.65-.243.42a.266.266 0 0 1-.233.134h-.9l.419-.725h.858c.089 0 .14.096.099.17M6.29 12.41l-.243.42a.266.266 0 0 1-.233.134h-.9l.42-.724h.857c.089 0 .14.095.099.17m1.902-1.855H4.61l-1.392 2.41H0v.48l6.599-.001c.24 0 .468-.125.595-.344l.41-.713c.086-.148-.005-.338-.163-.387a.698.698 0 0 0 .583-.337l.402-.698a.272.272 0 0 0-.234-.41m9.986 0-1.667 2.889h4.042l.277-.48h-2.346l.418-.724h2.346l.277-.48H19.18l.418-.726H24v-.479h-5.82z"
      />
    </svg>
  );
};

interface QualityBadgesProps {
  badges?: QualityBadgeId[];
  variant: 'hero' | 'popup';
  className?: string;
}

export const QualityBadges: React.FC<QualityBadgesProps> = ({
  badges,
  variant,
  className = '',
}) => {
  if (!badges || badges.length === 0) return null;

  const selected = QUALITY_BADGE_CATALOG.filter((b) => badges.includes(b.id));
  if (selected.length === 0) return null;

  const hasCustomJustify = /\bjustify-/.test(className);
  const defaultJustify = hasCustomJustify
    ? ''
    : variant === 'hero'
    ? 'justify-center md:justify-start'
    : 'justify-start';

  return (
    <div
      className={`flex flex-wrap items-center gap-x-4 sm:gap-x-5 gap-y-2 ${defaultJustify} ${className}`}
    >
      {selected.map((badge) => (
        <QualityBadgeIcon
          key={badge.id}
          id={badge.id}
          className={variant === 'hero' ? badge.heroClass : badge.popupClass}
        />
      ))}
    </div>
  );
};
