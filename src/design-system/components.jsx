/*
 * Edulog React components.
 * Thin wrappers over the framework-agnostic classes in components.css.
 * Import once per page:
 *   import './design-system/tokens.css';
 *   import './design-system/components.css';
 *   import {Button, Card, …} from './design-system/components.jsx';
 * Wrap the subtree in <EduRoot> (adds the `.edu` scope and theme attribute).
 */
import React, {createContext, useCallback, useContext, useEffect, useId, useMemo, useRef, useState} from 'react';
import {Icon, SvgIcon, medals} from './icons.jsx';
import {buildBellPeriods} from '../grading-rules.js';
import welcomeArt from './assets/welcome-illustration.png';
import waveEmoji from './assets/wave.png';

export {Icon, SvgIcon, medals};

const cx = (...parts) => parts.filter(Boolean).join(' ');

/* ------------------------------------------------------------------ */
/* Theme                                                               */
/* ------------------------------------------------------------------ */
const ThemeContext = createContext({theme: 'light', setTheme: () => {}});
export const useEduTheme = () => useContext(ThemeContext);

/** Root scope. `theme` is controlled or defaults to the saved/OS preference. */
export function EduRoot({theme: controlled, defaultTheme, children, className, as: Tag = 'div', applyToDocument = true, ...rest}) {
  const [internal, setInternal] = useState(() => {
    if (defaultTheme) return defaultTheme;
    try { const saved = localStorage.getItem('edu-theme'); if (saved) return saved; } catch {}
    return window.matchMedia?.('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
  });
  const theme = controlled ?? internal;
  const setTheme = useCallback((next) => {
    setInternal(next);
    try { localStorage.setItem('edu-theme', next); } catch {}
  }, []);
  useEffect(() => {
    if (applyToDocument) document.documentElement.dataset.eduTheme = theme;
  }, [theme, applyToDocument]);
  const value = useMemo(() => ({theme, setTheme}), [theme, setTheme]);
  return (
    <ThemeContext.Provider value={value}>
      <Tag className={cx('edu', className)} data-edu-theme={theme} {...rest}>
        <ToastProvider>{children}</ToastProvider>
      </Tag>
    </ThemeContext.Provider>
  );
}

export function ThemeToggle({className}) {
  const {theme, setTheme} = useEduTheme();
  const dark = theme === 'dark';
  return (
    <button type="button" role="switch" aria-checked={dark} aria-label="Dark mode" className={cx('edu-theme-toggle', className)} onClick={() => setTheme(dark ? 'light' : 'dark')}>
      <SvgIcon name="sun" className="edu-theme-toggle__sun" />
      <span className="edu-theme-toggle__track"><span className="edu-theme-toggle__thumb" /></span>
      <SvgIcon name="moon" className="edu-theme-toggle__moon" />
    </button>
  );
}

/* ------------------------------------------------------------------ */
/* Layout & navigation (from Figma)                                    */
/* ------------------------------------------------------------------ */
export const AppShell = ({sidebar, rail, children, className}) => (
  <div className={cx('edu-app', !rail && 'edu-app--no-rail', className)}>
    {sidebar}
    <main className="edu-main">{children}</main>
    {rail}
  </div>
);

export const Logo = ({label = 'Edulog', href = '#'}) => (
  <a className="edu-logo" href={href}><Icon name="logo" /><span className="edu-logo__text">{label}</span></a>
);

export function Sidebar({children, footer, logo = <Logo />, label = 'Main', collapsible = false}) {
  return (
    <aside className={cx('edu-sidebar', collapsible && 'edu-sidebar--collapsible')}>
      {logo}
      <nav className="edu-nav" aria-label={label}>
        <div className="edu-nav__links">{children}</div>
        {footer && <div className="edu-nav__footer">{footer}</div>}
      </nav>
    </aside>
  );
}

export const Rail = ({children, className}) => <aside className={cx('edu-rail', className)}>{children}</aside>;

/** Sidebar link. icon = Figma icon name. tone="danger" for Sign out. */
export function NavItem({icon, children, active, count, tone, href, onClick, ...rest}) {
  const Tag = href ? 'a' : 'button';
  const textLabel = typeof children === 'string' ? children : undefined;
  return (
    <Tag
      className={cx('edu-nav-item', tone === 'danger' && 'edu-nav-item--danger')}
      aria-current={active ? 'page' : undefined}
      aria-label={rest['aria-label'] || textLabel}
      href={href}
      type={href ? undefined : 'button'}
      onClick={onClick}
      {...rest}
    >
      {icon && <Icon name={icon} />}
      <span className="edu-nav-item__label">{children}</span>
      {count ? <CountBadge>{count}</CountBadge> : null}
    </Tag>
  );
}

export const TopBar = ({children}) => <header className="edu-topbar">{children}</header>;

export function SearchField({
  placeholder = 'Search Courses, Documents, Activities...',
  label = 'Search',
  muted,
  collapsible = true,
  className,
  value,
  onKeyDown,
  ...rest
}) {
  const [expanded, setExpanded] = useState(false);
  const rootRef = useRef(null);
  const inputRef = useRef(null);
  const triggerRef = useRef(null);

  const hasValue = Boolean(value && String(value).trim());

  const openSearch = () => {
    setExpanded(true);
    requestAnimationFrame(() => inputRef.current?.focus());
  };

  const closeSearch = ({restoreFocus = false} = {}) => {
    setExpanded(false);
    if (restoreFocus) {
      requestAnimationFrame(() => triggerRef.current?.focus());
    }
  };

  useEffect(() => {
    if (!expanded) return undefined;
    const onPointerDown = (e) => {
      if (rootRef.current && !rootRef.current.contains(e.target)) {
        setExpanded(false);
      }
    };
    document.addEventListener('pointerdown', onPointerDown);
    return () => document.removeEventListener('pointerdown', onPointerDown);
  }, [expanded]);

  const handleKeyDown = (e) => {
    onKeyDown?.(e);
    if (!e.defaultPrevented && e.key === 'Escape' && expanded) {
      e.preventDefault();
      closeSearch({restoreFocus: true});
    }
  };

  return (
    <div
      ref={rootRef}
      className={cx(
        'edu-search',
        muted && 'edu-search--muted',
        collapsible && 'edu-search--collapsible',
        expanded && 'is-expanded',
        className,
      )}
    >
      {collapsible && (
        <button
          ref={triggerRef}
          type="button"
          className="edu-search__trigger"
          aria-label={hasValue ? `${label} (active filter)` : label}
          aria-expanded={expanded}
          onClick={openSearch}
        >
          <Icon name="search" />
          {hasValue && <span className="edu-search__dot" aria-hidden="true" />}
        </button>
      )}
      <label className="edu-search__field">
        <Icon name="search" />
        <span className="edu-visually-hidden">{label}</span>
        <input
          ref={inputRef}
          type="search"
          placeholder={placeholder}
          value={value}
          onKeyDown={handleKeyDown}
          {...rest}
        />
      </label>
      {collapsible && (
        <button
          type="button"
          className="edu-search__close"
          aria-label="Close search"
          onClick={() => closeSearch({restoreFocus: true})}
        >
          <SvgIcon name="close" />
        </button>
      )}
    </div>
  );
}

export function IconButton({label, icon, svgIcon, dot, variant, size, rounded, className, children, ...rest}) {
  return (
    <button type="button" aria-label={label}
      className={cx('edu-icon-btn', variant && `edu-icon-btn--${variant}`, size === 'sm' && 'edu-icon-btn--sm', rounded && 'edu-icon-btn--round', className)} {...rest}>
      {icon && <Icon name={icon} />}
      {svgIcon && <SvgIcon name={svgIcon} />}
      {children}
      {dot && <span className="edu-dot" aria-hidden="true" />}
    </button>
  );
}

export function ProfileChip({name, src, initials, color, ...rest}) {
  return (
    <button type="button" className="edu-profile-chip" aria-haspopup="menu" {...rest}>
      <Avatar name={name} src={src} initials={initials} color={color} />
      <span>{name}</span>
      <Icon name="chevron" />
    </button>
  );
}

/* ------------------------------------------------------------------ */
/* Data display (from Figma)                                           */
/* ------------------------------------------------------------------ */
const AVATAR_TONES = ['orange', 'pink', 'green', 'blue'];
const initialsOf = (name = '') => name.trim().split(/\s+/).slice(0, 2).map((p) => p[0]).join('');
const toneOf = (name = '') => AVATAR_TONES[[...name].reduce((a, c) => a + c.charCodeAt(0), 0) % AVATAR_TONES.length];

export function Avatar({name, src, initials, color, size, className}) {
  return (
    <span className={cx('edu-avatar', `edu-avatar--${color || toneOf(name)}`, size && `edu-avatar--${size}`, className)} title={name}>
      {src ? <img src={src} alt="" /> : (initials || initialsOf(name))}
    </span>
  );
}

export const CountBadge = ({children, size}) => <span className={cx('edu-count', size === 'sm' && 'edu-count--sm')}>{children}</span>;

export function Card({title, action, children, footer, variant, className, as: Tag = 'section', ...rest}) {
  const headingId = useId();
  return (
    <Tag className={cx('edu-card', variant && `edu-card--${variant}`, className)} aria-labelledby={title ? headingId : undefined} {...rest}>
      {(title || action) && (
        <div className="edu-card__header">
          {title && <h2 className="edu-card__title" id={headingId}>{title}</h2>}
          {action}
        </div>
      )}
      <div className="edu-card__body">{children}</div>
      {footer && <div className="edu-card__footer">{footer}</div>}
    </Tag>
  );
}

export const LinkButton = ({children, href, ...rest}) => href
  ? <a className="edu-link" href={href} {...rest}>{children}</a>
  : <button type="button" className="edu-link" {...rest}>{children}</button>;

/** Compact text dropdown ("Overall ▾"). */
export function FilterSelect({options, value, onChange, label}) {
  return (
    <label className="edu-filter" style={{position: 'relative'}}>
      <span className="edu-visually-hidden">{label}</span>
      <span aria-hidden="true">{options.find((o) => o.value === value)?.label}</span>
      <select value={value} onChange={(e) => onChange?.(e.target.value)} style={{position: 'absolute', inset: 0, opacity: 0, cursor: 'pointer'}}>
        {options.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
      </select>
    </label>
  );
}

export function Hero({title, children, art = welcomeArt, emoji = waveEmoji}) {
  return (
    <section className="edu-hero">
      <div className="edu-hero__content">
        <h1 className="edu-hero__title">{title}{emoji && <img src={emoji} alt="" />}</h1>
        <p className="edu-hero__text">{children}</p>
      </div>
      {art && <img className="edu-hero__art" src={art} alt="" />}
    </section>
  );
}

export const ScrollArea = ({children, maxHeight, className, ...rest}) => (
  <div className={cx('edu-scroll', className)} style={{maxHeight}} tabIndex={0} {...rest}>{children}</div>
);

export function ProgressRing({value, size, label}) {
  const v = Math.max(0, Math.min(100, Math.round(value)));
  return (
    <span className={cx('edu-ring', size === 'lg' && 'edu-ring--lg')} style={{'--value': v}} role="progressbar" aria-valuenow={v} aria-valuemin={0} aria-valuemax={100} aria-label={label}>
      <span>{v}%</span>
    </span>
  );
}

export const ProgressItem = ({title, meta, value}) => (
  <div className="edu-progress-item">
    <div>
      <div className="edu-progress-item__title">{title}</div>
      <div className="edu-progress-item__meta">{meta}</div>
    </div>
    <ProgressRing value={value} label={`${title} completion`} />
  </div>
);

export function LinearProgress({value, tone, label}) {
  const v = Math.max(0, Math.min(100, value));
  return <div className={cx('edu-progress', tone && `edu-progress--${tone}`)} style={{'--value': v}} role="progressbar" aria-valuenow={v} aria-valuemin={0} aria-valuemax={100} aria-label={label} />;
}

/** rank: 1 | 2 | 3 | other — first three get gold/silver/bronze. */
export function RankRow({rank, name, score, color}) {
  const tier = ['gold', 'silver', 'bronze'][rank - 1];
  return (
    <div className={cx('edu-rank-row', tier && `edu-rank-row--${tier}`)}>
      <Avatar name={name} color={color} />
      <div className="edu-rank-row__text">
        <div className="edu-rank-row__name">{name}</div>
        <div className="edu-rank-row__score">{score}</div>
      </div>
      {tier && <img className="edu-rank-row__medal" src={medals[tier]} alt={`Rank ${rank}`} />}
    </div>
  );
}

export const Chip = ({children, icon, tone, size, onRemove, as, ...rest}) => {
  const Tag = as || (rest.onClick ? 'button' : 'span');
  return (
    <Tag className={cx('edu-chip', tone && `edu-chip--${tone}`, size === 'lg' && 'edu-chip--lg')} type={Tag === 'button' ? 'button' : undefined} {...rest}>
      {icon && <Icon name={icon} />}
      {children}
      {onRemove && <button type="button" className="edu-chip__remove" aria-label="Remove" onClick={onRemove}><SvgIcon name="close" size={10} /></button>}
    </Tag>
  );
};

export function MessageItem({name, time, preview, attachments = [], unread, color}) {
  return (
    <article className={cx('edu-message', unread && 'edu-message--unread')}>
      <Avatar name={name} color={color} />
      <h3 className="edu-message__name">{name}</h3>
      <time className="edu-message__time">{time}</time>
      <p className="edu-message__preview">{preview}</p>
      {attachments.length > 0 && (
        <div className="edu-message__attachments">
          {attachments.map((a) => <Chip key={a.name} icon={a.type === 'image' ? 'image' : 'file'} as="a" href={a.href || '#'}>{a.name}</Chip>)}
        </div>
      )}
    </article>
  );
}

export function ActivityCard({day, title, when, time, where, color = 'blue', href, onClick}) {
  const Tag = href ? 'a' : 'button';
  return (
    <Tag className={cx('edu-activity', `edu-activity--${color}`)} href={href} type={href ? undefined : 'button'} onClick={onClick}>
      <span className="edu-activity__date">{day}</span>
      <span className="edu-activity__body">
        <span className="edu-activity__title">{title}</span>
        <span className="edu-activity__when">{when}{time && <><span className="edu-meta-dot" />{time}</>}</span>
        <span className="edu-activity__where">{where}</span>
      </span>
      <Icon name="chevron" className="edu-activity__chevron" />
    </Tag>
  );
}

const WEEKDAYS = ['Mo', 'Tu', 'We', 'Th', 'Fr', 'Sa', 'Su'];
const pad = (n) => String(n).padStart(2, '0');
const isoOf = (y, m, d) => `${y}-${pad(m + 1)}-${pad(d)}`;

/**
 * Month calendar (Monday first).
 * events: { 'YYYY-MM-DD': 'pink' | 'green' | 'orange' | 'blue' }
 * range: ['YYYY-MM-DD','YYYY-MM-DD'] highlighted softly (like 9–10 in the design).
 */
export function Calendar({title, month: controlledMonth, defaultMonth = new Date(), selected, onSelect, events = {}, range, today = new Date()}) {
  const [month, setMonth] = useState(() => new Date(defaultMonth.getFullYear(), defaultMonth.getMonth(), 1));
  const view = controlledMonth || month;
  const y = view.getFullYear(); const m = view.getMonth();
  const first = (new Date(y, m, 1).getDay() + 6) % 7;
  const days = new Date(y, m + 1, 0).getDate();
  const todayIso = isoOf(today.getFullYear(), today.getMonth(), today.getDate());
  const cells = [...Array(first).fill(null), ...Array.from({length: days}, (_, i) => i + 1)];
  const shift = (delta) => setMonth(new Date(y, m + delta, 1));
  const label = view.toLocaleString('en', {month: 'long', year: 'numeric'});
  return (
    <div className="edu-calendar">
      <div className="edu-calendar__header">
        {title ? <h2 className="edu-section-title">{title}</h2> : null}
        <span className="edu-calendar__nav" style={title ? {alignItems: 'center'} : {width: '100%', justifyContent: 'space-between', alignItems: 'center'}}>
          <span className="edu-calendar__month" aria-live="polite">{label}</span>
          <span className="edu-calendar__nav">
            <IconButton size="sm" variant="neutral" svgIcon="chevronLeft" label="Previous month" onClick={() => shift(-1)} />
            <IconButton size="sm" variant="neutral" svgIcon="chevronRight" label="Next month" onClick={() => shift(1)} />
          </span>
        </span>
      </div>
      <div className="edu-calendar__grid" role="grid" aria-label={label}>
        {WEEKDAYS.map((d) => <span key={d} className="edu-calendar__weekday" role="columnheader">{d}</span>)}
        {cells.map((d, i) => {
          if (!d) return <span key={`x${i}`} className="edu-calendar__day is-outside" aria-hidden="true" />;
          const iso = isoOf(y, m, d);
          const tone = events[iso];
          const inRange = range && iso >= range[0] && iso <= range[1];
          return (
            <button key={iso} type="button" role="gridcell"
              className={cx('edu-calendar__day', tone && `edu-calendar__day--${tone}`, inRange && 'is-in-range', selected === iso && 'is-selected')}
              aria-current={iso === todayIso ? 'date' : undefined} aria-selected={selected === iso}
              onClick={() => onSelect?.(iso)}>{d}</button>
          );
        })}
      </div>
    </div>
  );
}

/** Smooth area chart (Performance card). data: [{label, value}] */
export function AreaChart({data, min = 0, max = 4, step = 0.5, height = 250, width = 414, pad: padOverride, label = 'Chart'}) {
  const gradId = useId().replace(/:/g, '');
  const pad = {l: 28, r: 8, t: 8, b: 22, ...padOverride};
  const iw = width - pad.l - pad.r; const ih = height - pad.t - pad.b;
  const X = (i) => pad.l + (data.length === 1 ? iw / 2 : (i / (data.length - 1)) * iw);
  const Y = (v) => pad.t + ih - ((v - min) / (max - min)) * ih;
  const pts = data.map((d, i) => [X(i), Y(d.value)]);
  let line = pts.length ? `M${pts[0][0]},${pts[0][1]}` : '';
  for (let i = 0; i < pts.length - 1; i++) {
    const p0 = pts[i - 1] || pts[i]; const p1 = pts[i]; const p2 = pts[i + 1]; const p3 = pts[i + 2] || p2;
    const c1 = [p1[0] + (p2[0] - p0[0]) / 6, p1[1] + (p2[1] - p0[1]) / 6];
    const c2 = [p2[0] - (p3[0] - p1[0]) / 6, p2[1] - (p3[1] - p1[1]) / 6];
    line += ` C${c1[0]},${c1[1]} ${c2[0]},${c2[1]} ${p2[0]},${p2[1]}`;
  }
  const area = pts.length ? `${line} L${pts.at(-1)[0]},${pad.t + ih} L${pts[0][0]},${pad.t + ih} Z` : '';
  const ticks = []; for (let v = min; v <= max + 1e-9; v += step) ticks.push(+v.toFixed(2));
  return (
    <svg className="edu-chart" viewBox={`0 0 ${width} ${height}`} role="img" aria-label={label}>
      <defs>
        <linearGradient id={gradId} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" className="edu-chart__area-start" />
          <stop offset="1" className="edu-chart__area-end" />
        </linearGradient>
      </defs>
      {ticks.map((t) => <g key={t}><line className="edu-chart__grid" x1={pad.l} x2={width - pad.r} y1={Y(t)} y2={Y(t)} /><text className="edu-chart__axis" x={pad.l - 8} y={Y(t) + 3} textAnchor="end">{t}</text></g>)}
      {data.map((d, i) => <g key={i}><line className="edu-chart__grid" x1={X(i)} x2={X(i)} y1={pad.t} y2={pad.t + ih} /><text className="edu-chart__axis" x={X(i)} y={height - 4} textAnchor="middle">{d.label}</text></g>)}
      <path d={area} fill={`url(#${gradId})`} />
      <path d={line} className="edu-chart__line" />
      {pts.map(([x, yy], i) => <circle key={i} className="edu-chart__point" cx={x} cy={yy} r="3.5"><title>{`${data[i].label}: ${data[i].value}`}</title></circle>)}
    </svg>
  );
}

/* ------------------------------------------------------------------ */
/* NEW components (derived from the Figma visual language)             */
/* ------------------------------------------------------------------ */
export function Button({variant = 'primary', size, block, pill, loading, icon, iconRight, children, className, type = 'button', ...rest}) {
  return (
    <button type={type}
      className={cx('edu-btn', variant !== 'primary' && `edu-btn--${variant}`, size && `edu-btn--${size}`, block && 'edu-btn--block', pill && 'edu-btn--pill', !children && 'edu-btn--icon', loading && 'is-loading', className)}
      aria-busy={loading || undefined} {...rest}>
      {icon && <SvgIcon name={icon} size={18} />}
      {children}
      {iconRight && <SvgIcon name={iconRight} size={18} />}
    </button>
  );
}

/** Label + control + hint/error. Pass a single control as child; ids are wired automatically. */
export function Field({label, hint, error, optional, counter, children, className}) {
  const id = useId();
  const hintId = `${id}-hint`;
  const control = React.Children.only(children);
  return (
    <div className={cx('edu-field', error && 'edu-field--error', className)}>
      {label && <label className="edu-label" htmlFor={id}>{label}{optional && <span className="edu-label__optional"> (optional)</span>}</label>}
      {React.cloneElement(control, {id, 'aria-describedby': hint || error ? hintId : undefined, 'aria-invalid': error ? true : undefined})}
      {error ? <span id={hintId} className="edu-error-text">{error}</span> : hint && <span id={hintId} className="edu-hint">{hint}</span>}
      {counter && <span className="edu-counter">{counter}</span>}
    </div>
  );
}

export const Input = React.forwardRef(function Input({icon, className, ...rest}, ref) {
  const input = <input ref={ref} className={cx('edu-input', className)} {...rest} />;
  return icon ? <span className="edu-input-group"><SvgIcon name={icon} />{input}</span> : input;
});
export const Textarea = React.forwardRef((props, ref) => <textarea ref={ref} {...props} className={cx('edu-textarea', props.className)} />);
export const Select = React.forwardRef(({options = [], children, ...props}, ref) => (
  <select ref={ref} {...props} className={cx('edu-select', props.className)}>
    {options.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
    {children}
  </select>
));

export function Checkbox({label, indeterminate, ...rest}) {
  const ref = useRef(null);
  useEffect(() => { if (ref.current) ref.current.indeterminate = !!indeterminate; }, [indeterminate]);
  return <label className="edu-check"><input ref={ref} type="checkbox" {...rest} />{label}</label>;
}
export const Radio = ({label, ...rest}) => <label className="edu-check"><input type="radio" {...rest} />{label}</label>;
export const Switch = ({label, ...rest}) => <label className="edu-switch"><input type="checkbox" role="switch" {...rest} />{label}</label>;

/** options: [{value, label, tone?}] — tone maps to present/late/absent/excused colours. */
export function SegmentedControl({options, value, onChange, label, size}) {
  return (
    <div className={cx('edu-segmented', size === 'sm' && 'edu-segmented--sm')} role="radiogroup" aria-label={label}>
      {options.map((o) => (
        <button key={o.value} type="button" role="radio" aria-checked={value === o.value} title={o.title}
          className={cx('edu-segmented__option', o.tone && `edu-segmented__option--${o.tone}`)} onClick={() => onChange?.(o.value)}>
          {o.label}
        </button>
      ))}
    </div>
  );
}

export const ATTENDANCE_OPTIONS = [
  {value: 'present', label: 'P', title: 'Present', tone: 'present'},
  {value: 'late', label: 'L', title: 'Late', tone: 'late'},
  {value: 'absent', label: 'A', title: 'Absent', tone: 'absent'},
  {value: 'excused', label: 'E', title: 'Excused', tone: 'excused'},
];
export const AttendanceToggle = ({value, onChange, student, size = 'sm', long}) => (
  <SegmentedControl size={size} label={`Attendance${student ? ` for ${student}` : ''}`} value={value} onChange={onChange}
    options={long ? ATTENDANCE_OPTIONS.map((o) => ({...o, label: o.title})) : ATTENDANCE_OPTIONS} />
);

/** Participation points (−1 / 0 / +1 by default). */
export function Stepper({value, onChange, min = -1, max = 1, label = 'Participation', disabled}) {
  const shown = value > 0 ? `+${value}` : String(value);
  return (
    <div className="edu-stepper" data-value={value} role="group" aria-label={label}>
      <button type="button" aria-label="Decrease" disabled={disabled || value <= min} onClick={() => onChange(value - 1)}><SvgIcon name="minus" size={14} /></button>
      <output aria-live="polite">{shown}</output>
      <button type="button" aria-label="Increase" disabled={disabled || value >= max} onClick={() => onChange(value + 1)}><SvgIcon name="plus" size={14} /></button>
    </div>
  );
}

export function Tabs({tabs, value, onChange, variant, label}) {
  const onKey = (e) => {
    const i = tabs.findIndex((t) => t.value === value);
    const next = e.key === 'ArrowRight' ? i + 1 : e.key === 'ArrowLeft' ? i - 1 : null;
    if (next === null) return;
    const t = tabs[(next + tabs.length) % tabs.length];
    onChange(t.value);
    e.currentTarget.querySelector(`[data-value="${t.value}"]`)?.focus();
  };
  return (
    <div className={cx('edu-tabs', variant === 'pill' && 'edu-tabs--pill')} role="tablist" aria-label={label} onKeyDown={onKey}>
      {tabs.map((t) => (
        <button key={t.value} data-value={t.value} type="button" role="tab" className="edu-tab" aria-selected={value === t.value} tabIndex={value === t.value ? 0 : -1} onClick={() => onChange(t.value)}>
          {t.label}{t.count != null && <CountBadge size="sm">{t.count}</CountBadge>}
        </button>
      ))}
    </div>
  );
}

export const Badge = ({tone, dot, children, className}) => (
  <span className={cx('edu-badge', tone && `edu-badge--${tone}`, dot && 'edu-badge--dot', className)}>{children}</span>
);

/** Lesson status → badge tone (Done / Skipped / Late / Cancelled). */
const LESSON_TONE = {done: 'success', skipped: 'neutral', late: 'warning', cancelled: 'danger'};
export const LessonStatusBadge = ({status}) => <Badge dot tone={LESSON_TONE[status?.toLowerCase()]}>{status}</Badge>;

const ALERT_ICON = {info: 'info', success: 'check', warning: 'warning', danger: 'danger'};
export function Alert({tone = 'info', title, children, action}) {
  return (
    <div className={cx('edu-alert', tone !== 'info' && `edu-alert--${tone}`)} role={tone === 'danger' ? 'alert' : 'status'}>
      <SvgIcon name={ALERT_ICON[tone]} />
      <div className="edu-alert__body">{title && <strong className="edu-alert__title">{title}</strong>}{children}</div>
      {action}
    </div>
  );
}

/* Toasts */
const ToastContext = createContext(() => {});
export const useToast = () => useContext(ToastContext);
export function ToastProvider({children}) {
  const [toasts, setToasts] = useState([]);
  const dismiss = useCallback((id) => setToasts((t) => t.filter((x) => x.id !== id)), []);
  const push = useCallback(({title, message, tone = 'info', duration = 4000}) => {
    const id = Math.random().toString(36).slice(2);
    setToasts((t) => [...t, {id, title, message, tone}]);
    if (duration) setTimeout(() => dismiss(id), duration);
    return id;
  }, [dismiss]);
  return (
    <ToastContext.Provider value={push}>
      {children}
      <div className="edu-toast-region" role="region" aria-label="Notifications" aria-live="polite">
        {toasts.map((t) => (
          <div key={t.id} className={cx('edu-toast', t.tone !== 'info' && `edu-toast--${t.tone}`)}>
            <span className="edu-toast__icon"><SvgIcon name={ALERT_ICON[t.tone] === 'danger' ? 'close' : ALERT_ICON[t.tone]} /></span>
            <div className="edu-toast__body"><strong className="edu-toast__title">{t.title}</strong>{t.message}</div>
            <IconButton size="sm" variant="neutral" svgIcon="close" label="Dismiss" onClick={() => dismiss(t.id)} />
          </div>
        ))}
      </div>
    </ToastContext.Provider>
  );
}

/** Modal built on native <dialog> (focus trap, Esc and backdrop handled by the browser). */
export function Modal({open, onClose, title, subtitle, children, footer, size}) {
  const ref = useRef(null);
  const titleId = useId();
  useEffect(() => {
    const d = ref.current; if (!d) return;
    if (open && !d.open) d.showModal();
    if (!open && d.open) d.close();
  }, [open]);
  return (
    <dialog ref={ref} className={cx('edu-modal', size === 'lg' && 'edu-modal--lg')}
      onCancel={(e) => { e.preventDefault(); onClose?.(); }}
      onClick={(e) => { if (e.target === ref.current) onClose?.(); }} aria-labelledby={titleId}>
      <div className="edu-modal__header">
        <div><h2 className="edu-modal__title" id={titleId}>{title}</h2>{subtitle && <p className="edu-modal__subtitle">{subtitle}</p>}</div>
        <IconButton size="sm" variant="neutral" svgIcon="close" label="Close" onClick={onClose} />
      </div>
      <div className="edu-modal__body">{children}</div>
      {footer && <div className="edu-modal__footer">{footer}</div>}
    </dialog>
  );
}

export const Tooltip = ({content, children}) => React.cloneElement(React.Children.only(children), {'data-edu-tooltip': content});

/** Dropdown menu. items: [{label, icon?, onSelect, tone?} | 'separator'] */
export function Menu({trigger, items, label = 'Menu'}) {
  const [open, setOpen] = useState(false);
  const ref = useRef(null);
  useEffect(() => {
    if (!open) return;
    const close = (e) => { if (!ref.current?.contains(e.target) || e.key === 'Escape') setOpen(false); };
    document.addEventListener('pointerdown', close); document.addEventListener('keydown', close);
    return () => { document.removeEventListener('pointerdown', close); document.removeEventListener('keydown', close); };
  }, [open]);
  return (
    <span className="edu-menu-anchor" ref={ref}>
      {React.cloneElement(trigger, {'aria-expanded': open, 'aria-haspopup': 'menu', onClick: () => setOpen((o) => !o)})}
      {open && (
        <ul className="edu-menu" role="menu" aria-label={label}>
          {items.map((it, i) => it === 'separator'
            ? <li key={i} className="edu-menu__separator" role="separator" />
            : <li key={it.label} role="none"><button type="button" role="menuitem" className={cx('edu-menu__item', it.tone === 'danger' && 'edu-menu__item--danger')} onClick={() => { setOpen(false); it.onSelect?.(); }}>{it.icon && <SvgIcon name={it.icon} />}{it.label}</button></li>)}
        </ul>
      )}
    </span>
  );
}

/** columns: [{key, header, numeric?, render?}] */
export function Table({columns, rows, rowKey = 'id', caption, maxHeight}) {
  return (
    <div className="edu-table-wrap edu-scroll" style={{maxHeight, paddingRight: 0}}>
      <table className="edu-table">
        {caption && <caption className="edu-visually-hidden">{caption}</caption>}
        <thead><tr>{columns.map((c) => <th key={c.key} className={c.numeric ? 'is-numeric' : undefined} scope="col">{c.header}</th>)}</tr></thead>
        <tbody>
          {rows.map((r) => (
            <tr key={typeof rowKey === 'function' ? rowKey(r) : r[rowKey]}>{columns.map((c) => <td key={c.key} className={c.numeric ? 'is-numeric' : undefined}>{c.render ? c.render(r) : r[c.key]}</td>)}</tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

export function StatCard({label, value, delta, down, icon = 'chart', color = 'blue'}) {
  return (
    <div className={cx('edu-stat', color !== 'blue' && `edu-stat--${color}`)}>
      <span className="edu-stat__icon"><SvgIcon name={icon} /></span>
      <div>
        <div className="edu-stat__label">{label}</div>
        <div className="edu-stat__value">{value}</div>
        {delta && <div className={cx('edu-stat__delta', down && 'is-down')}>{delta}</div>}
      </div>
    </div>
  );
}

export function Rating({value = 0, onChange, max = 5, label = 'Rating', readOnly = false, size}) {
  if (readOnly) {
    return (
      <div
        className={cx('edu-rating', 'edu-rating--readonly', size === 'sm' && 'edu-rating--sm')}
        role="img"
        aria-label={value > 0 ? `Rated ${value} of ${max}` : 'Not rated'}
      >
        {Array.from({length: max}, (_, i) => i + 1).map((n) => (
          <span key={n} className={cx('edu-rating__star', n <= value && 'is-on')} aria-hidden="true">
            <SvgIcon name="star" />
          </span>
        ))}
      </div>
    );
  }
  return (
    <div className={cx('edu-rating', size === 'sm' && 'edu-rating--sm')} role="radiogroup" aria-label={label}>
      {Array.from({length: max}, (_, i) => i + 1).map((n) => (
        <button key={n} type="button" role="radio" aria-checked={value === n} aria-label={`${n} of ${max}`} className={n <= value ? 'is-on' : undefined}
          onClick={() => onChange?.(value === n ? 0 : n)}><SvgIcon name="star" /></button>
      ))}
    </div>
  );
}

export const EmptyState = ({icon = 'book', title, children, action}) => (
  <div className="edu-empty">
    <span className="edu-empty__icon"><SvgIcon name={icon} /></span>
    <div className="edu-empty__title">{title}</div>
    {children && <p className="edu-empty__text">{children}</p>}
    {action}
  </div>
);

export const Skeleton = ({variant, width, height, style}) => (
  <span className={cx('edu-skeleton', variant && `edu-skeleton--${variant}`)} style={{width, height, ...style}} aria-hidden="true" />
);
export const Spinner = ({label = 'Loading'}) => <span className="edu-spinner" role="status" aria-label={label} />;
export const Divider = () => <hr className="edu-divider" />;

/** items: [{label, href?, onClick?}] — last item is marked current page. */
export function Breadcrumbs({items = [], label = 'Breadcrumb'}) {
  return (
    <nav className="edu-breadcrumbs" aria-label={label}>
      <ol>
        {items.map((it, i) => {
          const last = i === items.length - 1;
          return (
            <li key={it.label}>
              {last ? <span aria-current="page">{it.label}</span>
                : it.href ? <a href={it.href} onClick={it.onClick}>{it.label}</a>
                  : <button type="button" className="edu-link" style={{color: 'inherit', fontWeight: 'inherit'}} onClick={it.onClick}>{it.label}</button>}
            </li>
          );
        })}
      </ol>
    </nav>
  );
}

/** Page switcher with circular active indicator matching the Calendar day circles. */
export function Pagination({page, totalPages, onChange, label = 'Pagination'}) {
  const pages = [];
  for (let p = 1; p <= totalPages; p++) {
    if (p === 1 || p === totalPages || Math.abs(p - page) <= 1) pages.push(p);
    else if (pages.at(-1) !== '…') pages.push('…');
  }
  return (
    <nav className="edu-pagination" aria-label={label}>
      <button type="button" className="edu-pagination__btn" aria-label="Previous page" disabled={page <= 1} onClick={() => onChange(page - 1)}>
        <SvgIcon name="chevronLeft" size={16} />
      </button>
      {pages.map((p, i) => p === '…'
        ? <span key={`e${i}`} className="edu-pagination__ellipsis" aria-hidden="true">…</span>
        : <button key={p} type="button" className="edu-pagination__btn" aria-current={p === page ? 'page' : undefined} onClick={() => onChange(p)}>{p}</button>)}
      <button type="button" className="edu-pagination__btn" aria-label="Next page" disabled={page >= totalPages} onClick={() => onChange(page + 1)}>
        <SvgIcon name="chevronRight" size={16} />
      </button>
    </nav>
  );
}

const toMinutes = (hhmm = '08:00') => {
  const [h, m] = String(hhmm).split(':').map(Number);
  return (Number.isFinite(h) ? h : 8) * 60 + (Number.isFinite(m) ? m : 0);
};

/**
 * Calendar-style weekly time-grid view.
 * days: [{iso:'YYYY-MM-DD', label:'Mon', dayNum:12}]
 * events: [{id, date:'YYYY-MM-DD', start:'08:00', end:'09:00', title, subtitle?, color?:'blue'|'pink'|'green'|'orange', logged?:boolean}]
 */
export function WeekCalendar({
  days = [],
  events = [],
  selectedDate,
  today,
  bellSchedule,
  startHour: propStart,
  endHour: propEnd,
  hourHeight = 64,
  nowMinutes,
  onSelectDate,
  onSelectEvent,
  onEditEvent,
  onPrevWeek,
  onNextWeek,
  label = 'Weekly schedule',
}) {
  const bellInfo = useMemo(() => {
    if (!bellSchedule) return null;
    const built = buildBellPeriods(bellSchedule);
    const all = [...built.morning, ...built.afternoon].map((p) => ({
      ...p,
      startMin: toMinutes(p.start),
      endMin: toMinutes(p.end),
    }));
    const shiftStartMin = built.afternoon.length ? toMinutes(built.afternoon[0].start) : null;
    const stride = built.schedule.periodMinutes + built.schedule.breakMinutes;
    return {all, shiftStartMin, stride};
  }, [bellSchedule]);

  const {startMin, endMin, hours, visiblePeriods} = useMemo(() => {
    if (bellInfo && bellInfo.all.length) {
      let minM = propStart != null ? propStart * 60 : bellInfo.all[0].startMin;
      let maxM = propEnd != null
        ? propEnd * 60
        : Math.max(
            bellInfo.shiftStartMin != null ? bellInfo.shiftStartMin + bellInfo.stride * 3 : 16 * 60,
            16 * 60,
          );
      for (const ev of events) {
        const s = toMinutes(ev.start);
        const e = toMinutes(ev.end);
        if (propStart == null && s < minM) minM = Math.max(0, s);
        if (propEnd == null && e > maxM) maxM = Math.min(24 * 60, e);
      }
      const vis = bellInfo.all.filter((p) => p.startMin >= minM && p.startMin < maxM);
      if (vis.length) {
        const lastSlotEnd = vis[vis.length - 1].startMin + bellInfo.stride;
        if (propEnd == null && lastSlotEnd > maxM) maxM = Math.min(24 * 60, lastSlotEnd);
      }
      if (maxM <= minM) maxM = Math.min(24 * 60, minM + 8 * 60);
      return {startMin: minM, endMin: maxM, hours: [], visiblePeriods: vis};
    }

    let minH = propStart ?? 8;
    let maxH = propEnd ?? 16;
    for (const ev of events) {
      const s = Math.floor(toMinutes(ev.start) / 60);
      const e = Math.ceil(toMinutes(ev.end) / 60);
      if (propStart == null && s < minH) minH = Math.max(0, s);
      if (propEnd == null && e > maxH) maxH = Math.min(24, e);
    }
    if (maxH <= minH) maxH = Math.min(24, minH + 8);
    const hrs = Array.from({length: maxH - minH}, (_, i) => minH + i);
    return {startMin: minH * 60, endMin: maxH * 60, hours: hrs, visiblePeriods: []};
  }, [bellInfo, events, propStart, propEnd]);

  const pxPerMin = hourHeight / 60;
  const totalHeight = Math.round((endMin - startMin) * pxPerMin);
  const usePeriods = visiblePeriods.length > 0;
  const shiftDividerTop =
    usePeriods &&
    bellInfo?.shiftStartMin != null &&
    bellInfo.shiftStartMin > startMin &&
    bellInfo.shiftStartMin < endMin
      ? (bellInfo.shiftStartMin - startMin) * pxPerMin
      : null;

  return (
    <div
      className={cx('edu-week-cal', usePeriods && 'edu-week-cal--periods')}
      role="region"
      aria-label={label}
      style={{'--edu-week-cols': days.length || 6, '--edu-hour-h': `${hourHeight}px`}}
    >
      <div className="edu-week-cal__inner">
        <div className="edu-week-cal__head">
          <div className="edu-week-cal__corner">
            {onPrevWeek && (
              <button
                type="button"
                className="edu-week-cal__nav-btn"
                aria-label="Previous week"
                title="Previous week"
                onClick={onPrevWeek}
              >
                <SvgIcon name="chevronLeft" />
              </button>
            )}
          </div>
          {days.map((d, idx) => {
            const isLast = idx === days.length - 1;
            const isToday = d.iso === today;
            const isSelected = d.iso === selectedDate;
            return (
              <div
                key={d.iso}
                className={cx(
                  'edu-week-cal__day-cell',
                  isToday && 'is-today',
                  isSelected && 'is-selected',
                )}
              >
                <button
                  type="button"
                  className={cx('edu-week-cal__day-head', isSelected && 'is-selected')}
                  aria-current={isToday ? 'date' : undefined}
                  onClick={() => onSelectDate?.(d.iso)}
                >
                  <span className="edu-week-cal__day-name">{d.label}</span>
                  <span className="edu-week-cal__day-num">{d.dayNum}</span>
                </button>
                {isLast && onNextWeek && (
                  <button
                    type="button"
                    className="edu-week-cal__nav-btn edu-week-cal__nav-btn--next"
                    aria-label="Next week"
                    title="Next week"
                    onClick={onNextWeek}
                  >
                    <SvgIcon name="chevronRight" />
                  </button>
                )}
              </div>
            );
          })}
        </div>

        <div className="edu-week-cal__body" style={{height: totalHeight}}>
          {usePeriods && (
            <div className="edu-week-cal__grid-lines" aria-hidden="true">
              {visiblePeriods.map((p, idx) =>
                idx === 0 ? null : (
                  <div
                    key={`line-${p.shift}-${p.number}`}
                    className="edu-week-cal__period-line"
                    style={{top: (p.startMin - startMin) * pxPerMin}}
                  />
                ),
              )}
            </div>
          )}

          {shiftDividerTop != null && (
            <div
              className="edu-week-cal__shift-divider"
              style={{top: shiftDividerTop}}
              aria-hidden="true"
            />
          )}

          <div className="edu-week-cal__gutter" aria-hidden="true">
            {usePeriods
              ? visiblePeriods.map((p) => (
                  <div
                    key={`${p.shift}-${p.number}`}
                    className="edu-week-cal__period-cell"
                    style={{
                      top: (p.startMin - startMin) * pxPerMin,
                      height: bellInfo.stride * pxPerMin,
                    }}
                  >
                    <span className="edu-week-cal__time">{p.start}</span>
                    <span className="edu-week-cal__period">{`Period ${p.number}`}</span>
                  </div>
                ))
              : hours.map((h) => (
                  <div key={h} className="edu-week-cal__hour-label">{`${String(h).padStart(2, '0')}:00`}</div>
                ))}
          </div>

          {days.map((d) => {
            const dayEvents = events.filter((ev) => ev.date === d.iso);
            const showNow = d.iso === today && typeof nowMinutes === 'number' && nowMinutes >= startMin && nowMinutes <= endMin;
            return (
              <div key={d.iso} className={cx('edu-week-cal__col', d.iso === selectedDate && 'is-selected')}>
                {showNow && <div className="edu-week-cal__now" style={{top: (nowMinutes - startMin) * pxPerMin}} aria-hidden="true" />}
                {dayEvents.map((ev) => {
                  const s = Math.max(startMin, toMinutes(ev.start));
                  const e = Math.min(endMin, Math.max(s + 25, toMinutes(ev.end)));
                  const top = (s - startMin) * pxPerMin + 2;
                  const height = Math.max(36, (e - s) * pxPerMin - 4);
                  const dotStatus = ev.status ?? (ev.logged ? 'complete' : 'none');
                  const dotTitle =
                    ev.statusLabel ||
                    (dotStatus === 'complete'
                      ? 'Fully logged'
                      : dotStatus === 'partial'
                        ? 'Partially logged'
                        : 'Not logged');
                  const isCustomColor = Boolean(ev.customStyle);
                  return (
                    <div
                      key={ev.id}
                      className={cx(
                        'edu-week-cal__event',
                        isCustomColor ? 'edu-week-cal__event--custom' : `edu-week-cal__event--${ev.color || 'blue'}`,
                        onEditEvent && 'edu-week-cal__event--editable',
                      )}
                      style={{top, height, ...(ev.customStyle || {})}}
                    >
                      <button
                        type="button"
                        className="edu-week-cal__event-main"
                        onClick={() => (onEditEvent ? onEditEvent(ev) : onSelectEvent?.(ev))}
                      >
                        {!onEditEvent && (
                          <span
                            className={cx('edu-week-cal__event-dot', `edu-week-cal__event-dot--${dotStatus}`)}
                            data-edu-tooltip={dotTitle}
                            aria-label={dotTitle}
                          />
                        )}
                        <span className="edu-week-cal__event-title">
                          <span>{ev.title}</span>
                        </span>
                        <span className="edu-week-cal__event-meta">{ev.start}–{ev.end}{ev.subtitle ? ` · ${ev.subtitle}` : ''}</span>
                      </button>
                      {onEditEvent && (
                        <button
                          type="button"
                          className="edu-week-cal__event-edit"
                          aria-label={`Edit ${ev.title} schedule`}
                          title="Edit class schedule"
                          onClick={(e) => {
                            e.stopPropagation();
                            onEditEvent(ev);
                          }}
                        >
                          <SvgIcon name="edit" size={13} />
                        </button>
                      )}
                    </div>
                  );
                })}
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
}
