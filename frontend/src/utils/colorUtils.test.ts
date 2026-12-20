import { describe, expect, it } from 'vitest';
import { CALENDAR_COLOR_THEMES } from '../features/calendar/calendarPalettes';
import {
  DEFAULT_CALENDAR_OPACITY, getBlockTextColors, morandiColors,
  NEUTRAL_TASK_COLOR, resolveEventColor, resolveTagColor, TAG_FALLBACK_PALETTE,
} from './colorUtils';

describe('calendar colors', () => {
  it('uses the velvety mineral palette and reference opacity by default', () => {
    expect(CALENDAR_COLOR_THEMES.map(({ id }) => id)).toEqual(['morandi', 'airy', 'glacier', 'cream']);
    expect(TAG_FALLBACK_PALETTE).toEqual(['#809987', '#B78B78', '#788DAB', '#B49B70', '#9A88A4', '#6E9D9B', '#AF777D', '#88916F']);
    expect(DEFAULT_CALENDAR_OPACITY).toBe(0.68);
    expect(NEUTRAL_TASK_COLOR).toBe('#8A94A6');
  });

  it('uses same-hue ink and mineral surfaces over white and obsidian', () => {
    const color = morandiColors.mistBlue;
    const light = getBlockTextColors(color, DEFAULT_CALENDAR_OPACITY, false);
    const dark = getBlockTextColors(color, DEFAULT_CALENDAR_OPACITY, true);
    expect(light.background).toMatch(/^rgba\(\d+, \d+, \d+, 0\.85\)$/);
    expect(light.accent).toMatch(/^rgb\(/);
    expect(light.border).toContain('0.24');
    expect(light.primary).toMatch(/^rgb\(/);
    expect(dark.background).toMatch(/^rgba\(\d+, \d+, \d+, 0\.82\)$/);
    expect(dark.accent).toMatch(/^rgb\(/);
    expect(dark.border).toContain('0.26');
    expect(dark.primary).toMatch(/^rgb\(/);
  });

  it('normalizes valid hex values without mapping saved or custom colors to another hue', () => {
    expect(resolveEventColor('#abc')).toBe('#AABBCC');
    expect(resolveEventColor('#5A4FD8')).toBe('#5A4FD8');
    expect(resolveEventColor('#27272A')).toBe(NEUTRAL_TASK_COLOR);
    expect(resolveEventColor('invalid')).toBe(NEUTRAL_TASK_COLOR);
  });

  it('keeps custom colors readable and scales surface tint with opacity', () => {
    const standard = getBlockTextColors('#123456', DEFAULT_CALENDAR_OPACITY, false);
    const soft = getBlockTextColors('#123456', 0.15, false);
    const rich = getBlockTextColors('#123456', 1, false);
    expect(standard.primary).toMatch(/^rgb\(/);
    expect(soft.background).not.toBe(rich.background);
    expect(getBlockTextColors('#123456', DEFAULT_CALENDAR_OPACITY, true).primary).toMatch(/^rgb\(/);
  });

  it('uses only calibrated colors for automatic fallback assignment', () => {
    const allowed = TAG_FALLBACK_PALETTE;
    for (const id of '123456789') expect(allowed).toContain(resolveTagColor(id, null));
    for (const theme of CALENDAR_COLOR_THEMES) {
      expect(theme.preview.length).toBeGreaterThan(4);
      for (const color of Object.values(theme.tagColors)) expect(/^#[\da-f]{6}$/i.test(color)).toBe(true);
    }
  });
});
