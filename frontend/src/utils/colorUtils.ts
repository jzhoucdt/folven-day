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

const rgbHex = ({ r, g, b }: { r: number; g: number; b: number }) =>
  `#${[r, g, b].map((value) => value.toString(16).padStart(2, '0')).join('').toUpperCase()}`;
const blend = (foreground: number, background: number, ratio: number) => Math.round(foreground * ratio + background * (1 - ratio));
const rgba = (hex: string, alpha: number) => {
  const { r, g, b } = hexToRgb(hex);
  return `rgba(${r}, ${g}, ${b}, ${alpha})`;
};

export const morandiColors = {
  mistBlue: '#6B8FB8',
  sageGreen: '#6FA68C',
  dustyViolet: '#9587B8',
  warmApricot: '#DDA368',
  dustyRose: '#D17E7A',
  slateTeal: '#639FA8',
  stone: '#8A94A6',
} as const;

export const NEUTRAL_TASK_COLOR = morandiColors.stone;
export const DEFAULT_CALENDAR_OPACITY = 0.68;
export const TAG_FALLBACK_PALETTE = Object.values(morandiColors);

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

const anchors: Record<string, { light: string; lightBar: string; dark: string; darkBar: string }> = {
  '#6B8FB8': { light: '#E5EEF7', lightBar: '#5680B0', dark: '#1C2B3D', darkBar: '#7CA8DB' },
  '#6FA68C': { light: '#E5F2EC', lightBar: '#549476', dark: '#193027', darkBar: '#7AC4A1' },
  '#9587B8': { light: '#EEEAF6', lightBar: '#8170AB', dark: '#27223B', darkBar: '#B2A2DA' },
  '#DDA368': { light: '#FBEFE2', lightBar: '#CE8D4A', dark: '#35271A', darkBar: '#E9B174' },
  '#D17E7A': { light: '#F8E8E7', lightBar: '#C36A66', dark: '#362022', darkBar: '#E28E8A' },
  '#639FA8': { light: '#E3F1F3', lightBar: '#4D8E98', dark: '#182E33', darkBar: '#74C1CC' },
  '#8A94A6': { light: '#F2F4F7', lightBar: '#7E8899', dark: '#1E2026', darkBar: '#8A94A6' },
};

const lightCanvas = { r: 255, g: 255, b: 255 };
const darkBase = { r: 20, g: 22, b: 27 };

function blendSurface(surface: { r: number; g: number; b: number }, canvas: { r: number; g: number; b: number }, ratio: number) {
  return rgbHex({
    r: Math.max(0, Math.min(255, blend(surface.r, canvas.r, ratio))),
    g: Math.max(0, Math.min(255, blend(surface.g, canvas.g, ratio))),
    b: Math.max(0, Math.min(255, blend(surface.b, canvas.b, ratio))),
  });
}

export function getBlockTextColors(hex: string | null | undefined, opacity: number, isDark: boolean): BlockSurfaceColors {
  const color = resolveEventColor(hex);
  const clamped = Math.max(0.15, Math.min(1, opacity));
  const anchor = anchors[color];
  const canvas = isDark ? darkBase : lightCanvas;
  const neutral = isDark
    ? { primary: '#F3F4F6', secondary: '#A1A6B3', tertiary: '#8E94A2' }
    : { primary: '#18181B', secondary: '#52525B', tertiary: '#6B7280' };
  const delta = clamped - DEFAULT_CALENDAR_OPACITY;
  const tintStrength = 1 + delta * (delta < 0 ? 1.2 : 0.95);
  let background: string;
  let accent: string;
  if (anchor) {
    const fill = anchor[isDark ? 'dark' : 'light'];
    background = delta === 0 ? fill : blendSurface(hexToRgb(fill), canvas, tintStrength);
    accent = anchor[isDark ? 'darkBar' : 'lightBar'];
  } else {
    const rgb = hexToRgb(color);
    const { h, s, l } = rgbToHsl(rgb.r, rgb.g, rgb.b);
    const tint = isDark ? hslToRgb(h, Math.min(0.75, s), Math.max(0.30, l)) : rgb;
    background = blendSurface(tint, canvas, (isDark ? 0.32 : 0.21) * tintStrength);
    accent = rgbHex(hslToRgb(h, Math.min(0.75, s), isDark ? 0.66 : 0.50));
  }
  return { background, border: rgba(isDark ? accent : color, isDark ? 0.28 : 0.22), accent, ...neutral };
}
