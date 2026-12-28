import { t, useI18n } from '../i18n';
import { useLayoutEffect, useRef, useState, type FormEvent } from 'react';
import { useKeyboardAwareFocus, useVisualViewportInset } from '../lib/useVisualViewportInset';
import { useCloseTopOverlay } from '../lib/useCloseTopOverlay';
import { useFlipList } from '../lib/useFlipList';
import { Bell, ChevronLeft, ChevronRight, Flag, X } from 'lucide-react';
import type { CustomList, Priority, Task } from '../types';
import { formatTaskRange } from '../features/tasks/taskTiming';
import type { DateTimeRangeValue } from './DateTimeRangeSheet';
import { HalfSheet } from './HalfSheet';
import { mergeTagNames } from '../features/tasks/inlineTags';
import { useHashTagAutocomplete } from '../features/tasks/HashTagAutocomplete';
import { resolveTagColor } from '../utils/colorUtils';
import { PRIORITY_CONFIG } from './taskPresentation';
import { IconButton } from './ui/IconButton';
import { DEFAULT_NEW_TASK_REMINDER_OFFSETS } from '../features/tasks/reminderMeta';

interface Props {
  value: DateTimeRangeValue | null;
  customLists: CustomList[];
  availableTags?: { id: string; label: string; color: string | null }[];
  onUpsertTag?: (name: string, colorHex: string | null) => Promise<string>;
  onAddTask: (task: Omit<Task, 'id'>, schedule?: DateTimeRangeValue) => void | Promise<void>;
  onClose: () => void;
}

const order: Priority[] = ['none', 'low', 'medium', 'high'];
const reminderOptions = [
  { get label() { return t('tasks.reminderAtStart'); }, value: 0 },
  { get label() { return t('tasks.reminder5Minutes'); }, value: 5 },
  { get label() { return t('tasks.reminder15Minutes'); }, value: 15 },
  { get label() { return t('tasks.reminder30Minutes'); }, value: 30 },
  { get label() { return t('tasks.reminder1Hour'); }, value: 60 },
  { get label() { return t('tasks.reminder1Day'); }, value: 1440 },
];
const choiceBase = 'px-2.5 py-1.5 rounded-lg text-xs font-medium active:scale-[0.97] transition-[color,background-color,border-color,transform]';
const activeChoice = 'bg-[color:color-mix(in_srgb,var(--accent)_12%,transparent)] dark:bg-[color:color-mix(in_srgb,var(--accent)_20%,transparent)] text-[color:var(--accent)]';
const inactiveChoice = 'text-[color:var(--text-secondary)] hover:bg-[color:var(--surface-hover)]';
const field = 'w-full rounded-xl bg-[color:var(--surface-inset)] border border-[color:var(--border-hairline)] px-3 py-2 text-13-5 text-[color:var(--text-primary)] placeholder:text-[color:var(--text-muted)] fv-focus-ring focus:border-[color:var(--accent)] transition-colors';
const tagMoveControls = 'pointer-events-none absolute bottom-[calc(100%_-_1px)] left-0 inline-flex rounded-full border border-[color:var(--border-hairline)] bg-[color:var(--surface)] opacity-0 shadow-sm group-hover/tag:pointer-events-auto group-hover/tag:opacity-100 group-focus-within/tag:pointer-events-auto group-focus-within/tag:opacity-100 pointer-coarse:pointer-events-auto pointer-coarse:static pointer-coarse:mr-0.5 pointer-coarse:rounded-none pointer-coarse:border-0 pointer-coarse:bg-transparent pointer-coarse:opacity-100 pointer-coarse:shadow-none';
const tagMoveButton = 'grid size-6 shrink-0 place-items-center rounded-full fv-focus-ring text-[color:var(--text-secondary)] enabled:cursor-pointer enabled:hover:bg-[color:var(--surface-hover)] disabled:opacity-40';

export function CalendarQuickCreate({ value, customLists, availableTags, onUpsertTag, onAddTask, onClose }: Props) {
  const { t } = useI18n();
  return (
    <HalfSheet open={Boolean(value)} onDismiss={onClose} title={t('calendar.newBlock')} placement="bottom" initialFocus={false}>
      {value && <QuickForm key={`${value.date}|${value.startTime}|${value.endTime}`} value={value} customLists={customLists} availableTags={availableTags} onUpsertTag={onUpsertTag} onAddTask={onAddTask} onClose={onClose} />}
    </HalfSheet>
  );
}

function QuickForm({ value, customLists, availableTags = [], onUpsertTag, onAddTask, onClose }: Props & { value: DateTimeRangeValue }) {
  const { t } = useI18n();
  const [title, setTitle] = useState('');
  const [description, setDescription] = useState('');
  const [tags, setTags] = useState<string[]>([]);
  const [newTag, setNewTag] = useState('');
  const [priority, setPriority] = useState<Priority>('none');
  const [listId, setListId] = useState<Task['listId']>('inbox');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [reminderOffsets, setReminderOffsets] = useState<number[]>(() => {
    const initial = value.reminderOffsets ?? [];
    return initial.length ? [...initial] : [...DEFAULT_NEW_TASK_REMINDER_OFFSETS];
  });
  const [dragTag, setDragTag] = useState<string | null>(null);
  const moveTagFocus = useRef<HTMLButtonElement | null>(null);

  useLayoutEffect(() => {
    const button = moveTagFocus.current;
    moveTagFocus.current = null;
    if (!button?.isConnected || tags.length < 2) return;
    const next = button.disabled ? button.parentElement?.querySelector<HTMLButtonElement>('button:not(:disabled)') : button;
    next?.focus();
  }, [tags]);

  const toggleReminder = (offset: number) => setReminderOffsets((current) =>
    current.includes(offset) ? current.filter((item) => item !== offset) : [...current, offset].sort((a, b) => a - b));
  const reminderCount = reminderOffsets.length;
  const reminderSummaryLabel = reminderCount === 0 ? t('tasks.noReminder') : reminderCount > 1 ? t('tasks.reminderCount', { count: reminderCount })
    : reminderOptions.find(({ value }) => value === reminderOffsets[0])?.label ?? t('tasks.custom');

  const bare = (label: string) => label.replace(/^#+/, '').trim();
  const hasTag = (label: string) => tags.some((t) => t.toLowerCase() === bare(label).toLowerCase());
  const toggleTag = (label: string) => setTags((current) => (hasTag(label) ? current.filter((t) => t.toLowerCase() !== bare(label).toLowerCase()) : mergeTagNames(current, [label])));
  const createTag = async () => {
    const name = bare(newTag);
    if (!name) return;
    try {
      if (!availableTags.some((t) => bare(t.label).toLowerCase() === name.toLowerCase())) await onUpsertTag?.(name, null);
      setTags((current) => mergeTagNames(current, [name]));
      setNewTag('');
    } catch {
      setError(t('tasks.createTagFailed'));
    }
  };

  const addHashTag = async (name: string) => {
    try {
      if (!availableTags.some((t) => bare(t.label).toLowerCase() === name.toLowerCase())) await onUpsertTag?.(name, null);
      setTags((current) => mergeTagNames(current, [name]));
    } catch {
      setError(t('tasks.createTagFailed'));
    }
  };
  const titleHash = useHashTagAutocomplete<HTMLInputElement>({ value: title, tags: availableTags, onValueChange: setTitle, onSelectTag: addHashTag });
  const noteHash = useHashTagAutocomplete<HTMLTextAreaElement>({ value: description, tags: availableTags, onValueChange: setDescription, onSelectTag: addHashTag });
  const { keyboardInset, availableHeight } = useVisualViewportInset();
  useKeyboardAwareFocus(titleHash.ref, keyboardInset);
  useCloseTopOverlay(true, onClose);

  /** Drop `from` onto `to`: it takes that pill's position, so dropping on the first pill makes it the primary-color tag. */
  const tagFlip = useFlipList(tags.join('|'));
  const liveMoveTag = (from: string, to: string) => {
    const lowerFrom = from.toLowerCase();
    const lowerTo = to.toLowerCase();
    if (lowerFrom === lowerTo) return;
    const fromIndex = tags.findIndex((t) => t.toLowerCase() === lowerFrom);
    const toIndex = tags.findIndex((t) => t.toLowerCase() === lowerTo);
    if (fromIndex < 0 || toIndex < 0 || fromIndex === toIndex) return;
    tagFlip.snapshot();
    setTags((current) => {
      const moving = current.find((t) => t.toLowerCase() === lowerFrom);
      const at = current.findIndex((t) => t.toLowerCase() === lowerTo);
      if (!moving || at < 0) return current;
      const next = current.filter((t) => t.toLowerCase() !== lowerFrom);
      next.splice(at, 0, moving);
      return next;
    });
  };
  const moveTag = (name: string, target: string | undefined, button: HTMLButtonElement) => {
    if (target === undefined) return;
    if (document.activeElement === button) moveTagFocus.current = button;
    liveMoveTag(name, target);
  };

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    const trimmed = title.trim();
    if (!trimmed || busy) return;
    setBusy(true);
    setError('');
    try {
      await onAddTask({
        title: trimmed, description: description.trim(), completed: false, priority, listId,
        dueDate: value.date, dueLabel: formatTaskRange(value, ''), lunarTag: '',
        tags, subtasks: [], comments: [], attachments: [],
      }, { ...value, reminderOffsets });
      onClose();
    } catch {
      setError(t('tasks.createFailed'));
    } finally {
      setBusy(false);
    }
  };

  return (
    <form onSubmit={(event) => void submit(event)} className="flex min-h-0 flex-col" style={{ paddingBottom: keyboardInset ? keyboardInset : undefined, maxHeight: availableHeight }}>
      <div className="grid shrink-0 grid-cols-[auto_minmax(0,1fr)_auto] items-center gap-2 px-4 pt-2 pb-2">
        <button type="button" onClick={onClose} className="rounded-lg px-2 py-1.5 text-sm whitespace-nowrap text-[color:var(--text-secondary)] hover:bg-[color:var(--surface-hover)] transition-colors">{t('tasks.cancel')}</button>
        <h2 className="min-w-0 truncate text-center text-sm font-semibold text-[color:var(--text-primary)]">{t('calendar.newBlock')}</h2>
        <button type="submit" disabled={!title.trim() || busy} className="rounded-full bg-[color:var(--accent)] px-4 py-1.5 text-sm font-medium whitespace-nowrap text-[color:var(--on-accent)] hover:opacity-90 disabled:opacity-40 active:scale-[0.97] transition-[opacity,transform]">{t('tasks.create')}</button>
      </div>
      <div className="min-h-0 flex-1 space-y-4 overflow-y-auto px-5 pt-1 pb-3">
      <div className="rounded-xl bg-[color:color-mix(in_srgb,var(--accent)_10%,transparent)] dark:bg-[color:color-mix(in_srgb,var(--accent)_15%,transparent)] px-3 py-2 text-13 font-medium tabular-nums text-[color:var(--accent)]">
        {value.date} · {value.startTime}–{value.endTime}
      </div>
      <div className="relative">
        <input ref={titleHash.ref} type="text" value={title} {...titleHash.bind}
          onKeyDown={(event) => {
            titleHash.bind.onKeyDown(event);
            if (event.defaultPrevented || event.key !== 'Enter' || event.nativeEvent.isComposing) return;
            if (window.innerWidth < 768 || window.matchMedia?.('(pointer: coarse)').matches) {
              event.preventDefault();
              event.currentTarget.blur();
            }
          }}
          placeholder={t('tasks.titleEnter')} aria-label={t('tasks.taskTitle')} className={field} />
        {titleHash.popover}
      </div>
      <div className="flex items-center gap-2">
        <select value={String(listId)} onChange={(event) => setListId(event.target.value as Task['listId'])} aria-label={t('tasks.parentList')} className={`${field} flex-1 min-w-0`}>
          <option value="inbox">{t('tasks.inbox')}</option>
          {customLists.map((list) => <option key={list.id} value={list.id}>{list.name}</option>)}
        </select>
        <div className="flex items-center gap-1 shrink-0" role="group" aria-label={t('tasks.priority')}>
          {order.map((item) => (
            <IconButton
              key={item}
              aria-pressed={priority === item}
              label={PRIORITY_CONFIG[item].label}
              title={PRIORITY_CONFIG[item].shortLabel}
              icon={<Flag className="w-3.5 h-3.5" />}
              onClick={() => setPriority(item)}
              className={`grid size-8 place-items-center rounded-lg transition-[background-color,box-shadow,transform] active:scale-[0.97] ${priority === item ? 'bg-[color:color-mix(in_srgb,var(--accent)_12%,transparent)] dark:bg-[color:color-mix(in_srgb,var(--accent)_20%,transparent)] ring-1 ring-[color:color-mix(in_srgb,var(--accent)_40%,transparent)]' : 'hover:bg-[color:var(--surface-hover)]'}`}
              style={{ color: PRIORITY_CONFIG[item].color }}
            />
          ))}
        </div>
      </div>
      <div className='space-y-2'>
        <div className='text-11 font-medium text-[color:var(--text-muted)]'>{t('tasks.tags')}</div>
        <div className='flex flex-wrap items-center gap-1.5' role='group' aria-label={t('tasks.tags')}>
          {tags.length > 0 && (
            // biome-ignore lint/a11y/noRedundantRoles: Safari drops list semantics when CSS removes list markers.
            <ul role='list' aria-label={t('tasks.selectedTags')} className='contents'>
              {tags.map((name, index) => {
                const item = availableTags.find((t) => bare(t.label).toLowerCase() === name.toLowerCase());
                const color = item ? resolveTagColor(item.id, item.color) : '#8F959E';
                return (
                  <li key={name} ref={tagFlip.ref(name)} draggable title={t('tasks.reorderTagsHint')}
                    onDragStart={(event) => { event.dataTransfer.effectAllowed = 'move'; event.dataTransfer.setData('text/plain', name); setDragTag(name); }}
                    onDragOver={(event) => { if (!dragTag) return; event.preventDefault(); event.dataTransfer.dropEffect = 'move'; liveMoveTag(dragTag, name); }}
                    onDrop={(event) => { event.preventDefault(); setDragTag(null); }}
                    onDragEnd={() => setDragTag(null)}
                    className={`group/tag relative inline-flex cursor-grab select-none items-center gap-1 rounded-full border py-1 pl-2.5 pr-1.5 text-xs font-medium active:cursor-grabbing transition-[box-shadow,opacity,scale] duration-150 hover:z-10 focus-within:z-10 ${dragTag === name ? 'opacity-40 scale-95 ring-1 ring-[color:color-mix(in_srgb,var(--accent)_40%,transparent)]' : index === 0 ? 'ring-1 ring-[color:color-mix(in_srgb,var(--accent)_25%,transparent)]' : ''}`}
                    style={{ backgroundColor: `${color}22`, borderColor: color, color }}>
                    <span>{name}</span>
                    {tags.length > 1 && (
                      <span className={tagMoveControls}>
                        <IconButton
                          label={t('tasks.moveTagLeft', { name })}
                          icon={<ChevronLeft className='size-3' />}
                          disabled={index === 0}
                          onClick={(event) => moveTag(name, tags[index - 1], event.currentTarget)}
                          className={tagMoveButton}
                        />
                        <IconButton
                          label={t('tasks.moveTagRight', { name })}
                          icon={<ChevronRight className='size-3' />}
                          disabled={index === tags.length - 1}
                          onClick={(event) => moveTag(name, tags[index + 1], event.currentTarget)}
                          className={tagMoveButton}
                        />
                      </span>
                    )}
                    <IconButton
                      label={t('tasks.removeTag', { name })}
                      showTooltip={false}
                      icon={<X className='size-3' />}
                      onClick={() => toggleTag(name)}
                      className='fv-target-24 relative grid place-items-center rounded-full fv-focus-ring hover:opacity-70'
                    />
                  </li>
                );
              })}
            </ul>
          )}
          {availableTags.filter((tag) => !hasTag(tag.label)).map((tag) => (
            <button key={tag.id} type='button' aria-pressed={false} onClick={() => toggleTag(tag.label)}
              className='rounded-full border px-2.5 py-1 text-xs font-medium fv-focus-ring transition-colors'>
              <span className='mr-1.5 inline-block size-1.5 rounded-full align-middle' style={{ backgroundColor: resolveTagColor(tag.id, tag.color) }} />
              {bare(tag.label)}
            </button>
          ))}
          <input type='text' value={newTag} aria-label={t('tasks.newTag')} placeholder={t('tasks.addNewTag')}
            onChange={(event) => setNewTag(event.target.value)}
            onKeyDown={(event) => {
              if (event.key !== 'Enter' || event.nativeEvent.isComposing) return;
              event.preventDefault();
              void createTag();
            }}
            className='w-24 rounded-full border border-dashed border-[color:var(--border-hairline)] bg-transparent px-2.5 py-1 text-xs text-[color:var(--text-primary)] placeholder:text-[color:var(--text-muted)] fv-focus-ring focus:border-[color:var(--accent)] transition-colors' />
        </div>
      </div>
      <div className='relative'>
        <textarea ref={noteHash.ref} rows={2} value={description} {...noteHash.bind}
          placeholder={t('tasks.optionalNote')} aria-label={t('tasks.note')} className={`${field} resize-none`} />
        {noteHash.popover}
      </div>
      <div className='space-y-1.5'>
        <div className='flex items-center gap-2'>
          <Bell className='h-3.5 w-3.5 shrink-0 text-[color:var(--accent)]' />
          <span className='text-11 font-medium text-[color:var(--text-muted)]'>{t('tasks.reminder')}</span>
          <span className='text-xs text-[color:var(--text-secondary)] tabular-nums'>{reminderSummaryLabel}</span>
        </div>
        <div className='flex flex-wrap gap-1'>
          <button type='button' aria-pressed={reminderCount === 0}
            className={`${choiceBase} ${reminderCount === 0 ? activeChoice : inactiveChoice}`}
            onClick={() => setReminderOffsets([])}>{t('tasks.noReminder')}</button>
          {reminderOptions.map(({ label, value }) => {
            const selected = reminderOffsets.includes(value);
            return <button key={label} type='button' aria-pressed={selected}
              className={`${choiceBase} ${selected ? activeChoice : inactiveChoice}`}
              onClick={() => toggleReminder(value)}>{label}</button>;
          })}
        </div>
      </div>
      {error && <p role="alert" className="text-xs text-[color:var(--priority-high)]">{error}</p>}
      </div>
      <div className="flex shrink-0 justify-end gap-2 border-t border-[color:var(--border-hairline)] bg-[color:var(--surface)] px-5 py-3">
        <button type="button" onClick={onClose} className="px-3.5 py-1.5 rounded-lg text-xs font-medium text-[color:var(--text-secondary)] hover:bg-[color:var(--surface-hover)] transition-colors">{t('tasks.cancel')}</button>
        <button type="submit" disabled={!title.trim() || busy} className="px-4 py-1.5 rounded-full bg-[color:var(--accent)] text-[color:var(--on-accent)] text-xs font-medium hover:opacity-90 disabled:opacity-40 active:scale-[0.97] transition-[opacity,transform]">{t('tasks.create')}</button>
      </div>
    </form>
  );
}
