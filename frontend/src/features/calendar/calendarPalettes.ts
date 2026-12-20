import type { CSSProperties } from 'react';
import { t } from '../../i18n';
import { jewelColors, type BlockSurfaceColors } from '../../utils/colorUtils';

const { graphite, cobalt, emerald, amber, rose, violet, sky } = jewelColors;

function tagColors(course: string, research: string, development: string, meeting: string, fitness: string, lunar: string) {
  return {
    '#课程': course,
    '#课程作业': course,
    '#论文实验': research,
    '#论文修改': research,
    '#系统开发': development,
    '#组会': meeting,
    '#健身': fitness,
    '#农历提醒': lunar,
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
    id: 'airy',
    get name() { return t('calendar.paletteJapan'); },
    preview: [cobalt, emerald, violet, amber, rose, sky, graphite],
    tagColors: tagColors(cobalt, violet, emerald, rose, amber, sky),
  },
  {
    id: 'jewel',
    get name() { return t('calendar.paletteJewel'); },
    preview: [rose, cobalt, amber, violet, emerald, sky, graphite],
    tagColors: tagColors(cobalt, violet, sky, rose, emerald, amber),
  },
  {
    id: 'glacier',
    get name() { return t('calendar.paletteGlacier'); },
    preview: [cobalt, sky, violet, emerald, graphite],
    tagColors: tagColors(cobalt, violet, emerald, graphite, sky, violet),
  },
  {
    id: 'warm',
    get name() { return t('calendar.paletteCream'); },
    preview: [amber, rose, emerald, violet, sky],
    tagColors: tagColors(sky, violet, emerald, rose, amber, rose),
  },
];

export function calendarEventStyle(colors: BlockSurfaceColors): CSSProperties {
  const properties = {
    '--event-bg': colors.background,
    '--event-bar': colors.accent,
    '--event-border': colors.border,
    '--event-title': colors.primary,
    '--event-meta': colors.secondary,
  };
  return properties as CSSProperties;
}
