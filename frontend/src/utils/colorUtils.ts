export function hexToRgb(hex: string): { r: number; g: number; b: number } {
  const clean = hex.replace('#', '').trim();
  const full =
    clean.length === 3
      ? clean
          .split('')
          .map((c) => c + c)
          .join('')
      : clean.padEnd(6, '0').slice(0, 6);
  const num = parseInt(full, 16);
  if (Number.isNaN(num)) {
    return { r: 94, g: 155, b: 242 };
  }
  return {
    r: (num >> 16) & 255,
    g: (num >> 8) & 255,
    b: num & 255,
  };
}

export function hexToRgba(hex: string, alpha: number): string {
  const { r, g, b } = hexToRgb(hex);
  const clamped = Math.max(0, Math.min(1, alpha));
  return `rgba(${r}, ${g}, ${b}, ${clamped.toFixed(2)})`;
}

function rgbToHsl(r: number, g: number, b: number): { h: number; s: number; l: number } {
  const rn = r / 255;
  const gn = g / 255;
  const bn = b / 255;
  const max = Math.max(rn, gn, bn);
  const min = Math.min(rn, gn, bn);
  const l = (max + min) / 2;
  let h = 0;
  let s = 0;

  if (max !== min) {
    const d = max - min;
    s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
    switch (max) {
      case rn:
        h = (gn - bn) / d + (gn < bn ? 6 : 0);
        break;
      case gn:
        h = (bn - rn) / d + 2;
        break;
      default:
        h = (rn - gn) / d + 4;
        break;
    }
    h /= 6;
  }

  return { h, s, l };
}

function hslToRgb(h: number, s: number, l: number): { r: number; g: number; b: number } {
  if (s === 0) {
    const v = Math.round(l * 255);
    return { r: v, g: v, b: v };
  }
  const hue2rgb = (p: number, q: number, t: number) => {
    let tn = t;
    if (tn < 0) tn += 1;
    if (tn > 1) tn -= 1;
    if (tn < 1 / 6) return p + (q - p) * 6 * tn;
    if (tn < 1 / 2) return q;
    if (tn < 2 / 3) return p + (q - p) * (2 / 3 - tn) * 6;
    return p;
  };
  const q = l < 0.5 ? l * (1 + s) : l + s - l * s;
  const p = 2 * l - q;
  return {
    r: Math.round(hue2rgb(p, q, h + 1 / 3) * 255),
    g: Math.round(hue2rgb(p, q, h) * 255),
    b: Math.round(hue2rgb(p, q, h - 1 / 3) * 255),
  };
}

export const jewelColors = {
  graphite: '#27272A',
  cobalt: '#2563EB',
  emerald: '#059669',
  amber: '#D97706',
  rose: '#E11D48',
  violet: '#7C3AED',
  sky: '#0284C7',
} as const;

export const NEUTRAL_TASK_COLOR = jewelColors.graphite;
export const DEFAULT_CALENDAR_OPACITY = 0.68;
export const TAG_FALLBACK_PALETTE = [
  jewelColors.emerald, jewelColors.rose, jewelColors.cobalt, jewelColors.amber,
  jewelColors.violet, jewelColors.sky, jewelColors.rose, jewelColors.emerald,
] as const;

export interface BlockSurfaceColors {
  background: string;
  border: string;
  accent: string;
  primary: string;
  secondary: string;
}

type Jewel = keyof typeof jewelColors;

const jewelSurfaces: Record<Jewel, { light: BlockSurfaceColors; dark: BlockSurfaceColors }> = {
  graphite: {
    light: { background: '#F4F4F5', accent: '#27272A', border: 'rgba(24, 24, 27, 0.09)', primary: '#18181B', secondary: '#52525B' },
    dark: { background: 'rgba(255, 255, 255, 0.07)', accent: '#A1A1AA', border: 'rgba(255, 255, 255, 0.11)', primary: '#F4F4F5', secondary: '#A1A1AA' },
  },
  cobalt: {
    light: { background: 'rgba(37, 99, 235, 0.08)', accent: '#2563EB', border: 'rgba(37, 99, 235, 0.16)', primary: '#1D4ED8', secondary: '#3B82F6' },
    dark: { background: 'rgba(59, 130, 246, 0.16)', accent: '#60A5FA', border: 'rgba(96, 165, 250, 0.26)', primary: '#DBEAFE', secondary: '#93C5FD' },
  },
  emerald: {
    light: { background: 'rgba(16, 185, 129, 0.09)', accent: '#059669', border: 'rgba(16, 185, 129, 0.18)', primary: '#047857', secondary: '#10B981' },
    dark: { background: 'rgba(16, 185, 129, 0.15)', accent: '#34D399', border: 'rgba(52, 211, 153, 0.26)', primary: '#D1FAE5', secondary: '#6EE7B7' },
  },
  amber: {
    light: { background: 'rgba(245, 158, 11, 0.10)', accent: '#D97706', border: 'rgba(245, 158, 11, 0.22)', primary: '#92400E', secondary: '#B45309' },
    dark: { background: 'rgba(251, 191, 36, 0.14)', accent: '#FBBF24', border: 'rgba(251, 191, 36, 0.26)', primary: '#FEF3C7', secondary: '#FCD34D' },
  },
  rose: {
    light: { background: 'rgba(225, 29, 72, 0.075)', accent: '#E11D48', border: 'rgba(225, 29, 72, 0.16)', primary: '#9F1239', secondary: '#E11D48' },
    dark: { background: 'rgba(251, 113, 133, 0.15)', accent: '#FB7185', border: 'rgba(251, 113, 133, 0.26)', primary: '#FFE4E6', secondary: '#FDA4AF' },
  },
  violet: {
    light: { background: 'rgba(124, 58, 237, 0.08)', accent: '#7C3AED', border: 'rgba(124, 58, 237, 0.16)', primary: '#5B21B6', secondary: '#7C3AED' },
    dark: { background: 'rgba(167, 139, 250, 0.16)', accent: '#A78BFA', border: 'rgba(167, 139, 250, 0.28)', primary: '#EDE9FE', secondary: '#C4B5FD' },
  },
  sky: {
    light: { background: 'rgba(14, 165, 233, 0.09)', accent: '#0284C7', border: 'rgba(14, 165, 233, 0.18)', primary: '#0369A1', secondary: '#0284C7' },
    dark: { background: 'rgba(56, 189, 248, 0.15)', accent: '#38BDF8', border: 'rgba(56, 189, 248, 0.26)', primary: '#E0F2FE', secondary: '#7DD3FC' },
  },
};

// Saved colors from the original quick swatches, color picker, calendar themes, demo and priority defaults.
const legacyPresets: Record<Jewel, string[]> = {
  graphite: ['#0A0A0A', '#16171A', '#ECEDEF', '#8A94A6', '#A9ADB6', '#5D616C', '#6B717A', '#7E8FA8'],
  cobalt: ['#5E8BC7', '#6F9BD8', '#BBDEFB', '#6B8FB8', '#4E8AE6', '#788DAB', '#496FB3', '#517DC2', '#5279C3'],
  emerald: ['#2DBE60', '#DDE54A', '#C8E6C9', '#A3A380', '#8A9A8B', '#9DB4A0', '#00D1A0', '#6FA68C',
    '#58AD94', '#84BA74', '#809987', '#88916F', '#0F8D83', '#289677'],
  amber: ['#F59E0B', '#FA983A', '#FBCB2A', '#FFE0B2', '#FFF59D', '#B8A99A', '#E3C16F', '#C99B7A', '#B9A27C',
    '#EAB308', '#FF8A00', '#FFD500', '#DDA368', '#EC975A', '#DBA94E', '#B49B70', '#9A8F6E', '#AF772E', '#5C3B22'],
  rose: ['#E54D42', '#F26B61', '#F86058', '#F8BBD0', '#FFCCBC', '#B5838D', '#C9ADA7', '#D4A5A5', '#C98FA7',
    '#FF4F8B', '#DE82A8', '#D17E7A', '#C48A9B', '#E37E8B', '#DC8BA8', '#B78B78', '#AF777D', '#B07D9A', '#CA6440', '#C9517A'],
  violet: ['#5A4FD8', '#7B75F5', '#8B5CF6', '#D1C4E9', '#8E8DA8', '#9C8AA5', '#A58FBA', '#5B4BFF', '#B84DFF',
    '#9587B8', '#6F7EE0', '#8E88CC', '#9B89D6', '#9A88A4', '#8E7CC3', '#6F5CA8', '#8054BA'],
  sky: ['#B2EBF2', '#7D8E95', '#8FB1C9', '#06B6D4', '#00B8FF', '#45A9C4', '#65A8C4', '#6EA8AD', '#6E9D9B', '#548F99', '#087E8B'],
};

const jewelsByColor = new Map(
  (Object.keys(jewelColors) as Jewel[]).flatMap((jewel) =>
    [jewelColors[jewel], jewelSurfaces[jewel].dark.accent, ...legacyPresets[jewel]].map((hex) => [hex, jewel] as const),
  ),
);

/** Resolve legacy swatches at display time without rewriting stored colors. */
export function resolveEventColor(value: string | null | undefined): string {
  const hex = value?.trim().toUpperCase();
  if (!hex || !/^#(?:[\dA-F]{3}|[\dA-F]{6})$/.test(hex)) return NEUTRAL_TASK_COLOR;
  const normalized = hex.length === 4 ? '#' + [...hex.slice(1)].map((digit) => digit + digit).join('') : hex;
  const jewel = jewelsByColor.get(normalized);
  return jewel ? jewelColors[jewel] : normalized;
}

/** A tag's own color, else a stable jewel color derived from its id. */
export function resolveTagColor(id: string, colorHex: string | null | undefined): string {
  if (colorHex) return resolveEventColor(colorHex);
  const index = [...id].reduce((sum, char) => sum + char.charCodeAt(0), 0) % TAG_FALLBACK_PALETTE.length;
  return TAG_FALLBACK_PALETTE[index]!;
}

function tuneBackground(background: string, opacity: number) {
  if (Math.abs(opacity - DEFAULT_CALENDAR_OPACITY) < 0.00001) return background;
  const strength = Math.min(1, Math.max(0.15, opacity)) / DEFAULT_CALENDAR_OPACITY;
  if (background === '#F4F4F5') return hexToRgba(background, Math.min(1, strength));
  return background.replace(/([\d.]+)\)$/, (_, alpha: string) => `${Number((Number(alpha) * strength).toFixed(3))})`);
}

export function getBlockTextColors(hex: string | null | undefined, opacity: number, isDark: boolean): BlockSurfaceColors {
  const color = resolveEventColor(hex);
  const jewel = jewelsByColor.get(color);
  if (jewel) {
    const surface = jewelSurfaces[jewel][isDark ? 'dark' : 'light'];
    return { ...surface, background: tuneBackground(surface.background, opacity) };
  }

  const { r, g, b } = hexToRgb(color);
  const { h, s } = rgbToHsl(r, g, b);
  const accent = hslToRgb(h, s, isDark ? 0.7 : 0.43);
  const title = hslToRgb(h, s * 0.7, isDark ? 0.94 : 0.24);
  const meta = hslToRgb(h, s * 0.75, isDark ? 0.8 : 0.36);
  return {
    background: tuneBackground(`rgba(${r}, ${g}, ${b}, ${isDark ? '0.16' : '0.09'})`, opacity),
    border: `rgba(${accent.r}, ${accent.g}, ${accent.b}, ${isDark ? '0.26' : '0.18'})`,
    accent: `rgb(${accent.r}, ${accent.g}, ${accent.b})`,
    primary: `rgb(${title.r}, ${title.g}, ${title.b})`,
    secondary: `rgb(${meta.r}, ${meta.g}, ${meta.b})`,
  };
}
