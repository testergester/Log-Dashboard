/*
 * Edulog icons.
 * - <Icon name="home" />      → exact Iconly glyphs exported from the Figma file (rendered as a CSS mask
 *                               so they inherit `currentColor` and work in light & dark themes).
 * - <SvgIcon name="bell" />   → stroke icons drawn in the same Iconly "Light Outline" style
 *                               (24px grid, 1.6 stroke, round caps) for glyphs the file doesn't contain.
 */
import React from 'react';
import home from './assets/icons/home.svg';
import users from './assets/icons/users.svg';
import documentIcon from './assets/icons/document.svg';
import bookmark from './assets/icons/bookmark.svg';
import chat from './assets/icons/chat.svg';
import setting from './assets/icons/setting.svg';
import logout from './assets/icons/logout.svg';
import search from './assets/icons/search.svg';
import chevron from './assets/icons/chevron.svg';
import attachmentImage from './assets/icons/attachment-image.svg';
import attachmentDocument from './assets/icons/attachment-document.svg';
import logoMark from './assets/icons/logo-mark.svg';
import medalGold from './assets/icons/medal-gold.svg';
import medalSilver from './assets/icons/medal-silver.svg';
import medalBronze from './assets/icons/medal-bronze.svg';

export const figmaIcons = {
  home, users, document: documentIcon, bookmark, chat, setting, logout, search, chevron,
  image: attachmentImage, file: attachmentDocument, logo: logoMark,
};

export const medals = {gold: medalGold, silver: medalSilver, bronze: medalBronze};

const cx = (...parts) => parts.filter(Boolean).join(' ');

/** Figma glyph. size: 'xs' | 'sm' | 'md' | 'lg' or a number of px. */
export function Icon({name, size = 'md', className, style, label, ...rest}) {
  const src = figmaIcons[name];
  if (!src) throw new Error(`Unknown Edulog icon "${name}"`);
  const sizeClass = typeof size === 'string' && size !== 'md' ? `edu-icon--${size}` : null;
  return (
    <span
      className={cx('edu-icon', sizeClass, className)}
      style={{'--edu-icon': `url("${src}")`, ...(typeof size === 'number' ? {'--edu-icon-size': `${size}px`} : null), ...style}}
      role={label ? 'img' : undefined}
      aria-label={label}
      aria-hidden={label ? undefined : true}
      {...rest}
    />
  );
}

const paths = {
  bell: <><path d="M12 3.5a5.5 5.5 0 0 0-5.5 5.5v3.2c0 .7-.2 1.4-.6 2l-1.1 1.7c-.5.8.1 1.8 1 1.8h12.4c.9 0 1.5-1 1-1.8l-1.1-1.7c-.4-.6-.6-1.3-.6-2V9A5.5 5.5 0 0 0 12 3.5Z" /><path d="M9.8 20.2a2.4 2.4 0 0 0 4.4 0" /></>,
  sun: <><circle cx="12" cy="12" r="4" /><path d="M12 2.5v2M12 19.5v2M4.6 4.6 6 6M18 18l1.4 1.4M2.5 12h2M19.5 12h2M4.6 19.4 6 18M18 6l1.4-1.4" /></>,
  moon: <path d="M20.5 14.6A8.5 8.5 0 0 1 9.4 3.5a8.5 8.5 0 1 0 11.1 11.1Z" />,
  plus: <path d="M12 5v14M5 12h14" />,
  minus: <path d="M5 12h14" />,
  close: <path d="m6 6 12 12M18 6 6 18" />,
  check: <path d="m5 12.5 4.5 4.5L19 7.5" />,
  info: <><circle cx="12" cy="12" r="9" /><path d="M12 11v5.5M12 7.6v.1" /></>,
  warning: <><path d="M10.3 4.1 2.9 17a2 2 0 0 0 1.7 3h14.8a2 2 0 0 0 1.7-3L13.7 4.1a2 2 0 0 0-3.4 0Z" /><path d="M12 9.5v4M12 16.6v.1" /></>,
  danger: <><circle cx="12" cy="12" r="9" /><path d="m9 9 6 6M15 9l-6 6" /></>,
  calendar: <><rect x="3.5" y="5" width="17" height="15.5" rx="3.5" /><path d="M3.5 10h17M8 3v4M16 3v4" /></>,
  clock: <><circle cx="12" cy="12" r="9" /><path d="M12 7.5V12l3 2" /></>,
  location: <><path d="M12 21s-7-6.1-7-11.5a7 7 0 0 1 14 0C19 14.9 12 21 12 21Z" /><circle cx="12" cy="9.5" r="2.5" /></>,
  edit: <><path d="M4 20h4L19 9a2.8 2.8 0 0 0-4-4L4 16v4Z" /><path d="m13.5 6.5 4 4" /></>,
  trash: <><path d="M4.5 6.5h15M9.5 6.5V4.5h5v2M6.5 6.5l1 13h9l1-13M10 10.5v5.5M14 10.5v5.5" /></>,
  archive: <><rect x="3.5" y="4" width="17" height="4.5" rx="1.5" /><path d="M5 8.5v9.5a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8.5M10 12.5h4" /></>,
  download: <path d="M12 4v11M7.5 10.5 12 15l4.5-4.5M5 19.5h14" />,
  upload: <path d="M12 15V4M7.5 8.5 12 4l4.5 4.5M5 19.5h14" />,
  filter: <path d="M4 5.5h16l-6 7.5v5l-4 2v-7L4 5.5Z" />,
  more: <><circle cx="5.5" cy="12" r="1" /><circle cx="12" cy="12" r="1" /><circle cx="18.5" cy="12" r="1" /></>,
  star: <path d="m12 3 2.7 5.6 6.1.9-4.4 4.3 1 6.1L12 17l-5.4 2.9 1-6.1L3.2 9.5l6.1-.9L12 3Z" />,
  chart: <path d="M4 19.5h16M7 16v-5M12 16V6M17 16V9.5" />,
  user: <><circle cx="12" cy="8" r="4" /><path d="M4.5 20.5a7.5 7.5 0 0 1 15 0" /></>,
  attendance: <><rect x="4" y="3.5" width="16" height="17" rx="3" /><path d="m8.5 12 2.3 2.3 4.7-4.6" /></>,
  arrowLeft: <path d="M19 12H5M11 6l-6 6 6 6" />,
  arrowRight: <path d="M5 12h14M13 6l6 6-6 6" />,
  chevronUp: <path d="m18 15-6-6-6 6" />,
  chevronDown: <path d="m6 9 6 6 6-6" />,
  chevronRight: <path d="m9 6 6 6-6 6" />,
  chevronLeft: <path d="m15 6-6 6 6 6" />,
  sparkle: <path d="m12 3 2 6.5L20.5 12 14 14l-2 7-2-7-6.5-2L10 9.5 12 3Z" />,
  book: <><path d="M4 5.5A2.5 2.5 0 0 1 6.5 3H20v15H6.5A2.5 2.5 0 0 0 4 20.5v-15Z" /><path d="M4 20.5A2.5 2.5 0 0 1 6.5 18H20v3H6.5" /></>,
  document: <><path d="M7 3.5h7l4.5 4.5v11.5a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2v-14a2 2 0 0 1 2-2Z" /><path d="M14 3.5V8h4.5M8.5 12h7M8.5 15.5h5" /></>,
};

export const svgIconNames = Object.keys(paths);

export function SvgIcon({name, size, className, label, style, ...rest}) {
  const body = paths[name];
  if (!body) {
    if (figmaIcons[name]) {
      return <Icon name={name} size={size} className={className} label={label} style={style} {...rest} />;
    }
    throw new Error(`Unknown Edulog svg icon "${name}"`);
  }
  return (
    <svg
      className={cx('edu-svg-icon', className)}
      viewBox="0 0 24 24"
      style={size ? {'--edu-icon-size': `${size}px`, ...style} : style}
      role={label ? 'img' : undefined}
      aria-label={label}
      aria-hidden={label ? undefined : true}
      focusable="false"
      {...rest}
    >
      {body}
    </svg>
  );
}
