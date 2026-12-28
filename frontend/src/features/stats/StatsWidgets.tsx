import { BarChart3, Table2 } from 'lucide-react';
import { useEffect, useId, useRef, useState } from 'react';
import { announce } from '../../components/LiveAnnouncer';
import { IconButton } from '../../components/ui/IconButton';
import { formatDate, t, useI18n } from '../../i18n';
import type { StatsWidgetConfig } from '../../types/domain';
import { dayKey, formatDay, recentDays } from '../../utils/viewData';
import { dailyValues, donutSegments, kpiValue, metricLabel, type StatsContext } from './statsCanvas';

interface Props { widget: StatsWidgetConfig; ctx: StatsContext }

const muted = 'text-[color:var(--text-muted)]';
const unitOf = (metric: string) => (metric === 'focus_minutes' ? t('views.common.minutes') : metric === 'task_completion_rate' ? '%' : t('views.common.items'));

export function KpiWidget({ widget, ctx }: Props) {
  useI18n();
  const { value, unit } = kpiValue(widget.metric, ctx);
  return (
    <div className="text-3xl font-semibold tabular-nums mt-2" style={{ color: widget.color }}>
      {value}<span className={`text-xs font-normal ml-1 ${muted}`}>{unit}</span>
    </div>
  );
}

function useDaySelection(days: Date[]) {
  const [preview, setPreview] = useState<string | null>(null);
  const [selected, setSelected] = useState<string | null>(null);
  const keys = days.map(dayKey);
  const previewIndex = preview === null ? -1 : keys.indexOf(preview);
  const selectedIndex = selected === null ? -1 : keys.indexOf(selected);
  useEffect(() => {
    if (preview !== null && previewIndex < 0) setPreview(null);
    if (selected !== null && selectedIndex < 0) setSelected(null);
  }, [preview, previewIndex, selected, selectedIndex]);

  const activeIndex = previewIndex < 0 ? selectedIndex : previewIndex;
  const dayProps = (key: string, label: string) => ({
    'aria-label': label,
    'aria-pressed': selected === key,
    onMouseEnter: () => setPreview(key),
    onMouseLeave: () => setPreview(null),
    onFocus: () => {
      setPreview(key);
      announce(label);
    },
    onBlur: () => setPreview(null),
    onClick: () => {
      setPreview(null);
      setSelected(selected === key ? null : key);
      if (selected !== key) announce(label);
    },
  });
  return { keys, activeIndex, dayProps };
}

function ChartTableToggle({ showTable, tableId, onToggle }: { showTable: boolean; tableId: string; onToggle: () => void }) {
  const { t } = useI18n();
  return (
    <IconButton
      label={t(showTable ? 'views.stats.viewChart' : 'views.stats.viewTable')}
      icon={showTable ? <BarChart3 className="size-3.5" /> : <Table2 className="size-3.5" />}
      aria-expanded={showTable}
      aria-controls={showTable ? tableId : undefined}
      onClick={onToggle}
      className="fv-target-24 fv-focus-ring relative grid size-5 shrink-0 place-items-center rounded-md text-[color:var(--text-secondary)] hover:bg-[color:var(--surface-hover)] hover:text-[color:var(--text-primary)] transition-colors"
    />
  );
}

interface ChartTableProps {
  id: string;
  metricTitle: string;
  days: Date[];
  values: number[];
  unit: string;
}

function ChartTable({ id, metricTitle, days, values, unit }: ChartTableProps) {
  const { t } = useI18n();
  const captionId = `${id}-caption`;
  return (
    // biome-ignore lint/a11y/noNoninteractiveTabindex: Keyboard users need focus to scroll the table.
    <section id={id} aria-labelledby={captionId} tabIndex={0}
      className="fv-focus-ring mt-1.5 max-h-48 overflow-auto rounded-lg border border-[color:var(--border-hairline)]">
      <table className="w-full border-separate border-spacing-0 text-left text-xs">
        <caption id={captionId} className="sr-only">{metricTitle}</caption>
        <thead className="sticky top-0 bg-[color:var(--surface)] text-[color:var(--text-secondary)]">
          <tr>
            <th scope="col" className="border-b border-[color:var(--border-hairline)] px-2.5 py-1 font-medium">{t('views.stats.tableDate')}</th>
            <th scope="col" className="border-b border-[color:var(--border-hairline)] px-2.5 py-1 text-right font-medium">{metricTitle}</th>
          </tr>
        </thead>
        <tbody className="tabular-nums">
          {days.map((date, index) => (
            <tr key={dayKey(date)}>
              <th scope="row" className="px-2.5 py-1 font-normal text-[color:var(--text-secondary)]">
                {formatDate(date, { year: 'numeric', month: 'short', day: 'numeric' })}
              </th>
              <td className="px-2.5 py-1 text-right text-[color:var(--text-primary)]">
                {values[index]}{unit === '%' ? unit : ` ${unit}`}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </section>
  );
}

const emptyBars = {
  focus_minutes: { tab: 'focus', message: 'views.stats.emptyBarFocus', action: 'views.stats.openFocus' },
  tasks_completed: { tab: 'tasks', message: 'views.stats.emptyBarTasks', action: 'views.stats.openTasks' },
  habit_checkins: { tab: 'habits', message: 'views.stats.emptyBarHabits', action: 'views.stats.openHabits' },
} as const;

type BarProps = Props & { onNavigate?: (tab: 'focus' | 'tasks' | 'habits') => void };

export function BarWidget({ widget, ctx, onNavigate }: BarProps) {
  const { t } = useI18n();
  const [showTable, setShowTable] = useState(false);
  const tableId = useId();
  const range = widget.range ?? 7;
  const days = recentDays(ctx.now, range);
  const values = dailyValues(widget.metric, days, ctx);
  const hasData = values.some((value) => value > 0);
  const max = Math.max(...values, 1);
  const unit = unitOf(widget.metric);
  const metricTitle = metricLabel('bar', widget.metric);
  const { keys, activeIndex, dayProps } = useDaySelection(hasData ? days : []);
  const activeDate = days[activeIndex];
  const empty = emptyBars[widget.metric as keyof typeof emptyBars];
  return (
    <div>
      <div className={`h-5 flex items-center justify-between gap-2 text-xs tabular-nums ${muted}`}>
        <span className="truncate">
          {activeDate && !showTable ? `${formatDay(activeDate)} · ${values[activeIndex]} ${unit}` : metricTitle}
          {hasData && !activeDate && !showTable && ` · ${t('views.stats.selectForDetails')}`}
        </span>
        {hasData && (
          <ChartTableToggle tableId={tableId} showTable={showTable} onToggle={() => setShowTable((shown) => !shown)} />
        )}
      </div>
      {hasData && showTable ? (
        <ChartTable id={tableId} metricTitle={metricTitle} days={days} values={values} unit={unit} />
      ) : (
        <>
          <div className="h-44 flex items-end gap-1.5 border-b border-[color:var(--border-hairline)]">
            {hasData ? days.map((date, index) => {
              const key = keys[index]!;
              const value = values[index]!;
              const label = t('views.stats.heatTooltip', { date: formatDay(date), value, unit });
              return (
                <button key={key} type="button" {...dayProps(key, label)}
                  className="fv-focus-ring focus-visible:relative focus-visible:z-10 flex-1 h-full flex items-end cursor-pointer rounded-t-lg overflow-hidden aria-pressed:ring-2 aria-pressed:ring-[color:var(--accent)]">
                  {value > 0 && (
                    <span data-bar-value={value} className="w-full h-full rounded-t-lg origin-bottom transition-[transform,opacity] duration-300"
                      style={{
                        transform: `scaleY(${Math.max(0.04, Math.round((value / max) * 100) / 100)})`,
                        backgroundColor: widget.color,
                        opacity: activeIndex === index || index === values.length - 1 ? 1 : 0.4,
                      }} />
                  )}
                </button>
              );
            }) : (
              <div className="m-auto text-center">
                <p className={`text-13 ${muted}`}>{t(empty?.message ?? 'views.stats.noData')}</p>
                {empty && onNavigate && (
                  <button type="button" onClick={() => onNavigate(empty.tab)}
                    className="fv-focus-ring mt-2 px-3 py-2 rounded-xl text-sm font-medium bg-[color:var(--accent)] text-[color:var(--on-accent)]">
                    {t(empty.action)}
                  </button>
                )}
              </div>
            )}
          </div>
          <div className="flex gap-1.5 pt-1.5" aria-hidden="true">
            {days.map((date) => (
              <div key={dayKey(date)} className={`flex-1 text-center text-10 ${muted}`}>
                {range > 7 ? date.getDate() : formatDate(date, { weekday: 'short' })}
              </div>
            ))}
          </div>
        </>
      )}
    </div>
  );
}

const R = 52;
const C = 2 * Math.PI * R;

export function DonutWidget({ widget, ctx }: Props) {
  const { t } = useI18n();
  const segments = donutSegments(widget, ctx);
  const total = segments.reduce((sum, seg) => sum + seg.value, 0);
  const isRate = widget.metric === 'task_completion_rate';
  const pct = total ? Math.round((segments[0]!.value / total) * 100) : 0;
  let offset = 0;
  return (
    <div className="flex flex-col items-center gap-4">
      <div className="relative w-32 h-32 flex items-center justify-center">
        <svg width="128" height="128" className="-rotate-90" aria-hidden="true">
          <circle cx="64" cy="64" r={R} fill="none" strokeWidth="9" className="stroke-[color:var(--border-hairline)]" />
          {total > 0 && segments.filter((seg) => seg.color).map((seg) => {
            const length = (seg.value / total) * C;
            const arc = <circle key={seg.label} cx="64" cy="64" r={R} fill="none" stroke={seg.color} strokeWidth="9" strokeDasharray={`${length} ${C - length}`} strokeDashoffset={-offset} />;
            offset += length;
            return arc;
          })}
        </svg>
        <div className="absolute inset-0 flex flex-col items-center justify-center">
          <span className="text-2xl font-semibold tabular-nums text-[color:var(--text-primary)]">{isRate ? `${pct}%` : total}</span>
          <span className={`text-11 ${muted}`}>{isRate ? t('views.stats.overallRate') : unitOf(widget.metric === 'focus_by_project' ? 'focus_minutes' : '')}</span>
        </div>
      </div>
      <div className="w-full space-y-2 pt-3 border-t border-[color:var(--border-hairline)]">
        {total === 0 ? <p className={`text-xs text-center ${muted}`}>{t('views.stats.noData')}</p> : segments.map((seg) => (
          <div key={seg.label} className="flex items-center justify-between text-xs">
            <span className="flex items-center gap-2 text-[color:var(--text-secondary)]">
              <span className="w-2 h-2 rounded-full bg-[#DCD8CE] dark:bg-[#33353B]" style={seg.color ? { backgroundColor: seg.color } : undefined} />{seg.label}
            </span>
            <span className="tabular-nums text-[color:var(--text-primary)]">{seg.value}</span>
          </div>
        ))}
      </div>
    </div>
  );
}

const HEAT_CELL = 24;
const HEAT_GAP = 4;

export function HeatmapWidget({ widget, ctx }: Props) {
  const { t } = useI18n();
  const [showTable, setShowTable] = useState(false);
  const tableId = useId();
  const [containerWidth, setContainerWidth] = useState(0);
  const wrapRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const el = wrapRef.current;
    if (!el) return;
    setContainerWidth(el.clientWidth);
    if (typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver((entries) => {
      const width = entries[0]?.contentRect.width;
      if (width) setContainerWidth(width);
    });
    observer.observe(el);
    return () => observer.disconnect();
  }, []);
  const weeks = containerWidth > 0
    ? Math.max(6, Math.min(52, Math.floor((containerWidth + HEAT_GAP) / (HEAT_CELL + HEAT_GAP))))
    : 16;
  const days = recentDays(ctx.now, weeks * 7);
  const { keys, activeIndex, dayProps } = useDaySelection(days);
  const activeDate = days[activeIndex];
  const tabStop = activeIndex < 0 ? days.length - 1 : activeIndex;
  const values = dailyValues(widget.metric, days, ctx);
  const max = widget.metric === 'task_completion_rate' ? 100 : Math.max(...values, 1);
  const unit = unitOf(widget.metric);
  const metricTitle = metricLabel('heatmap', widget.metric);
  const opacities = [0.3, 0.5, 0.75, 1];
  return (
    <div>
      <div className={`h-5 flex items-center justify-between gap-2 text-xs tabular-nums ${muted}`}>
        <span className="truncate">{showTable ? metricTitle : activeDate
          ? `${formatDay(activeDate)} · ${values[activeIndex]} ${unit}`
          : `${metricTitle} · ${t('views.stats.selectForDetails')}`}</span>
        <div className="flex shrink-0 items-center gap-2">
          <span className="text-11 opacity-80">{t('views.stats.lastWeeks', { count: weeks })}</span>
          <ChartTableToggle tableId={tableId} showTable={showTable} onToggle={() => setShowTable((shown) => !shown)} />
        </div>
      </div>
      <div ref={wrapRef} className={`-m-0.5 w-[calc(100%+4px)] p-1 ${showTable ? '' : 'overflow-x-auto'}`}>
        {showTable ? (
          <ChartTable id={tableId} metricTitle={metricTitle} days={days} values={values} unit={unit} />
        ) : (
          <div className="grid grid-flow-col grid-rows-7 w-max" style={{ gap: HEAT_GAP }}>
            {days.map((date, index) => {
              const value = values[index]!;
              const level = value <= 0 ? 0 : Math.min(4, Math.ceil((value / max) * 4));
              const key = keys[index]!;
              const label = t('views.stats.heatTooltip', { date: formatDay(date), value, unit });
              return (
                <button key={key} type="button" title={label} {...dayProps(key, label)}
                  tabIndex={index === tabStop ? 0 : -1}
                  onKeyDown={(event) => {
                    const offset = { ArrowUp: -1, ArrowDown: 1, ArrowLeft: -7, ArrowRight: 7 }[event.key];
                    if (!offset) return;
                    event.preventDefault();
                    const target = event.currentTarget.parentElement?.children[index + offset];
                    if (target instanceof HTMLButtonElement) target.focus();
                  }}
                  className="fv-focus-ring focus-visible:relative focus-visible:z-10 rounded cursor-pointer aria-pressed:ring-2 aria-pressed:ring-[color:var(--accent)]"
                  style={{ width: HEAT_CELL, height: HEAT_CELL }}>
                  <span className={`block h-full w-full rounded transition-transform hover:scale-105 ${level === 0 ? 'bg-[#F0EEE8] dark:bg-[#2A2926]' : ''}`}
                    style={level ? { backgroundColor: widget.color, opacity: opacities[level - 1] } : undefined} />
                </button>
              );
            })}
          </div>
        )}
      </div>
      {!showTable && (
        <div className={`flex items-center justify-end gap-1.5 pt-2 text-11 ${muted}`}>
          <span>{t('views.stats.less')}</span>
          <span className="w-3 h-3 rounded-[calc(4*var(--u))] bg-[#F0EEE8] dark:bg-[#2A2926]" />
          {opacities.map((opacity) => <span key={opacity} className="w-3 h-3 rounded-[calc(4*var(--u))]" style={{ backgroundColor: widget.color, opacity }} />)}
          <span>{t('views.stats.more')}</span>
        </div>
      )}
    </div>
  );
}
