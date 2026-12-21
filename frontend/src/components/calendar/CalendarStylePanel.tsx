import { Tag, X } from 'lucide-react';
import type React from 'react';
import { useState } from 'react';
import { CALENDAR_COLOR_THEMES } from '../../features/calendar/calendarPalettes';
import { MAX_HOUR_HEIGHT, MIN_HOUR_HEIGHT } from '../../features/calendar/useCalendarTimeline';
import { useI18n } from '../../i18n';
import type { WeekColorMode } from '../../types/domain';
import { DEFAULT_CALENDAR_OPACITY, getBlockTextColors, morandiColors, NEUTRAL_TASK_COLOR } from '../../utils/colorUtils';

interface CalendarStylePanelProps {
  isDark: boolean;
  isMobile: boolean;
  isTimelineView: boolean;
  blockOpacity: number;
  colorMode: WeekColorMode;
  zoomHeight: number;
  zoomPercent: number;
  tagColors: Record<string, string>;
  tagList: string[];
  onChangeBlockOpacity: (value: number) => void;
  onChangeColorMode: (mode: WeekColorMode) => void;
  onSetHourHeight: (value: number) => void;
  onUpdateTagColor: (tagName: string, colorHex: string) => void;
  onClose: () => void;
}

export function CalendarStylePanel({
  isDark,
  isMobile,
  isTimelineView,
  blockOpacity,
  colorMode,
  zoomHeight,
  zoomPercent,
  tagColors,
  tagList,
  onChangeBlockOpacity,
  onChangeColorMode,
  onSetHourHeight,
  onUpdateTagColor,
  onClose,
}: CalendarStylePanelProps) {
  const { t } = useI18n();
  const [newTagInput, setNewTagInput] = useState('');
  const [newTagHex, setNewTagHex] = useState<string>(morandiColors.slateTeal);
  const swatchColor = (color: string) => isDark ? getBlockTextColors(color, DEFAULT_CALENDAR_OPACITY, true).accent : color;

  const handleAddNewTagRule = (event: React.FormEvent) => {
    event.preventDefault();
    const name = newTagInput.trim().replace(/^#/, '');
    if (!name) return;
    onUpdateTagColor(name, newTagHex);
    setNewTagInput('');
  };

  return (
    <div
      className={`bg-[color:var(--surface-inset)] border-y sm:border border-[color:var(--border-hairline)] p-3.5 sm:p-4 space-y-3 shrink-0 animate-fade-in ${
        isMobile ? 'mx-0 mb-1' : 'rounded-2xl mb-3.5'
      }`}
    >
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2.5">
          <label
            htmlFor="calendar-opacity-slider"
            className="text-xs font-medium text-[color:var(--text-primary)] whitespace-nowrap"
          >
            {t('calendar.blockOpacity')}
          </label>
          <input
            id="calendar-opacity-slider"
            type="range"
            min={25}
            max={100}
            value={blockOpacity}
            onChange={(e) => onChangeBlockOpacity(Number(e.target.value))}
            className="w-28 sm:w-40 morandi-slider"
          />
          <span className="text-xs font-mono-num font-semibold text-[color:var(--accent)] w-9 text-right">
            {blockOpacity}%
          </span>
        </div>

        <div className="flex items-center gap-2">
          <div className="inline-flex items-center gap-0.5 p-0.5 rounded-lg bg-[color:var(--surface-inset)] border border-[color:var(--border-hairline)]">
            <button
              type="button"
              onClick={() => onChangeColorMode('tag')}
              className={`px-2.5 py-1 rounded-md text-xs font-medium whitespace-nowrap shrink-0 transition-colors ${
                colorMode === 'tag'
                  ? 'bg-[color:var(--surface)] text-[color:var(--text-primary)] shadow-xs'
                  : 'text-[color:var(--text-secondary)]'
              }`}
            >
              {t('calendar.colorByTag')}
            </button>
            <button
              type="button"
              onClick={() => onChangeColorMode('project')}
              className={`px-2.5 py-1 rounded-md text-xs font-medium whitespace-nowrap shrink-0 transition-colors ${
                colorMode === 'project'
                  ? 'bg-[color:var(--surface)] text-[color:var(--text-primary)] shadow-xs'
                  : 'text-[color:var(--text-secondary)]'
              }`}
            >
              {t('calendar.colorByList')}
            </button>
            <button
              type="button"
              onClick={() => onChangeColorMode('priority')}
              className={`px-2.5 py-1 rounded-md text-xs font-medium whitespace-nowrap shrink-0 transition-colors ${
                colorMode === 'priority'
                  ? 'bg-[color:var(--surface)] text-[color:var(--text-primary)] shadow-xs'
                  : 'text-[color:var(--text-secondary)]'
              }`}
            >
              {t('calendar.colorByPriority')}
            </button>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label={t('calendar.collapseColors')}
            className="p-1 text-[color:var(--text-muted)] hover:text-[color:var(--text-primary)]"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      </div>

      {isMobile && isTimelineView && (
        <div className="flex items-center justify-between gap-2.5 pt-2 border-t border-[color:var(--border-hairline)]">
          <span className="text-xs font-medium text-[color:var(--text-primary)] whitespace-nowrap">
            {t('calendar.timelineZoom')}
          </span>
          <input
            type="range"
            min={MIN_HOUR_HEIGHT}
            max={MAX_HOUR_HEIGHT}
            value={zoomHeight}
            onChange={(e) => onSetHourHeight(Number(e.target.value))}
            className="flex-1 morandi-slider"
          />
          <span className="text-xs font-mono-num text-[color:var(--text-secondary)] w-10 text-right">
            {zoomPercent}%
          </span>
        </div>
      )}

      <div className="pt-2.5 border-t border-[color:var(--border-hairline)] flex flex-wrap items-center gap-2">
        <span className="text-xs font-medium text-[color:var(--text-secondary)] whitespace-nowrap">
          {t('calendar.recommendedColors')}
        </span>
        <div className="flex flex-wrap items-center gap-1.5">
          {CALENDAR_COLOR_THEMES.map((theme) => {
            const palette = tagList.map((tag, index) => [tag, theme.tagColors[tag] ?? theme.preview[index % theme.preview.length]!] as const);
            const isActive = palette.length
              ? palette.every(([tag, color]) => tagColors[tag]?.toLowerCase() === color.toLowerCase())
              : theme.id === 'morandi';
            return (
              <button
                key={theme.id}
                type="button"
                aria-pressed={isActive}
                disabled={palette.length === 0}
                onClick={() => {
                  palette.forEach(([tag, color]) => onUpdateTagColor(tag, color));
                }}
                className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-xl text-11-5 font-medium border transition-all ${
                  isActive
                    ? 'bg-[color:var(--surface)] border-[color:var(--accent)] text-[color:var(--text-primary)] shadow-xs'
                    : 'bg-[color:var(--canvas)] border-[color:var(--border-hairline)] text-[color:var(--text-secondary)] hover:border-[color:var(--border-strong)]'
                }`}
              >
                <span className="flex items-center -space-x-1">
                  {theme.preview.slice(0, 4).map((c) => (
                    <span
                      key={c}
                      className="w-2.5 h-2.5 rounded-full ring-1 ring-[color:var(--surface)]"
                      style={{ backgroundColor: swatchColor(c) }}
                    />
                  ))}
                </span>
                <span>{theme.name}</span>
              </button>
            );
          })}
        </div>
      </div>

      <div className="pt-2.5 border-t border-[color:var(--border-hairline)] space-y-2">
        <div className="flex items-center gap-1.5 text-xs font-medium text-[color:var(--text-primary)]">
          <Tag className="w-3.5 h-3.5 text-[color:var(--accent)]" />
          <span>{t('calendar.tagColors')}</span>
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          {tagList.map((tag) => {
            const hex = tagColors[tag] ?? NEUTRAL_TASK_COLOR;
            return (
              <div
                key={tag}
                className="inline-flex items-center gap-1.5 pl-2 pr-2 py-1 rounded-xl bg-[color:var(--canvas)] border border-[color:var(--border-hairline)]"
              >
                <label
                  className="relative w-3.5 h-3.5 rounded-full cursor-pointer shrink-0 ring-1 ring-[color:var(--border-strong)] overflow-hidden"
                  style={{ backgroundColor: swatchColor(hex) }}
                >
                  <input
                    type="color"
                    value={hex}
                    onChange={(e) => onUpdateTagColor(tag, e.target.value)}
                    className="absolute inset-0 opacity-0 cursor-pointer w-full h-full"
                  />
                </label>
                <span className="text-11-5 font-medium text-[color:var(--text-primary)]">
                  {tag}
                </span>
              </div>
            );
          })}

          <form
            onSubmit={handleAddNewTagRule}
            className="inline-flex items-center gap-1.5 pl-2 pr-1.5 py-0.5 rounded-xl bg-[color:var(--canvas)] border border-dashed border-[color:var(--border-strong)]"
          >
            <label
              className="relative w-3.5 h-3.5 rounded-full cursor-pointer shrink-0 ring-1 ring-[color:var(--border-strong)] overflow-hidden"
              style={{ backgroundColor: swatchColor(newTagHex) }}
            >
              <input
                type="color"
                value={newTagHex}
                onChange={(e) => setNewTagHex(e.target.value)}
                className="absolute inset-0 opacity-0 cursor-pointer w-full h-full"
              />
            </label>
            <input
              type="text"
              value={newTagInput}
              onChange={(e) => setNewTagInput(e.target.value)}
              placeholder={t('tasks.newTagPlaceholder')}
              className="w-18 bg-transparent text-xs text-[color:var(--text-primary)] placeholder:text-[color:var(--text-muted)] focus:outline-none"
            />
            <button
              type="submit"
              disabled={!newTagInput.trim()}
              className="px-2 py-0.5 rounded-md bg-[color:var(--accent)] text-[color:var(--on-accent)] text-11 font-medium disabled:opacity-35"
            >
              {t('tasks.add')}
            </button>
          </form>
        </div>
      </div>
    </div>
  );
}
