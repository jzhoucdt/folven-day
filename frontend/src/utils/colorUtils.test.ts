import { describe, expect, it } from 'vitest';
import { CALENDAR_COLOR_THEMES } from '../features/calendar/calendarPalettes';
import { DEFAULT_CALENDAR_OPACITY, getBlockTextColors, jewelColors, resolveEventColor, resolveTagColor } from './colorUtils';

const palette = [
  {
    name: 'graphite', color: null,
    light: ['#F4F4F5', '#27272A', 'rgba(24, 24, 27, 0.09)', '#18181B', '#52525B'],
    dark: ['rgba(255, 255, 255, 0.07)', '#A1A1AA', 'rgba(255, 255, 255, 0.11)', '#F4F4F5', '#A1A1AA'],
  },
  {
    name: 'cobalt', color: '#2563EB',
    light: ['rgba(37, 99, 235, 0.08)', '#2563EB', 'rgba(37, 99, 235, 0.16)', '#1D4ED8', '#3B82F6'],
    dark: ['rgba(59, 130, 246, 0.16)', '#60A5FA', 'rgba(96, 165, 250, 0.26)', '#DBEAFE', '#93C5FD'],
  },
  {
    name: 'emerald', color: '#059669',
    light: ['rgba(16, 185, 129, 0.09)', '#059669', 'rgba(16, 185, 129, 0.18)', '#047857', '#10B981'],
    dark: ['rgba(16, 185, 129, 0.15)', '#34D399', 'rgba(52, 211, 153, 0.26)', '#D1FAE5', '#6EE7B7'],
  },
  {
    name: 'amber', color: '#D97706',
    light: ['rgba(245, 158, 11, 0.10)', '#D97706', 'rgba(245, 158, 11, 0.22)', '#92400E', '#B45309'],
    dark: ['rgba(251, 191, 36, 0.14)', '#FBBF24', 'rgba(251, 191, 36, 0.26)', '#FEF3C7', '#FCD34D'],
  },
  {
    name: 'rose', color: '#E11D48',
    light: ['rgba(225, 29, 72, 0.075)', '#E11D48', 'rgba(225, 29, 72, 0.16)', '#9F1239', '#E11D48'],
    dark: ['rgba(251, 113, 133, 0.15)', '#FB7185', 'rgba(251, 113, 133, 0.26)', '#FFE4E6', '#FDA4AF'],
  },
  {
    name: 'violet', color: '#7C3AED',
    light: ['rgba(124, 58, 237, 0.08)', '#7C3AED', 'rgba(124, 58, 237, 0.16)', '#5B21B6', '#7C3AED'],
    dark: ['rgba(167, 139, 250, 0.16)', '#A78BFA', 'rgba(167, 139, 250, 0.28)', '#EDE9FE', '#C4B5FD'],
  },
  {
    name: 'sky', color: '#0284C7',
    light: ['rgba(14, 165, 233, 0.09)', '#0284C7', 'rgba(14, 165, 233, 0.18)', '#0369A1', '#0284C7'],
    dark: ['rgba(56, 189, 248, 0.15)', '#38BDF8', 'rgba(56, 189, 248, 0.26)', '#E0F2FE', '#7DD3FC'],
  },
];

describe('calendar jewel tints', () => {
  it.each(palette)('uses the exact $name surface in both themes', ({ color, light, dark }) => {
    for (const [isDark, expected] of [[false, light], [true, dark]] as const) {
      const { background, accent, border, primary, secondary } = getBlockTextColors(color, DEFAULT_CALENDAR_OPACITY, isDark);
      expect([background, accent, border, primary, secondary]).toEqual(expected);
    }
  });

  it.each([
    ['#5C3B22', '#D97706'],
    ['#a3a380', '#059669'],
    ['#B5838D', '#E11D48'],
    ['#8A94A6', '#27272A'],
    ['#6b8fb8', '#2563EB'],
    ['#5A4FD8', '#7C3AED'],
    ['#548f99', '#0284C7'],
  ])('maps saved swatch %s to the jewel %s', (legacy, jewel) => {
    expect(resolveEventColor(legacy)).toBe(jewel);
    expect(getBlockTextColors(legacy, DEFAULT_CALENDAR_OPACITY, true)).toEqual(getBlockTextColors(jewel, DEFAULT_CALENDAR_OPACITY, true));
    expect(Object.values(getBlockTextColors(legacy, DEFAULT_CALENDAR_OPACITY, true))).not.toContain('#5C3B22');
  });

  it('uses only jewel colors for curated and automatic tag assignments', () => {
    const swatches = Object.values(jewelColors);
    for (const theme of CALENDAR_COLOR_THEMES) {
      for (const color of [...theme.preview, ...Object.values(theme.tagColors)]) expect(swatches).toContain(color);
    }
    for (const tagId of '12345678') expect(swatches).toContain(resolveTagColor(tagId, null));
  });

  it('keeps arbitrary and shorthand custom colors as translucent tints', () => {
    expect(getBlockTextColors('#123456', DEFAULT_CALENDAR_OPACITY, false).background).toBe('rgba(18, 52, 86, 0.09)');
    expect(getBlockTextColors('#abc', DEFAULT_CALENDAR_OPACITY, true).background).toBe('rgba(170, 187, 204, 0.16)');
  });

  it('applies the opacity preference only to the fill', () => {
    const dark = getBlockTextColors(jewelColors.cobalt, DEFAULT_CALENDAR_OPACITY, true);
    expect(getBlockTextColors(jewelColors.cobalt, DEFAULT_CALENDAR_OPACITY / 2, true)).toEqual({
      ...dark, background: 'rgba(59, 130, 246, 0.08)',
    });
  });
});
