export function hexToRgb(hex: string): { r: number; g: number; b: number } {
  const clean = hex.replace('#', '').trim();
  const normalized = clean.length === 3 ? [...clean].map((digit) => digit + digit).join('') : clean;
  if (!/^[\da-f]{6}$/i.test(normalized)) return { r: 138, g: 148, b: 166 };
  const value = Number.parseInt(normalized, 16);
  return { r: (value >> 16) & 255, g: (value >> 8) & 255, b: value & 255 };
}

export function hexToRgba(hex: string, alpha: number): string {
  const { r, g, b } = hexToRgb(hex);
  return `rgba(${r}, ${g}, ${b}, ${Math.max(0, Math.min(1, alpha)).toFixed(2)})`;
}

function rgbToHsl(r: number, g: number, b: number): { h: number; s: number; l: number } {
  const red = r / 255;
  const green = g / 255;
  const blue = b / 255;
  const max = Math.max(red, green, blue);
  const min = Math.min(red, green, blue);
  const delta = max - min;
  let h = 0;
  let s = 0;
  const l = (max + min) / 2;
  if (delta > 0) {
    s = delta / (1 - Math.abs(2 * l - 1));
    if (max === red) h = ((green - blue) / delta) % 6;
    else if (max === green) h = (blue - red) / delta + 2;
    else h = (red - green) / delta + 4;
    h /= 6;
  }
  return { h: (h + 1) % 1, s, l };
}

function hslToRgb(h: number, s: number, l: number): { r: number; g: number; b: number } {
  const chroma = (1 - Math.abs(2 * l - 1)) * s;
  const segment = h * 6;
  const secondary = chroma * (1 - Math.abs(segment % 2 - 1));
  const offset = l - chroma / 2;
  const rgb = segment < 1 ? [chroma, secondary, 0]
    : segment < 2 ? [secondary, chroma, 0]
      : segment < 3 ? [0, chroma, secondary]
        : segment < 4 ? [0, secondary, chroma]
          : segment < 5 ? [secondary, 0, chroma] : [chroma, 0, secondary];
  return { r: Math.round((rgb[0]! + offset) * 255), g: Math.round((rgb[1]! + offset) * 255), b: Math.round((rgb[2]! + offset) * 255) };
}

export const morandiColors = {
  mistBlue: '#788DAB',
  sageGreen: '#809987',
  dustyViolet: '#9A88A4',
  warmApricot: '#B49B70',
  dustyRose: '#B78B78',
  slateTeal: '#6E9D9B',
  stone: '#8A94A6',
} as const;

export const NEUTRAL_TASK_COLOR = morandiColors.stone;
export const DEFAULT_CALENDAR_OPACITY = 0.68;
export const TAG_FALLBACK_PALETTE = ['#809987', '#B78B78', '#788DAB', '#B49B70', '#9A88A4', '#6E9D9B', '#AF777D', '#88916F'];

export function resolveEventColor(value: string | null | undefined): string {
  const hex = value?.trim().toUpperCase();
  if (!hex || !/^#(?:[\dA-F]{3}|[\dA-F]{6})$/.test(hex)) return NEUTRAL_TASK_COLOR;
  const normalized = hex.length === 4 ? '#' + [...hex.slice(1)].map((digit) => digit + digit).join('') : hex;
  return normalized === '#27272A' ? NEUTRAL_TASK_COLOR : normalized;
}

export function resolveTagColor(id: string, colorHex: string | null | undefined): string {
  if (colorHex) return resolveEventColor(colorHex);
  return TAG_FALLBACK_PALETTE[[...id].reduce((sum, char) => sum + char.charCodeAt(0), 0) % TAG_FALLBACK_PALETTE.length]!;
}

export interface BlockSurfaceColors {
  background: string;
  border: string;
  accent: string;
  primary: string;
  secondary: string;
  tertiary: string;
}

/**
 * Lifts chroma on a muted source hue before it is tinted, so pastel fills read as luminous
 * mineral paper rather than grey. Hue and lightness are preserved; only saturation moves.
 */
function enrichSource(h: number, s: number, l: number, gain: number, lift: number): { r: number; g: number; b: number } {
  return hslToRgb(h, Math.min(0.62, s * gain + lift), l);
}

/**
 * Dark-mode-only hue correction. Yellow-greens around 76deg (e.g. #88916F) turn into swamp
 * olive once darkened, because the green channel barely leads red. A smooth gaussian pull
 * rotates that narrow band toward a clean moss green and fades to zero outside it, so every
 * other hue is untouched and there is no discontinuity at the band edges.
 */
function darkHue(h: number): number {
  const pull = 0.6 * Math.exp(-(((h - 0.21) / 0.05) ** 2));
  return (h + pull * (0.3 - h) + 1) % 1;
}

export function getBlockTextColors(hex: string | null | undefined, opacity: number, isDark: boolean): BlockSurfaceColors {
  const color = resolveEventColor(hex);
  const clamped = Math.max(0.15, Math.min(1, opacity));
  const { r, g, b } = hexToRgb(color);
  const { h, s, l } = rgbToHsl(r, g, b);

  if (isDark) {
    // Rotate murky yellow-greens toward clean moss, then enrich: warm hues stay amber-bronze, never mud.
    const dh = darkHue(h);
    const source = enrichSource(dh, s, l, 1.5, 0.08);
    const mixRatio = 0.3 + clamped * 0.24;
    const bgR = Math.round(source.r * mixRatio + 26 * (1 - mixRatio));
    const bgG = Math.round(source.g * mixRatio + 25 * (1 - mixRatio));
    const bgB = Math.round(source.b * mixRatio + 23 * (1 - mixRatio));
    const surfaceAlpha = Math.min(0.96, 0.58 + clamped * 0.36);
    // No saturation floor: s * 1.8 preserves mineral calm on muted Morandi hues.
    const accentRgb = hslToRgb(dh, Math.min(0.78, s * 1.8), 0.7);
    const titleRgb = hslToRgb(dh, Math.min(0.35, s * 0.5), 0.94);
    return {
      background: `rgba(${bgR}, ${bgG}, ${bgB}, ${surfaceAlpha.toFixed(2)})`,
      border: `rgba(${accentRgb.r}, ${accentRgb.g}, ${accentRgb.b}, 0.26)`,
      accent: `rgb(${accentRgb.r}, ${accentRgb.g}, ${accentRgb.b})`,
      primary: `rgb(${titleRgb.r}, ${titleRgb.g}, ${titleRgb.b})`,
      secondary: `rgba(${titleRgb.r}, ${titleRgb.g}, ${titleRgb.b}, 0.76)`,
      tertiary: `rgba(${titleRgb.r}, ${titleRgb.g}, ${titleRgb.b}, 0.54)`,
    };
  }

  // Enriched source blended into warm-paper white: airy pastel with real chroma, zero grey-brown.
  const source = enrichSource(h, s, l, 1.5, 0.06);
  const tintStrength = 0.16 + clamped * 0.22;
  const fillR = Math.round(source.r * tintStrength + 254 * (1 - tintStrength));
  const fillG = Math.round(source.g * tintStrength + 252 * (1 - tintStrength));
  const fillB = Math.round(source.b * tintStrength + 248 * (1 - tintStrength));
  const surfaceAlpha = Math.min(0.98, 0.56 + clamped * 0.42);
  // No saturation floor: s * 1.5 gives a crisp mineral accent bar in the same tonal family as the fill.
  const accentRgb = hslToRgb(h, Math.min(0.84, s * 1.5), 0.58);
  // Lower ink saturation floor (0.20) keeps Chinese text clean on near-grey muted cards.
  const inkRgb = hslToRgb(h, Math.min(0.68, Math.max(0.2, s * 0.85)), 0.25);
  return {
    background: `rgba(${fillR}, ${fillG}, ${fillB}, ${surfaceAlpha.toFixed(2)})`,
    border: `rgba(${accentRgb.r}, ${accentRgb.g}, ${accentRgb.b}, 0.24)`,
    accent: `rgb(${accentRgb.r}, ${accentRgb.g}, ${accentRgb.b})`,
    primary: `rgb(${inkRgb.r}, ${inkRgb.g}, ${inkRgb.b})`,
    secondary: `rgba(${inkRgb.r}, ${inkRgb.g}, ${inkRgb.b}, 0.74)`,
    tertiary: `rgba(${inkRgb.r}, ${inkRgb.g}, ${inkRgb.b}, 0.54)`,
  };
}
