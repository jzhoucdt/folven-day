import type { CSSProperties } from 'react';
import { t } from '../../i18n';
import { morandiColors, TAG_FALLBACK_PALETTE, type BlockSurfaceColors } from '../../utils/colorUtils';

const { mistBlue, sageGreen, dustyViolet, warmApricot, dustyRose, slateTeal } = morandiColors;

function tagColors(course: string, research: string, development: string, meeting: string, fitness: string, lunar: string, ai: string) {
  return {
    '#课程': course, '#课程作业': course, '#论文实验': research, '#论文修改': research,
    '#系统开发': development, '#组会': meeting, '#健身': fitness, '#农历提醒': lunar, '#ai-wechat': ai,
  } satisfies Record<string, string>;
}

interface CalendarColorTheme {
  id: string;
  name: string;
  preview: readonly string[];
  tagColors: Record<string, string>;
}

export const CALENDAR_COLOR_THEMES: CalendarColorTheme[] = [
  {
    id: 'morandi',
    get name() { return t('calendar.paletteMorandi'); },
    preview: TAG_FALLBACK_PALETTE,
    tagColors: tagColors(mistBlue, dustyViolet, sageGreen, dustyRose, warmApricot, '#C48A9B', slateTeal),
  },
  {
    id: 'airy',
    get name() { return t('calendar.paletteJapan'); },
    preview: ['#5A4FD8', '#2DBE60', '#8B5CF6', '#F59E0B', '#E54D42'],
    tagColors: tagColors('#5A4FD8', '#8B5CF6', '#2DBE60', '#E54D42', '#F59E0B', '#DE82A8', '#06B6D4'),
  },
  {
    id: 'glacier',
    get name() { return t('calendar.paletteGlacier'); },
    preview: ['#4E8AE6', '#45A9C4', '#6F7EE0', '#58AD94', '#7E8FA8'],
    tagColors: tagColors('#4E8AE6', '#6F7EE0', '#58AD94', '#7E8FA8', '#65A8C4', '#8E88CC', '#45A9C4'),
  },
  {
    id: 'cream',
    get name() { return t('calendar.paletteCream'); },
    preview: ['#EC975A', '#E37E8B', '#84BA74', '#DBA94E', '#6EA8AD'],
    tagColors: tagColors('#6EA8AD', '#9B89D6', '#84BA74', '#E37E8B', '#EC975A', '#DC8BA8', '#DBA94E'),
  },
];

export function calendarEventStyle(colors: BlockSurfaceColors): CSSProperties {
  return {
    '--event-bg': colors.background,
    '--event-bar': colors.accent,
    '--event-border': colors.border,
    '--event-title': colors.primary,
    '--event-meta': colors.secondary,
    '--event-tag': colors.tertiary,
  } as CSSProperties;
}
