// Class card color presets (aligned with Edulog tokens.css) and WCAG 2.1 AA contrast solver.

export const CLASS_COLOR_PRESETS = [
  {id: 'blue', label: 'Blue', hex: '#0077ff'},
  {id: 'pink', label: 'Pink', hex: '#ff1d86'},
  {id: 'green', label: 'Green', hex: '#16d03b'},
  {id: 'orange', label: 'Orange', hex: '#ff7e3e'},
  {id: 'red', label: 'Red', hex: '#e55858'},
  {id: 'violet', label: 'Violet', hex: '#9333ea'},
  {id: 'gold', label: 'Gold', hex: '#eab308'},
];

const EXTRA_SUGGESTION_COLORS = [
  {id: '#0d9488', label: 'Teal', hex: '#0d9488'},
  {id: '#4f46e5', label: 'Indigo', hex: '#4f46e5'},
  {id: '#0284c7', label: 'Ocean', hex: '#0284c7'},
  {id: '#059669', label: 'Emerald', hex: '#059669'},
  {id: '#d97706', label: 'Amber', hex: '#d97706'},
  {id: '#e11d48', label: 'Rose', hex: '#e11d48'},
  {id: '#7c3aed', label: 'Purple', hex: '#7c3aed'},
  {id: '#0891b2', label: 'Cyan', hex: '#0891b2'},
  {id: '#65a30d', label: 'Lime', hex: '#65a30d'},
  {id: '#c026d3', label: 'Fuchsia', hex: '#c026d3'},
  {id: '#475569', label: 'Slate', hex: '#475569'},
  {id: '#be185d', label: 'Berry', hex: '#be185d'},
];

export const ALL_SUGGESTED_COLORS = [...CLASS_COLOR_PRESETS, ...EXTRA_SUGGESTION_COLORS];
const PRESET_HEX_BY_ID = new Map(CLASS_COLOR_PRESETS.map((p) => [p.id, p.hex.toLowerCase()]));

const PRESET_IDS = new Set(CLASS_COLOR_PRESETS.map((p) => p.id));
const HEX_RE = /^#[0-9a-f]{6}$/i;

export function isPresetColor(color) {
  return typeof color === 'string' && PRESET_IDS.has(color);
}

export function isCustomHexColor(color) {
  return typeof color === 'string' && HEX_RE.test(color.trim());
}

export function normalizeClassColor(color) {
  if (!color || typeof color !== 'string') return '';
  const trimmed = color.trim().toLowerCase();
  if (PRESET_IDS.has(trimmed)) return trimmed;
  if (HEX_RE.test(trimmed)) return trimmed;
  return '';
}

function parseHexRgb(hex) {
  const clean = String(hex || '').replace('#', '');
  return [
    parseInt(clean.slice(0, 2), 16),
    parseInt(clean.slice(2, 4), 16),
    parseInt(clean.slice(4, 6), 16),
  ];
}

export function relativeLuminance(hex) {
  const [r, g, b] = parseHexRgb(hex).map((v) => {
    const s = v / 255;
    return s <= 0.04045 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

export function contrastRatio(hexA, hexB) {
  const l1 = relativeLuminance(hexA);
  const l2 = relativeLuminance(hexB);
  const hi = Math.max(l1, l2);
  const lo = Math.min(l1, l2);
  return (hi + 0.05) / (lo + 0.05);
}

function rgbToHex([r, g, b]) {
  return '#' + [r, g, b].map((v) => Math.max(0, Math.min(255, Math.round(v))).toString(16).padStart(2, '0')).join('');
}

function mixHex(hexA, hexB, weightB) {
  const a = parseHexRgb(hexA);
  const b = parseHexRgb(hexB);
  return rgbToHex([
    a[0] + (b[0] - a[0]) * weightB,
    a[1] + (b[1] - a[1]) * weightB,
    a[2] + (b[2] - a[2]) * weightB,
  ]);
}

/**
 * Computes WCAG AA (>= 4.5:1) foreground, muted metadata, border, and edit-button
 * CSS custom properties for any user-selected hex background color.
 * For mid-luminance colors where neither dark ink nor white reaches 4.5:1 directly,
 * gently adjusts card background brightness just enough to guarantee >= 4.5:1 AA contrast.
 */
export function customCardColors(hex) {
  const rawBg = normalizeClassColor(hex);
  if (!isCustomHexColor(rawBg)) return null;

  const darkInk = '#111827';
  const lightInk = '#ffffff';
  const darkRatio = contrastRatio(rawBg, darkInk);
  const lightRatio = contrastRatio(rawBg, lightInk);
  const useDarkText = darkRatio >= lightRatio;
  const fg = useDarkText ? darkInk : lightInk;

  let bg = rawBg;
  let ratio = Math.max(darkRatio, lightRatio);
  if (ratio < 4.55) {
    const target = useDarkText ? '#ffffff' : '#000000';
    for (let step = 1; step <= 20; step++) {
      const candidate = mixHex(rawBg, target, step * 0.04);
      const nextRatio = contrastRatio(candidate, fg);
      if (nextRatio >= 4.55) {
        bg = candidate;
        ratio = nextRatio;
        break;
      }
    }
  }

  const muted = useDarkText ? 'rgba(17, 24, 39, 0.80)' : 'rgba(255, 255, 255, 0.88)';
  const border = useDarkText ? 'rgba(17, 24, 39, 0.22)' : 'rgba(255, 255, 255, 0.28)';
  const btnBg = useDarkText ? 'rgba(255, 255, 255, 0.78)' : 'rgba(13, 17, 23, 0.42)';
  const btnBgHover = useDarkText ? '#ffffff' : 'rgba(13, 17, 23, 0.68)';
  const btnFg = useDarkText ? darkInk : lightInk;

  return {
    bg,
    rawBg,
    fg,
    muted,
    border,
    btnBg,
    btnBgHover,
    btnFg,
    useDarkText,
    contrast: ratio,
    cssVars: {
      '--edu-ev-accent': rawBg,
      '--edu-ev-tint': bg,
      '--edu-ev-fg': fg,
      '--edu-ev-muted': muted,
      '--edu-ev-border': border,
      '--edu-ev-btn-bg': btnBg,
      '--edu-ev-btn-bg-hover': btnBgHover,
      '--edu-ev-btn-fg': btnFg,
    },
  };
}

const CLASS_COLORS_KEY = 'dashfirebase:classColors';

export function readClassColors() {
  try {
    const raw = globalThis.localStorage?.getItem(CLASS_COLORS_KEY);
    const parsed = raw ? JSON.parse(raw) : {};
    return parsed && typeof parsed === 'object' ? parsed : {};
  } catch {
    return {};
  }
}

export function setClassColor(classId, color) {
  if (!classId) return;
  try {
    const current = readClassColors();
    const normalized = normalizeClassColor(color);
    if (!normalized) delete current[classId];
    else current[classId] = normalized;
    globalThis.localStorage?.setItem(CLASS_COLORS_KEY, JSON.stringify(current));
    globalThis.dispatchEvent?.(new Event('dashfirebase:class-colors'));
  } catch {
    // Ignore storage errors
  }
}

export function resolveClassColor(classOrId, colorMap, fallbackFn) {
  const isObj = classOrId && typeof classOrId === 'object';
  const classId = isObj ? classOrId.id : classOrId;
  const fromRecord = isObj ? normalizeClassColor(classOrId.color) : '';
  if (fromRecord) return fromRecord;
  const saved = normalizeClassColor(colorMap?.[classId]);
  if (saved) return saved;
  return fallbackFn ? fallbackFn(classId) : 'blue';
}

/**
 * Returns up to `limit` suggested colors that are NOT currently used by any other active class.
 * Always keeps `currentColor` visible if it is one of the catalog colors.
 */
export function suggestUnusedColors(otherClasses = [], colorMap = {}, fallbackFn, {currentColor = '', limit = 7} = {}) {
  const taken = new Set();
  for (const cls of otherClasses) {
    if (!cls || cls.active === false) continue;
    const resolved = resolveClassColor(cls, colorMap, fallbackFn);
    if (!resolved) continue;
    taken.add(resolved.toLowerCase());
    const presetHex = PRESET_HEX_BY_ID.get(resolved.toLowerCase());
    if (presetHex) taken.add(presetHex);
  }
  const normalizedCurrent = normalizeClassColor(currentColor);
  const unused = ALL_SUGGESTED_COLORS.filter(
    (c) => (!taken.has(c.id.toLowerCase()) && !taken.has(c.hex.toLowerCase())) || c.id === normalizedCurrent,
  );
  if (unused.length >= limit) return unused.slice(0, limit);
  const seen = new Set(unused.map((c) => c.id));
  const fallback = ALL_SUGGESTED_COLORS.filter((c) => !seen.has(c.id));
  return [...unused, ...fallback].slice(0, limit);
}

export function labelForClassColor(color) {
  const normalized = normalizeClassColor(color);
  if (!normalized) return 'Auto (Design System)';
  const found = ALL_SUGGESTED_COLORS.find((c) => c.id === normalized || c.hex.toLowerCase() === normalized);
  return found ? found.label : normalized.toUpperCase();
}
