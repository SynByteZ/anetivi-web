import React from 'react';

export const BrandMark: React.FC<{ className?: string }> = ({ className = 'brandA' }) => (
  <svg viewBox="52 115 464 380" className={className} aria-hidden="true">
    <path
      fillRule="evenodd"
      fill="currentColor"
      stroke="none"
      d="M136 408L265 160H345L415 312Q270 347 136 408Z M275 240L342 285L275 329Z M112 451L124 429L246 390L213 451Z M325 366L421 324L481 451L364 451Z M72 444Q266 357 496 296Q300 388 72 444Z"
    />
  </svg>
);

const PATHS = {
  Home: 'M3 10.5 12 3 21 10.5V20A1 1 0 0 1 20 21H4A1 1 0 0 1 3 20ZM9 21V14H15V21',
  Browse: 'M4 7H20V19H4ZM8 3L12 7L16 3',
  'My List': 'M4 4H20V20H4ZM8 4V20M16 4V20M4 9H8M4 15H8M16 9H20M16 15H20',
  Schedule: 'M12 3V15M7 10L12 15L17 10M5 19H19',
  Profile: 'M7 8A5 5 0 1 0 17 8A5 5 0 1 0 7 8M3 22A9 7 0 0 1 21 22',
  search: 'M11 4A7 7 0 1 0 11 18A7 7 0 1 0 11 4M16.5 16.5L21 21',
  back: 'M15 5L8 12 15 19',
  chevronRight: 'M9 6L15 12L9 18',
  play: 'M6 3L21 12 6 21Z',
  tune: 'M3 7H13M17 7H21M3 17H7M11 17H21M13 5H17V9H13ZM7 15H11V19H7Z',
  gear: 'M12 8.5A3.5 3.5 0 1 0 12 15.5A3.5 3.5 0 1 0 12 8.5M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 1 1-4 0v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 1 1 0-4h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33H9a1.65 1.65 0 0 0 1-1.51V3a2 2 0 1 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82V9c.26.6.85 1 1.51 1H21a2 2 0 1 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1Z',
  info: 'M12 2A10 10 0 1 0 12 22A10 10 0 1 0 12 2ZM12 16V11M12 8H12.01',
  volumeOn: 'M11 5L6 9H2V15H6L11 19ZM15.54 8.46A5 5 0 0 1 15.54 15.54M19.07 4.93A10 10 0 0 1 19.07 19.07',
  volumeOff: 'M11 5L6 9H2V15H6L11 19ZM23 9L17 15M17 9L23 15',
  pause: 'M7 4H10V20H7ZM14 4H17V20H14Z',
  rewind: 'M11 19L2 12L11 5ZM22 19L13 12L22 5Z',
  forward: 'M13 5L22 12L13 19ZM2 5L11 12L2 19Z',
  fullscreen: 'M8 3H5A2 2 0 0 0 3 5V8M21 8V5A2 2 0 0 0 19 3H16M16 21H19A2 2 0 0 0 21 19V16M3 16V19A2 2 0 0 0 5 21H8',
  users: 'M17 21V19A4 4 0 0 0 13 15H5A4 4 0 0 0 1 19V21M9 11A4 4 0 1 0 9 3A4 4 0 1 0 9 11M23 21V19A4 4 0 0 0 20 15.13M16 3.13A4 4 0 0 1 16 10.87',
  history: 'M3 12A9 9 0 1 0 6 5.3L3 8M3 3V8H8M12 7V12L15 14',
  bookmark: 'M6 3H18V21L12 16.5L6 21Z',
  calendar: 'M3 6H21V21H3ZM7 3V8M17 3V8M3 11H21M8 15H10M14 15H16',
} as const;

export type IconName = keyof typeof PATHS;

export const Icon: React.FC<{ name: IconName }> = ({ name }) => (
  <svg viewBox="0 0 24 24" aria-hidden="true">
    <path
      d={PATHS[name]}
      fill={name === 'play' || name === 'pause' ? 'currentColor' : 'none'}
    />
  </svg>
);

export const MoodIcon: React.FC = () => (
  <svg viewBox="0 0 24 24" aria-hidden="true">
    <circle cx="12" cy="12" r="9" />
    <path d="M8 14 Q12 19 16 14 M9 9h.1 M15 9h.1" />
  </svg>
);
