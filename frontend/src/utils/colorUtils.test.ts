import { describe, expect, it } from 'vitest';
import { CALENDAR_COLOR_THEMES } from '../features/calendar/calendarPalettes';
import {
  DEFAULT_CALENDAR_OPACITY, getBlockTextColors, morandiColors,
  NEUTRAL_TASK_COLOR, resolveEventColor, resolveTagColor,
} from './colorUtils';

describe('calendar colors', () => {
  it('uses the calibrated Morandi hues as the default seven-color theme', () => {
    expect(CALENDAR_COLOR_THEMES.map(({ id }) => id)).toEqual(['morandi', 'airy', 'glacier', 'cream']);
    expect(CALENDAR_COLOR_THEMES[0]!.preview).toEqual([
      '#6B8FB8', '#6FA68C', '#9587B8', '#DDA368', '#D17E7A', '#639FA8', '#8A94A6',
    ]);
    expect(NEUTRAL_TASK_COLOR).toBe('#8A94A6');
  });

  it.each([
    [morandiColors.mistBlue, '#E5EEF7', '#5680B0', '#1C2B3D', '#7CA8DB'],
    [morandiColors.sageGreen, '#E5F2EC', '#549476', '#193027', '#7AC4A1'],
    [morandiColors.dustyViolet, '#EEEAF6', '#8170AB', '#27223B', '#B2A2DA'],
    [morandiColors.warmApricot, '#FBEFE2', '#CE8D4A', '#35271A', '#E9B174'],
    [morandiColors.dustyRose, '#F8E8E7', '#C36A66', '#362022', '#E28E8A'],
    [morandiColors.slateTeal, '#E3F1F3', '#4D8E98', '#182E33', '#74C1CC'],
    [NEUTRAL_TASK_COLOR, '#F2F4F7', '#7E8899', '#1E2026', '#8A94A6'],
  ])('uses exact light and dark surfaces for %s', (color, lightFill, lightBar, darkFill, darkBar) => {
    const light = getBlockTextColors(color, DEFAULT_CALENDAR_OPACITY, false);
    const dark = getBlockTextColors(color, DEFAULT_CALENDAR_OPACITY, true);
    expect([light.background, light.accent, light.border]).toEqual([lightFill, lightBar, expect.stringContaining('0.22')]);
    expect([dark.background, dark.accent, dark.border]).toEqual([darkFill, darkBar, expect.stringContaining('0.28')]);
    expect([light.primary, light.secondary, light.tertiary]).toEqual(['#18181B', '#52525B', '#6B7280']);
    expect([dark.primary, dark.secondary, dark.tertiary]).toEqual(['#F3F4F6', '#A1A6B3', '#8E94A2']);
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
    expect(standard.primary).toBe('#18181B');
    expect(soft.background).not.toBe(rich.background);
    expect(getBlockTextColors('#123456', DEFAULT_CALENDAR_OPACITY, true).primary).toBe('#F3F4F6');
  });

  it('uses only calibrated colors for automatic fallback assignment', () => {
    const allowed = Object.values(morandiColors);
    for (const id of '123456789') expect(allowed).toContain(resolveTagColor(id, null));
    for (const theme of CALENDAR_COLOR_THEMES) {
      expect(theme.preview.length).toBeGreaterThan(4);
      for (const color of Object.values(theme.tagColors)) expect(/^#[\da-f]{6}$/i.test(color)).toBe(true);
    }
  });
});
