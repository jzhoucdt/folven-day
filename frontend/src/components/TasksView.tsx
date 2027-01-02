import { formatDate, useI18n } from '../i18n';
import type { SyncMode } from '../lib/apiClient';
import React, { useCallback, useEffect, useId, useMemo, useRef, useState } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import {
  Check,
  ChevronDown,
  ArrowUp,
  Bell,
  FileText,
  Flag,
  ListChecks,
  Repeat2,
  MessageSquare,
  Paperclip,
  Menu,
  MoreHorizontal,
  Pencil,
  Plus,
  Search,
  Sparkles,
  Tag,
  Trash2,
  X,
} from 'lucide-react';
import type { CustomList, Habit, ListId, Priority, Task } from '../types';
import { currentDate } from '../features/tasks/taskData';
import { mergeTagNames } from '../features/tasks/inlineTags';
import { useHashTagAutocomplete } from '../features/tasks/HashTagAutocomplete';
import { NEUTRAL_TASK_COLOR, resolveTagColor } from '../utils/colorUtils';
import { emptyTaskRange, formatTaskRange, defaultNewTaskRange } from '../features/tasks/taskTiming';
import { haptics } from '../lib/haptics';
import { parseNaturalInput } from '../lib/naturalDateParser';
import { describeRepeat } from '../features/tasks/repeatMeta';
import { useKeyboardAwareFocus, useVisualViewportInset } from '../lib/useVisualViewportInset';
import { useFlipList } from '../lib/useFlipList';
import { useReducedMotion } from '../lib/useReducedMotion';
import { TaskCollapsiblePanel } from './TaskCollapsiblePanel';
import { ActionMenu } from './ActionMenu';
import type { DateTimeRangeValue } from './DateTimeRangeSheet';
import { HalfSheet } from './HalfSheet';
import { createLazyView, LazyViewBoundary } from './LazyViewBoundary';
import { PRIORITY_CONFIG } from './taskPresentation';
import { TaskCheckbox } from './TaskCheckbox';
import { HabitCheckCircle } from '../features/habits/HabitMotion';
import { TaskPinButton, TaskPinIndicator } from './TaskPin';
import { TaskFilterBar } from './TaskFilterBar';
import { FormField } from './ui/FormField';
import { applyTaskFilter, defaultTaskFilter, type TaskFilterState } from '../features/tasks/taskFilters';
import { compareTaskPins } from '../features/tasks/taskPinning';

const DateTimeRangeSheet = createLazyView(() => import('./DateTimeRangeSheet').then((m) => ({ default: m.DateTimeRangeSheet })));

interface TasksViewProps {
  tasks: Task[];
  activeList: ListId;
  selectedTaskId: string | null;
  onSelectTask: (id: string) => void;
  onToggleTask: (id: string, completed: boolean) => void | Promise<void>;
  onSetTaskPinned?: (id: string, isPinned: boolean) => void | Promise<void>;
  onAddTask: (task: Omit<Task, 'id'>, schedule?: DateTimeRangeValue) => void | Promise<void>;
  onRescheduleTask?: (ids: string[]) => Promise<{ count: number; undo: () => Promise<void> }>;
  customLists?: CustomList[];
  customFilters?: { id: string; name: string }[];
  activeFilterId?: string | null;
  onSelectFilter?: (id: string) => void;
  quickAddRequest?: number;
  initialSchedule?: DateTimeRangeValue;
  onQuickAddHandled?: () => void;
  scopedProjectIds?: Set<string>;
  tagColors?: Record<string, string>;
  tagLabels?: string[];
  isMobile?: boolean;
  onSelectList?: (listId: ListId) => void;
  activeTagLabel?: string;
  tagItems?: { id: string; label: string; color: string | null; count: number }[];
  onAddTag?: () => void;
  onUpsertTag?: (name: string, colorHex: string | null) => Promise<string>;
  onEditTag?: (tagId: string) => void;
  onDeleteTag?: (tagId: string) => void;
  /** Active habits scheduled for today (already filtered by schedule and showInToday). */
  todayHabits?: Habit[];
  onToggleHabit?: (id: string) => void;
  onOpenHabits?: () => void;
  /** Opens the mobile slide-out navigation drawer. */
  onOpenMenu?: () => void;
  syncMode?: SyncMode;
  isSyncHydrating?: boolean;
  showWelcome?: boolean;
  onDismissWelcome?: () => void;
  onOpenSync?: () => void;
}

const listHeaders = (t: ReturnType<typeof useI18n>['t']) => ({
  inbox: {
    title: t('tasks.inbox'),
    subtitle: t('tasks.inboxDescription'),
  },
  today: {
    title: t('calendar.today'),
    subtitle: '',
  },
  next7: {
    title: t('tasks.nextSevenDays'),
    subtitle: t('tasks.nextSevenDescription'),
  },
  filter: {
    title: t('tasks.filters'),
    subtitle: t('tasks.filtersDescription'),
  },
  abandoned: {
    title: t('tasks.abandoned'),
    subtitle: t('tasks.abandonedDescription'),
  },
});

type UndoNotice = { count: number; expiresAt: number; duration: number; undo: () => Promise<void> };

const COMPLETION_DWELL_MS = 240;
const MOTION_EASE = [0.16, 1, 0.3, 1] as const;

const welcomeMessages = {
  local: 'tasks.welcome',
  cloud: 'tasks.welcomeCloud',
  'self-hosted': 'tasks.welcomeSelfHosted',
} as const;

export const TasksView: React.FC<TasksViewProps> = ({
  tasks,
  activeList,
  selectedTaskId,
  onSelectTask,
  onToggleTask,
  onSetTaskPinned,
  onAddTask,
  onRescheduleTask,
  customLists = [],
  customFilters = [],
  activeFilterId,
  quickAddRequest = 0,
  initialSchedule,
  onQuickAddHandled,
  scopedProjectIds,
  tagColors = {},
  tagLabels = [],
  isMobile = false,
  activeTagLabel,
  tagItems = [],
  onUpsertTag,
  onEditTag,
  onDeleteTag,
  todayHabits = [],
  onToggleHabit,
  onOpenHabits,
  onOpenMenu,
  syncMode = 'local',
  isSyncHydrating = false,
  showWelcome,
  onDismissWelcome,
}) => {
  const { t, locale } = useI18n();
  const [quickTitle, setQuickTitle] = useState('');
  const [pickedTags, setPickedTags] = useState<string[]>([]);
  const [quickPriority, setQuickPriority] = useState<Priority>('none');
  const [quickSchedule, setQuickSchedule] = useState<DateTimeRangeValue>();
  const [showDatePicker, setShowDatePicker] = useState(false);
  const [datePickerRequested, setDatePickerRequested] = useState(false);
  const openDatePicker = () => {
    setDatePickerRequested(true);
    setShowDatePicker(true);
  };
  const [showQuickAdd, setShowQuickAdd] = useState(false);
  const [tagMenuOpen, setTagMenuOpen] = useState(false);
  const tagMenuTriggerRef = useRef<HTMLButtonElement>(null);
  const [quickNote, setQuickNote] = useState('');
  const [showNote, setShowNote] = useState(false);
  const [tagPickerOpen, setTagPickerOpen] = useState(false);
  const [quickNewTag, setQuickNewTag] = useState('');
  const [creatingQuickTag, setCreatingQuickTag] = useState(false);
  const tagPickerRef = useRef<HTMLDivElement>(null);
  const activeTagItem = activeTagLabel ? tagItems.find((tag) => tag.label === activeTagLabel) : undefined;
  const [showCompleted, setShowCompleted] = useState(true);
  const [showOverdue, setShowOverdue] = useState(true);
  const [showHabits, setShowHabits] = useState(true);
  const [completionUndo, setCompletionUndo] = useState<UndoNotice>();
  const [rolloverUndo, setRolloverUndo] = useState<UndoNotice>();
  const [rolloverBusy, setRolloverBusy] = useState(false);
  const [rolledIds, setRolledIds] = useState<Map<string, number>>(() => new Map());
  const rolledTimer = useRef<number | undefined>(undefined);
  useEffect(() => () => window.clearTimeout(rolledTimer.current), []);
  const [quickBusy, setQuickBusy] = useState(false);
  const [starterBusy, setStarterBusy] = useState(false);
  const starterBusyRef = useRef(false);
  const [quickAddHighlight, setQuickAddHighlight] = useState(false);
  const [error, setError] = useState('');
  const [searchQuery, setSearchQuery] = useState('');
  const [mobileSearchOpen, setMobileSearchOpen] = useState(false);
  const [quickList, setQuickList] = useState<Task['listId']>();
  const [filterState, setFilterState] = useState<TaskFilterState>(defaultTaskFilter);
  const hashTags = useHashTagAutocomplete<HTMLInputElement>({
    value: quickTitle,
    tags: tagItems,
    onValueChange: setQuickTitle,
    onSelectTag: (name) => setPickedTags((current) => mergeTagNames(current, [name])),
  });
  const quickInput = hashTags.ref;
  const { keyboardInset, availableHeight } = useVisualViewportInset();
  useKeyboardAwareFocus(quickInput, keyboardInset, isMobile && showQuickAdd);
  const noteHashTags = useHashTagAutocomplete<HTMLInputElement>({
    value: quickNote,
    tags: tagItems,
    onValueChange: setQuickNote,
    onSelectTag: (name) => setPickedTags((current) => mergeTagNames(current, [name])),
  });
  const pendingCompletion = useRef(new Set<string>());
  const [dwellingIds, setDwellingIds] = useState<Set<string>>(() => new Set());
  const dwellTimersRef = useRef(new Map<string, number>());
  const overdueRowsId = useId();
  const habitsRowsId = useId();
  const completedRowsId = useId();
  const reducedMotion = useReducedMotion();

  const clearDwell = useCallback((id: string) => {
    const timer = dwellTimersRef.current.get(id);
    if (timer !== undefined) {
      window.clearTimeout(timer);
      dwellTimersRef.current.delete(id);
    }
    setDwellingIds((current) => {
      if (!current.has(id)) return current;
      const next = new Set(current);
      next.delete(id);
      return next;
    });
  }, []);

  const clearAllDwells = useCallback(() => {
    dwellTimersRef.current.forEach((timer) => window.clearTimeout(timer));
    dwellTimersRef.current.clear();
    setDwellingIds((current) => (current.size ? new Set() : current));
  }, []);

  useEffect(() => () => {
    dwellTimersRef.current.forEach((timer) => window.clearTimeout(timer));
    dwellTimersRef.current.clear();
  }, []);

  useEffect(() => {
    clearAllDwells();
  }, [activeList, activeTagLabel, activeFilterId, filterState, searchQuery, clearAllDwells]);

  useEffect(() => {
    if (reducedMotion) clearAllDwells();
  }, [reducedMotion, clearAllDwells]);
  const today = currentDate();
  const weekEnd = currentDate(6);
  const tomorrow = currentDate(1);
  const schedule = useMemo(() => quickSchedule ?? defaultNewTaskRange(activeList === 'today' ? { ...emptyTaskRange, date: today } : emptyTaskRange), [quickSchedule, activeList, today]);
  const [ignoredParse, setIgnoredParse] = useState('');
  const parsedQuick = useMemo(() => parseNaturalInput(quickTitle), [quickTitle, locale]);
  const activeParse = parsedQuick && parsedQuick.label !== ignoredParse ? parsedQuick : null;
  const effectiveSchedule = useMemo<DateTimeRangeValue>(() => (activeParse
    ? { ...schedule, date: activeParse.date ?? schedule.date, startTime: activeParse.startTime ?? schedule.startTime, rrule: activeParse.rrule ?? schedule.rrule }
    : schedule), [activeParse, schedule]);

  const bareTag = (label: string) => label.replace(/^#+/, '').trim();
  const isPicked = (label: string) => pickedTags.some((name) => name.toLowerCase() === bareTag(label).toLowerCase());
  const togglePickedTag = (label: string) => setPickedTags((current) => (
    isPicked(label) ? current.filter((name) => name.toLowerCase() !== bareTag(label).toLowerCase()) : mergeTagNames(current, [label])
  ));

  useEffect(() => {
    if (!tagPickerOpen) return;
    const onMouseDown = (event: MouseEvent) => {
      if (!tagPickerRef.current?.contains(event.target as Node)) setTagPickerOpen(false);
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setTagPickerOpen(false);
    };
    document.addEventListener('mousedown', onMouseDown);
    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('mousedown', onMouseDown);
      document.removeEventListener('keydown', onKeyDown);
    };
  }, [tagPickerOpen]);

  useEffect(() => {
    if (!quickAddRequest) return;
    if (initialSchedule) setQuickSchedule(initialSchedule.reminderOffsets?.length ? initialSchedule : defaultNewTaskRange(initialSchedule));
    if (isMobile) setShowQuickAdd(true);
    else quickInput.current?.focus();
    onQuickAddHandled?.();
  }, [quickAddRequest, initialSchedule, isMobile, onQuickAddHandled]);

  useEffect(() => {
    if (!completionUndo) return;
    const timeout = window.setTimeout(() => setCompletionUndo(undefined), Math.max(0, completionUndo.expiresAt - Date.now()));
    return () => window.clearTimeout(timeout);
  }, [completionUndo]);

  useEffect(() => {
    if (!rolloverUndo) return;
    const timeout = window.setTimeout(() => setRolloverUndo(undefined), Math.max(0, rolloverUndo.expiresAt - Date.now()));
    return () => window.clearTimeout(timeout);
  }, [rolloverUndo]);

  const filteredTasks = useMemo(() => {
    let result = tasks;

    if (activeTagLabel) {
      result = result.filter((t) => t.tags.includes(activeTagLabel));
    } else if (activeList === 'inbox') {
      result = result.filter((t) => t.listId === 'inbox');
    } else if (activeList === 'today') {
      result = result.filter((t) => t.dueDate === today || ((!t.completed || dwellingIds.has(t.id)) && t.status !== 'abandoned' && t.dueDate && t.dueDate < today));
    } else if (activeList === 'next7') {
      result = result.filter((t) => t.dueDate >= today && t.dueDate <= weekEnd);
    } else if (activeList === 'abandoned') {
      result = result.filter((t) => t.status === 'abandoned');
    } else if (activeList === 'filter' && !activeFilterId) {
      if (dwellingIds.size > 0) {
        const byId = new Map(result.map((t) => [t.id, t]));
        result = applyTaskFilter(
          result.map((t) => (dwellingIds.has(t.id) ? { ...t, completed: false } : t)),
          filterState,
          { today, tomorrow, weekEnd },
        ).map((t) => byId.get(t.id) ?? t);
      } else {
        result = applyTaskFilter(result, filterState, { today, tomorrow, weekEnd });
      }
    } else if (activeList !== 'filter') {
      result = result.filter((t) => scopedProjectIds ? scopedProjectIds.has(t.listId) : t.listId === activeList);
    }

    if (searchQuery.trim()) {
      const q = searchQuery.trim().toLowerCase();
      result = result.filter(
        (t) =>
          t.title.toLowerCase().includes(q) ||
          t.tags.some((tag) => tag.toLowerCase().includes(q)) ||
          t.description.toLowerCase().includes(q)
      );
    }

    return result;
  }, [tasks, activeList, activeTagLabel, searchQuery, filterState, activeFilterId, scopedProjectIds, today, tomorrow, weekEnd, dwellingIds]);

  const activeTasks = filteredTasks.filter((t) => (!t.completed || dwellingIds.has(t.id)) && t.status !== 'abandoned').sort(compareTaskPins);
  const overdueTasks = activeList === 'today' ? activeTasks.filter((task) => task.dueDate < today) : [];
  const unpinnedOverdueTasks = overdueTasks.filter((task) => !task.isPinned);
  const dueTodayTasks = activeList === 'today' ? activeTasks.filter((task) => task.dueDate === today) : [];
  const pinnedTodayTasks = [...overdueTasks, ...dueTodayTasks].filter((task) => task.isPinned);
  const currentTasks = activeList === 'today' ? dueTodayTasks.filter((task) => !task.isPinned) : activeTasks;
  const noActiveRows = activeTasks.length === 0;
  const completedTasks = filteredTasks.filter((t) => (t.completed && !dwellingIds.has(t.id)) || t.status === 'abandoned');
  const flipOrderKey = [
    pinnedTodayTasks.map((task) => task.id).join(','),
    unpinnedOverdueTasks.map((task) => task.id).join(','),
    currentTasks.map((task) => task.id).join(','),
  ].join('|');
  const { ref: flipRef, snapshot: snapshotFlip } = useFlipList(flipOrderKey);
  const abandonedCount = completedTasks.filter((t) => t.status === 'abandoned').length;
  const closedLabel = [
    completedTasks.length - abandonedCount > 0 && t('tasks.completedCount', { count: completedTasks.length - abandonedCount }),
    abandonedCount > 0 && t('tasks.abandonedCount', { count: abandonedCount }),
  ].filter(Boolean).join(' · ');

  const handleQuickAdd = async (e: React.FormEvent) => {
    e.preventDefault();
    const title = (activeParse?.title ?? quickTitle).trim();
    const quickTags = mergeTagNames(activeTagLabel ? [activeTagLabel] : [], pickedTags);
    if (!title || quickBusy) return;

    setQuickBusy(true);
    setError('');
    try {
      snapshotFlip();
      await onAddTask({
        title,
        description: quickNote.trim(),
        completed: false,
        priority: quickPriority,
        listId: quickList ?? (customLists.some((list) => list.id === activeList) ? activeList : 'inbox'),
        dueDate: effectiveSchedule.date,
        dueLabel: formatTaskRange(effectiveSchedule, ''),
        lunarTag: '',
        tags: quickTags,
        subtasks: [],
        comments: [],
        attachments: [],
      }, effectiveSchedule);
      setQuickTitle('');
      setPickedTags([]);
      setQuickNote('');
      setShowNote(false);
      setTagPickerOpen(false);
      setQuickPriority('none');
      setQuickSchedule(undefined);
      setIgnoredParse('');
      setQuickList(undefined);
      setShowQuickAdd(false);
    } catch {
      setError(t('tasks.addFailed'));
    } finally {
      setQuickBusy(false);
    }
  };

  const starterTaskTitles = useMemo(
    () => [t('tasks.welcomeStarter1'), t('tasks.welcomeStarter2'), t('tasks.welcomeStarter3')],
    [t],
  );

  const handleWelcomeAdd = () => {
    if (isMobile) {
      setShowQuickAdd(true);
      return;
    }
    setQuickAddHighlight(true);
    quickInput.current?.focus();
    quickInput.current?.scrollIntoView?.({ block: 'nearest' });
  };

  const handleAddStarterTasks = async (titles: string[]) => {
    if (starterBusyRef.current || titles.length === 0) return;
    starterBusyRef.current = true;
    setStarterBusy(true);
    setError('');
    const starterSchedule = defaultNewTaskRange(activeList === 'today' ? { ...emptyTaskRange, date: today } : emptyTaskRange);
    const starterListId: Task['listId'] = customLists.some((list) => list.id === activeList) ? activeList : 'inbox';
    try {
      for (const title of titles) {
        await onAddTask({
          title,
          description: '',
          completed: false,
          priority: 'none',
          listId: starterListId,
          dueDate: starterSchedule.date,
          dueLabel: formatTaskRange(starterSchedule, ''),
          lunarTag: '',
          tags: activeTagLabel ? [activeTagLabel] : [],
          subtasks: [],
          comments: [],
          attachments: [],
        }, starterSchedule);
      }
    } catch {
      setError(t('tasks.addFailed'));
    } finally {
      starterBusyRef.current = false;
      setStarterBusy(false);
    }
  };

  const toggleTask = async (task: Task) => {
    if (pendingCompletion.current.has(task.id)) return;
    pendingCompletion.current.add(task.id);
    setError('');
    const reopening = task.status === 'abandoned';
    const isDwelling = dwellingIds.has(task.id);
    const completing = !task.completed && !reopening && !isDwelling;
    const shouldDwell = completing && !reducedMotion;
    try {
      if (shouldDwell) {
        const existingTimer = dwellTimersRef.current.get(task.id);
        if (existingTimer !== undefined) window.clearTimeout(existingTimer);
        setDwellingIds((current) => {
          const next = new Set(current);
          next.add(task.id);
          return next;
        });
        const timer = window.setTimeout(() => {
          dwellTimersRef.current.delete(task.id);
          snapshotFlip();
          setDwellingIds((current) => {
            if (!current.has(task.id)) return current;
            const next = new Set(current);
            next.delete(task.id);
            return next;
          });
        }, COMPLETION_DWELL_MS);
        dwellTimersRef.current.set(task.id, timer);
      } else {
        clearDwell(task.id);
        snapshotFlip();
      }
      await onToggleTask(task.id, completing);
      if (completing) {
        haptics.fire('success');
        const undo = async () => {
          clearDwell(task.id);
          await onToggleTask(task.id, false);
        };
        setCompletionUndo({ count: 1, duration: 3000, expiresAt: Date.now() + 3000, undo });
      }
    } catch {
      if (shouldDwell) clearDwell(task.id);
      setError(t('tasks.updateFailed'));
    } finally {
      pendingCompletion.current.delete(task.id);
    }
  };

  const setTaskPinned = async (id: string, isPinned: boolean) => {
    setError('');
    snapshotFlip();
    try { await onSetTaskPinned?.(id, isPinned); }
    catch { setError(t('tasks.updateFailed')); }
  };

  const rollOverdue = async () => {
    if (!onRescheduleTask || !overdueTasks.length || rolloverBusy) return;
    setRolloverBusy(true);
    snapshotFlip();
    setRolledIds(new Map(overdueTasks.map((task, index) => [task.id, index])));
    window.clearTimeout(rolledTimer.current);
    rolledTimer.current = window.setTimeout(() => setRolledIds(new Map()), 1200);
    setError('');
    try {
      const result = await onRescheduleTask(overdueTasks.map((task) => task.id));
      if (result.count) setRolloverUndo({ ...result, duration: 5000, expiresAt: Date.now() + 5000 });
      if (result.count < overdueTasks.length) setError(t('tasks.partialRollover'));
    } catch {
      setError(t('tasks.rolloverFailed'));
    } finally {
      setRolloverBusy(false);
    }
  };

  const runUndo = async (notice: UndoNotice, clear: () => void) => {
    if (Date.now() >= notice.expiresAt) return;
    clear();
    snapshotFlip();
    try { await notice.undo(); }
    catch { setError(t('tasks.undoFailed')); }
  };

  const getListDotColor = (listId: Task['listId']) => {
    if (listId === 'inbox') return '#5A4FD8';
    return customLists.find((l) => l.id === listId)?.color || '#5A4FD8';
  };

  const getListLabel = (listId: Task['listId']) => {
    if (listId === 'inbox') return t('tasks.inbox');
    return customLists.find((l) => l.id === listId)?.name || t('tasks.inbox');
  };

  /** The task's first tag drives its primary color; untagged tasks stay a calm neutral slate. */
  const taskAccent = (task: Task) => {
    const first = task.tags[0];
    if (!first) return NEUTRAL_TASK_COLOR;
    const item = tagItems.find((tag) => tag.label === first);
    return item ? resolveTagColor(item.id, item.color) : tagColors[first] ?? NEUTRAL_TASK_COLOR;
  };
  const customList = customLists.find((list) => list.id === activeList);
  const headers = listHeaders(t);
  const headerInfo = activeTagLabel ? { title: `# ${activeTagLabel.replace(/^#+/, '')}`, subtitle: t('tasks.taggedDescription') } : activeList === 'today'
    ? { title: t('calendar.today'), subtitle: formatDate(new Date(), { month: 'long', day: 'numeric', weekday: 'long' }) }
    : activeFilterId ? { title: customFilters.find((filter) => filter.id === activeFilterId)?.name ?? t('tasks.customFilter'), subtitle: '' }
      : headers[activeList as keyof typeof headers] ?? { title: customList?.name ?? t('tasks.title'), subtitle: customList?.description ?? '' };
  const quickAddLabel = t('tasks.addToList', { list: headerInfo.title });
  const searchLabel = t('tasks.searchPlaceholder');
  const renderPin = (task: Task) => onSetTaskPinned ? (
    <TaskPinButton pinned={task.isPinned} indicatePinned onChange={(pinned) => void setTaskPinned(task.id, pinned)}
      className={`relative z-10 fv-focus-ring ${!task.isPinned && !isMobile ? 'opacity-0 group-hover:opacity-100' : ''}`} />
  ) : task.isPinned ? <TaskPinIndicator className="size-3.5 text-[color:var(--text-secondary)]" /> : null;

  const renderTaskRow = (task: Task, overdue = false, rowRef?: (el: HTMLElement | null) => void) => {
    const isSelected = selectedTaskId === task.id;
    const doneSubs = task.subtasks.filter((s) => s.completed).length;
    const hasRepeat = Boolean(task.rrule);
    const hasReminder = (task.reminderOffsets?.length ?? 0) > 0;
    const hasNote = Boolean(task.description?.trim());
    const hasSubtasks = task.subtasks.length > 0;

    return (
      <div
        ref={rowRef}
        key={task.id}
        className={`group relative isolate px-4 py-3.5 flex items-start gap-3.5 transition-colors ${
          isSelected
            ? 'bg-[color:color-mix(in_srgb,var(--accent)_6%,transparent)] dark:bg-[color:color-mix(in_srgb,var(--accent)_9%,transparent)]'
            : 'hover:bg-[#F5F6F8] dark:hover:bg-[#272623]'
        }`}
      >
        <span aria-hidden="true" className="absolute left-0 top-2 bottom-2 w-[calc(3*var(--u))] rounded-full" style={{ backgroundColor: taskAccent(task) }} />
        {/* Extend click selection over row padding while keeping sibling actions above the hit area. */}
        <button
          type="button"
          onClick={() => onSelectTask(task.id)}
          className="flex-1 min-w-0 text-left cursor-pointer rounded-md fv-focus-ring after:absolute after:inset-0"
        >
          <span className="flex flex-col gap-0.5">
            <span className="text-14-5 font-medium leading-snug line-clamp-2 break-words text-[color:var(--text-primary)]">
              {task.title}
            </span>
            <span
              className={`text-xs tabular-nums whitespace-nowrap ${
                overdue ? 'text-[color:var(--priority-high)]'
                  : task.dueDate === today
                  ? 'text-[color:var(--accent)] font-medium'
                  : 'text-[color:var(--text-muted)]'
              }`}
            >
              <span className="inline-flex items-center gap-1.5">
                {hasRepeat && <span className="inline-flex items-center gap-0.5 whitespace-nowrap text-[color:var(--text-muted)]"><Repeat2 aria-label={t('tasks.repeating')} className="w-3 h-3" />{describeRepeat(task.rrule)}</span>}
                {hasReminder && <Bell aria-label={t('tasks.hasReminder')} className="w-3 h-3 text-[color:var(--text-muted)]" />}
                {hasSubtasks ? (
                  <span className="inline-flex items-center gap-0.5 text-[color:var(--text-muted)]" aria-hidden="true">
                    <ListChecks className="w-3 h-3" />{doneSubs}/{task.subtasks.length}
                  </span>
                ) : hasNote ? <FileText aria-label={t('tasks.hasNote')} className="w-3 h-3 text-[color:var(--text-muted)]" /> : null}
                {task.dueLabel}
              </span>
            </span>
          </span>

          {/* Clean Unboxed Metadata Row */}
          <span className="flex flex-wrap items-center gap-x-2 gap-y-1 mt-1.5 text-xs text-[color:var(--text-secondary)]">
            <span className="inline-flex items-center gap-1.5">
              <span
                className="w-1.5 h-1.5 rounded-full"
                style={{ backgroundColor: getListDotColor(task.listId) }}
              />
              {getListLabel(task.listId)}
            </span>

            {task.tags.length > 0 && (
              <>
                <span className="text-[color:var(--text-muted)]" aria-hidden="true">
                  ·
                </span>
                <span className="inline-flex items-center gap-1.5">
                  {task.tags.map((tg) => (
                    <span
                      key={tg}
                      className="font-medium whitespace-nowrap"
                      style={
                        tagColors[tg]
                          ? { color: tagColors[tg] }
                          : undefined
                      }
                    >
                      {tg}
                    </span>
                  ))}
                </span>
              </>
            )}

            {task.subtasks.length > 0 && (
              <>
                <span className="text-[color:var(--text-muted)]" aria-hidden="true">
                  ·
                </span>
                <span className="tabular-nums">
                  {t('tasks.subtaskProgress', { completed: doneSubs, total: task.subtasks.length })}
                </span>
              </>
            )}

            {task.attachments.length > 0 && (
              <>
                <span className="text-[color:var(--text-muted)]" aria-hidden="true">
                  ·
                </span>
                <span className="inline-flex items-center gap-1 tabular-nums">
                  <Paperclip className="w-3 h-3" />
                  {task.attachments.length}
                </span>
              </>
            )}

            {task.comments.length > 0 && (
              <>
                <span className="text-[color:var(--text-muted)]" aria-hidden="true">
                  ·
                </span>
                <span className="inline-flex items-center gap-1 tabular-nums">
                  <MessageSquare className="w-3 h-3" />
                  {task.comments.length}
                </span>
              </>
            )}
          </span>
        </button>
        <div className="relative z-10 order-first pt-0.5">
          <TaskCheckbox
            checked={task.completed || dwellingIds.has(task.id)}
            priority={task.priority}
            onChange={() => void toggleTask(task)}
            label={t('tasks.completeNamed', { title: task.title })}
          />
        </div>
        {renderPin(task)}
      </div>
    );
  };

  const renderCurrentTaskList = (items: Task[]) => (
    <div className="rounded-lg bg-[color:var(--surface)] border border-[color:var(--border-hairline)] shadow-[var(--card-shadow)] divide-y divide-[color:color-mix(in_srgb,var(--border-hairline)_80%,transparent)] overflow-hidden">
      {items.map((task) => {
        const rolledIndex = rolledIds.get(task.id);
        const staggered = rolledIndex !== undefined && !reducedMotion;
        return (
          <motion.div key={task.id}
            initial={staggered ? { opacity: 0, y: -10 } : false}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: reducedMotion ? 0 : 0.2, delay: staggered ? Math.min(rolledIndex * 0.025, 0.2) : 0, ease: MOTION_EASE }}>
            {renderTaskRow(task, activeList === 'today' && task.dueDate < today, flipRef(task.id))}
          </motion.div>
        );
      })}
    </div>
  );

  const parsedChip = activeParse ? (
    <span className="inline-flex min-w-0 max-w-full items-center gap-1 self-start rounded-full bg-[color:color-mix(in_srgb,var(--accent)_15%,transparent)] px-2.5 py-0.5 text-11-5 font-medium text-[color:var(--accent)] dark:bg-[color:color-mix(in_srgb,var(--accent)_20%,transparent)] dark:text-[color:var(--accent)]">
      <span className="truncate">{t('tasks.detectedSchedule', { schedule: activeParse.label })}</span>
      <button type="button" aria-label={t('tasks.ignoreRecognition')} onClick={() => setIgnoredParse(activeParse.label)} className="grid shrink-0 place-items-center rounded-full hover:opacity-70"><X className="h-3 w-3" /></button>
    </span>
  ) : null;
  const handleQuickCreateTag = async () => {
    const clean = quickNewTag.trim().replace(/^#+/, '');
    if (!clean || creatingQuickTag) return;
    setCreatingQuickTag(true);
    setError('');
    try {
      if (onUpsertTag && !tagItems.some((tag) => tag.label.replace(/^#+/, '').toLowerCase() === clean.toLowerCase())) {
        await onUpsertTag(clean, null);
      }
      setPickedTags((current) => mergeTagNames(current, [`#${clean}`]));
      setQuickNewTag('');
    } catch {
      setError(t('tasks.createTagFailed'));
    } finally {
      setCreatingQuickTag(false);
    }
  };

  const currentListId: Task['listId'] = quickList ?? (customLists.some((list) => list.id === activeList) ? activeList : 'inbox');
  const renderMobileQuickAdd = () => (
    <form onSubmit={(event) => void handleQuickAdd(event)} className='flex flex-col gap-3'>
      <div className='relative'>
        <input ref={quickInput} type='text' value={quickTitle} {...hashTags.bind} placeholder={t('tasks.quickPrompt')} aria-label={t('tasks.taskTitle')} enterKeyHint='send'
          className='w-full bg-transparent py-1 text-17 font-medium text-[color:var(--text-primary)] placeholder:text-[color:var(--text-muted)] fv-focus-ring rounded-md' />
        {hashTags.popover}
      </div>
      {parsedChip}
      {showNote && (
        <div className='relative'>
          <input ref={noteHashTags.ref} type='text' value={quickNote} {...noteHashTags.bind} placeholder={t('tasks.optionalNote')} aria-label={t('tasks.note')}
            className='w-full bg-transparent text-14 text-[color:var(--text-primary)] placeholder:text-[color:var(--text-muted)] fv-focus-ring rounded-md' />
          {noteHashTags.popover}
        </div>
      )}
      {pickedTags.length > 0 && (
        <div className='flex flex-wrap items-center gap-1.5'>
          {pickedTags.map((name) => {
            const item = tagItems.find((tag) => bareTag(tag.label).toLowerCase() === name.toLowerCase());
            const color = item ? resolveTagColor(item.id, item.color) : tagColors[name] ?? '#8F959E';
            return (
              <span key={name} className='inline-flex items-center gap-1 rounded-full px-2.5 py-1 text-xs font-medium' style={{ backgroundColor: `${color}22`, color }}>
                #{bareTag(name)}
                <button type='button' aria-label={t('tasks.removeTag', { name })} onClick={() => togglePickedTag(name)} className='grid place-items-center rounded-full hover:opacity-70'><X className='h-3 w-3' /></button>
              </span>
            );
          })}
        </div>
      )}
      {error && <p role='alert' className='text-xs text-[color:var(--priority-high)]'>{error}</p>}
      <div className='flex items-center gap-0.5'>
        <button type='button' onClick={openDatePicker} aria-label={t('tasks.selectDateTime')}
          className='inline-flex h-10 max-w-[38%] items-center rounded-xl px-2.5 text-13 font-medium text-[color:var(--accent)] active:bg-[color:var(--surface-hover)] whitespace-nowrap truncate'>{formatTaskRange(schedule, t('tasks.date'))}</button>
        <button type='button' aria-label={t('tasks.changePriority')} onClick={() => { const order: Priority[] = ['none', 'low', 'medium', 'high']; setQuickPriority(order[(order.indexOf(quickPriority) + 1) % order.length] ?? 'none'); }}
          className='grid size-10 shrink-0 place-items-center rounded-xl active:bg-[color:var(--surface-hover)]' style={{ color: PRIORITY_CONFIG[quickPriority].color }}><Flag className='w-[calc(18*var(--u))] h-[calc(18*var(--u))]' /></button>
        <select value={String(currentListId)} onChange={(event) => setQuickList(event.target.value as Task['listId'])} aria-label={t('tasks.parentList')}
          className='h-10 min-w-0 max-w-[26%] rounded-xl bg-transparent px-1 text-13 text-[color:var(--text-secondary)] fv-focus-ring'>
          <option value='inbox'>{t('tasks.inbox')}</option>
          {customLists.map((list) => <option key={list.id} value={list.id}>{list.name}</option>)}
        </select>
        <div ref={tagPickerRef} className='relative shrink-0'>
          <button type='button' aria-label={t('tasks.selectTags')} aria-haspopup='listbox' aria-expanded={tagPickerOpen} onClick={() => setTagPickerOpen((open) => !open)}
            className={`grid size-10 place-items-center rounded-xl active:bg-[color:var(--surface-hover)] ${pickedTags.length > 0 ? 'text-[color:var(--accent)]' : 'text-[color:var(--text-secondary)]'}`}><Tag className='w-[calc(18*var(--u))] h-[calc(18*var(--u))]' /></button>
          {tagPickerOpen && (
            <div role='listbox' aria-multiselectable='true' aria-label={t('tasks.selectTags')} className='absolute left-0 bottom-full z-30 mb-1.5 max-h-60 w-56 overflow-y-auto rounded-xl border border-[#E6E7EB] bg-[#FFFFFF] p-1.5 shadow-lg dark:border-[#2E3036] dark:bg-[#1D1E22]'>
              {tagItems.length === 0 && <div className='px-2 py-1.5 text-xs text-[color:var(--text-muted)]'>{t('tasks.noTagsYet')}</div>}
              {tagItems.map((tag) => {
                const on = isPicked(tag.label);
                return (
                  <button key={tag.id} type='button' role='option' aria-selected={on} onClick={() => togglePickedTag(tag.label)}
                    className={`flex w-full items-center gap-2 rounded-lg px-2.5 py-2.5 text-left text-xs text-[color:var(--text-primary)] ${on ? 'bg-[color:color-mix(in_srgb,var(--accent)_10%,transparent)] dark:bg-[color:color-mix(in_srgb,var(--accent)_15%,transparent)]' : ''}`}>
                    <span className='h-2 w-2 shrink-0 rounded-full' style={{ backgroundColor: resolveTagColor(tag.id, tag.color) }} />
                    <span className='flex-1 truncate'>{tag.label}</span>
                    {on && <Check className='h-3.5 w-3.5 shrink-0 text-[color:var(--accent)]' />}
                  </button>
                );
              })}
              <div className='mt-1 flex items-center gap-1 border-t border-[color:var(--border-hairline)] pt-1.5'>
                <input
                  type='text'
                  value={quickNewTag}
                  onChange={(event) => setQuickNewTag(event.target.value)}
                  onKeyDown={(event) => {
                    if (event.key === 'Enter') {
                      event.preventDefault();
                      event.stopPropagation();
                      void handleQuickCreateTag();
                    }
                  }}
                  placeholder={t('tasks.newTagPlaceholder')}
                  aria-label={t('tasks.newTag')}
                  className='min-w-0 flex-1 rounded-lg bg-[color:var(--surface-inset)] border border-[color:var(--border-hairline)] px-2 py-1.5 text-xs text-[color:var(--text-primary)] placeholder:text-[color:var(--text-muted)] fv-focus-ring'
                />
                <button
                  type='button'
                  disabled={!quickNewTag.trim() || creatingQuickTag}
                  onClick={() => void handleQuickCreateTag()}
                  aria-label={t('tasks.addTag')}
                  className='grid size-7 shrink-0 place-items-center rounded-lg bg-[color:var(--accent)] text-[color:var(--on-accent)] disabled:opacity-40 fv-focus-ring transition-opacity'
                >
                  <Plus className='h-3.5 w-3.5' />
                </button>
              </div>
            </div>
          )}
        </div>
        <button type='button' aria-label={t('tasks.addNote')} aria-pressed={showNote} onClick={() => setShowNote((open) => !open)}
          className={`grid size-10 shrink-0 place-items-center rounded-xl active:bg-[color:var(--surface-hover)] ${showNote || quickNote.trim() ? 'text-[color:var(--accent)]' : 'text-[color:var(--text-secondary)]'}`}><FileText className='w-[calc(18*var(--u))] h-[calc(18*var(--u))]' /></button>
        <button type='submit' aria-label={t('tasks.createTask')} disabled={!quickTitle.trim() || quickBusy}
          className='ml-auto grid size-10 shrink-0 place-items-center rounded-full bg-[color:var(--accent)] text-[color:var(--on-accent)] shadow-sm disabled:opacity-40 active:scale-95 transition-all'><ArrowUp className='w-5 h-5' /></button>
      </div>
    </form>
  );
  const renderQuickAddForm = (inSheet: boolean) => (
      <form
        onSubmit={(event) => void handleQuickAdd(event)}
        onBlur={(event) => {
          if (!event.currentTarget.contains(event.relatedTarget as Node | null)) {
            setQuickAddHighlight(false);
          }
        }}
        data-welcome-focused={quickAddHighlight ? 'true' : undefined}
        className={`relative mb-5 rounded-2xl bg-[color:var(--surface)] border shadow-[var(--card-shadow)] px-4 py-2.5 flex flex-col gap-2 focus-within:border-[color:var(--accent)] focus-within:ring-[3px] focus-within:ring-[color:var(--accent-muted)] transition-[border-color,box-shadow] ${
          quickAddHighlight
            ? 'border-[color:var(--accent)] ring-[3px] ring-[color:var(--accent-muted)]'
            : 'border-[color:var(--border-hairline)]'
        }`}
      >
        <div className="flex items-center gap-3">
        <Plus className="w-4 h-4 text-[color:var(--accent)] shrink-0" aria-hidden="true" />
        <FormField label={quickAddLabel} srOnly>
          {(fieldId) => (
            <input
              id={fieldId}
              ref={quickInput}
              data-sheet-autofocus={inSheet ? true : undefined}
              type="text"
              value={quickTitle}
              {...hashTags.bind}
              placeholder={quickAddLabel}
              className="flex-1 bg-transparent text-14 text-[color:var(--text-primary)] placeholder:text-[color:var(--text-muted)] fv-focus-ring rounded-md min-w-0"
            />
          )}
        </FormField>

        {hashTags.popover}

        {/* Interactive Priority Cycle Button */}
        <button
          type="button"
          onClick={() => {
            const order: Priority[] = ['none', 'low', 'medium', 'high'];
            const next = order[(order.indexOf(quickPriority) + 1) % order.length];
            setQuickPriority(next ?? 'none');
          }}
          title={t('tasks.changePriority')}
          className="flex items-center gap-1 px-2 py-1 rounded-lg text-xs hover:bg-[color:var(--surface-hover)] active:scale-[0.97] transition-all whitespace-nowrap shrink-0"
          style={{ color: PRIORITY_CONFIG[quickPriority].color }}
        >
          <Flag className="w-3.5 h-3.5" />
          <span className="hidden sm:inline">{PRIORITY_CONFIG[quickPriority].shortLabel}</span>
        </button>

        <button
          type="button"
          onClick={openDatePicker}
          title={t('tasks.selectDateTime')}
          className="px-2 py-1 rounded-lg text-xs text-[color:var(--text-secondary)] hover:bg-[color:var(--surface-hover)] active:scale-[0.97] transition-all whitespace-nowrap shrink-0"
        >
          {formatTaskRange(schedule, t('tasks.date'))}
        </button>

        <div ref={tagPickerRef} className="relative shrink-0">
          <button
            type="button"
            aria-label={t('tasks.selectTags')}
            aria-haspopup="listbox"
            aria-expanded={tagPickerOpen}
            onClick={() => setTagPickerOpen((open) => !open)}
            title={t('tasks.addTag')}
            className={`grid size-7 place-items-center rounded-lg fv-focus-ring hover:bg-[color:var(--surface-hover)] active:scale-[0.97] transition-all ${pickedTags.length > 0 ? 'text-[color:var(--accent)]' : 'text-[color:var(--text-secondary)]'}`}
          >
            <Tag className="w-3.5 h-3.5" />
          </button>
          {tagPickerOpen && (
            <div role="listbox" aria-multiselectable="true" aria-label={t('tasks.selectTags')} className="absolute right-0 top-full z-30 mt-1.5 max-h-60 w-52 overflow-y-auto rounded-xl border border-[#E6E7EB] bg-[#FFFFFF] p-1 shadow-lg dark:border-[#2E3036] dark:bg-[#1D1E22]">
              {tagItems.length === 0 && <div className="px-2.5 py-2 text-xs text-[color:var(--text-muted)]">{t('tasks.noTagsQuickCreate')}</div>}
              {tagItems.map((tag) => {
                const on = isPicked(tag.label);
                return (
                  <button key={tag.id} type="button" role="option" aria-selected={on} onClick={() => togglePickedTag(tag.label)}
                    className={`flex w-full items-center gap-2 rounded-lg px-2.5 py-2 text-left text-xs fv-focus-ring transition-colors text-[color:var(--text-primary)] ${on ? 'bg-[color:color-mix(in_srgb,var(--accent)_10%,transparent)] dark:bg-[color:color-mix(in_srgb,var(--accent)_15%,transparent)]' : 'hover:bg-[color:var(--surface-hover)]'}`}>
                    <span className="h-2 w-2 shrink-0 rounded-full" style={{ backgroundColor: resolveTagColor(tag.id, tag.color) }} />
                    <span className="flex-1 truncate">{tag.label}</span>
                    {on && <Check className="h-3.5 w-3.5 shrink-0 text-[color:var(--accent)]" />}
                  </button>
                );
              })}
            </div>
          )}
        </div>

        <button
          type="button"
          aria-label={t('tasks.addNote')}
          aria-pressed={showNote}
          onClick={() => setShowNote((open) => !open)}
          title={t('tasks.addNote')}
          className={`grid size-7 shrink-0 place-items-center rounded-lg fv-focus-ring hover:bg-[color:var(--surface-hover)] active:scale-[0.97] transition-all ${showNote || quickNote.trim() ? 'text-[color:var(--accent)]' : 'text-[color:var(--text-secondary)]'}`}
        >
          <FileText className="w-3.5 h-3.5" />
        </button>

        {quickTitle.trim() && (
          <button
            type="submit"
            disabled={quickBusy}
            className="px-3 py-1.5 rounded-lg bg-[color:var(--accent)] text-[color:var(--on-accent)] text-xs font-medium hover:opacity-90 transition-opacity whitespace-nowrap shrink-0"
          >
            {t('tasks.add')}
          </button>
        )}
        </div>

        {parsedChip}
        {showNote && (
          <div className="relative">
            <input
              ref={noteHashTags.ref}
              type="text"
              value={quickNote}
              {...noteHashTags.bind}
              placeholder={t('tasks.optionalNote')}
              aria-label={t('tasks.note')}
              className="w-full bg-transparent text-13 text-[color:var(--text-primary)] placeholder:text-[color:var(--text-muted)] fv-focus-ring rounded-md min-w-0"
            />
            {noteHashTags.popover}
          </div>
        )}

        {pickedTags.length > 0 && (
          <div className="flex flex-wrap items-center gap-1.5">
            {pickedTags.map((name) => {
              const item = tagItems.find((tag) => bareTag(tag.label).toLowerCase() === name.toLowerCase());
              const color = item ? resolveTagColor(item.id, item.color) : tagColors[name] ?? '#8F959E';
              return (
                <span key={name} className="inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-11 font-medium" style={{ backgroundColor: `${color}22`, color }}>
                  {name}
                  <button type="button" aria-label={t('tasks.removeTag', { name })} onClick={() => togglePickedTag(name)}
                    className="grid place-items-center rounded-full fv-focus-ring hover:opacity-70">
                    <X className="h-3 w-3" />
                  </button>
                </span>
              );
            })}
          </div>
        )}
      </form>
  );

  return (
    <div className={`task-list-content mx-auto flex w-full flex-col min-w-0 bg-[color:var(--canvas)] ${isMobile ? 'h-full px-4 pt-3 pb-24' : 'min-h-full px-7 py-6'}`}>
      {/* Workspace Header */}
      {isMobile && (
        <div className="mb-3">
          <div className="flex items-center gap-1 -mx-1">
            <button type="button" onClick={onOpenMenu} aria-label={t('tasks.openNavigation')}
              className="grid size-10 shrink-0 place-items-center rounded-xl text-[color:var(--text-primary)] active:bg-[color:var(--surface-hover)] transition-colors">
              <Menu className="w-[calc(22*var(--u))] h-[calc(22*var(--u))]" />
            </button>
            <h1 className="min-w-0 truncate text-20 font-bold tracking-tight text-[color:var(--text-primary)]">{headerInfo.title}</h1>
            <span className="shrink-0 text-sm font-medium text-[color:var(--text-muted)] tabular-nums">{activeTasks.length}</span>
            <div className="flex-1" />
            <button type="button" onClick={() => { if (mobileSearchOpen) setSearchQuery(''); setMobileSearchOpen((open) => !open); }}
              aria-label={mobileSearchOpen ? t('tasks.closeSearch') : t('tasks.search')} aria-pressed={mobileSearchOpen}
              className={`grid size-10 shrink-0 place-items-center rounded-xl active:bg-[color:var(--surface-hover)] transition-colors ${mobileSearchOpen ? 'text-[color:var(--accent)]' : 'text-[color:var(--text-secondary)]'}`}>
              {mobileSearchOpen ? <X className="w-5 h-5" /> : <Search className="w-5 h-5" />}
            </button>
          </div>
          {mobileSearchOpen && (
            <div className="relative mt-2">
              <Search className="w-4 h-4 text-[color:var(--text-muted)] absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" aria-hidden="true" />
              <FormField label={searchLabel} srOnly>
                {(fieldId) => (
                  <input id={fieldId} type="text" autoFocus value={searchQuery} onChange={(e) => setSearchQuery(e.target.value)} placeholder={searchLabel}
                    className="w-full pl-9 pr-3 py-2 text-14 rounded-xl bg-[#F5F6F8] dark:bg-[#17181B] border border-transparent text-[color:var(--text-primary)] placeholder:text-[color:var(--text-muted)] fv-focus-ring focus:border-[color:var(--accent)] transition-colors" />
                )}
              </FormField>
            </div>
          )}
        </div>
      )}
      <div className="window-titlebar-safe-header hidden md:flex flex-wrap items-end justify-between gap-3 mb-5">
        <div className="min-w-0">
          <div className="flex items-baseline gap-2.5">
            <h1 className="min-w-0 truncate text-22 font-semibold tracking-tight text-[color:var(--text-primary)]">
              {headerInfo.title}
            </h1>
            <span className="text-sm font-medium text-[color:var(--text-muted)] tabular-nums">
              {activeTasks.length}
            </span>
            {activeTagItem && onEditTag && onDeleteTag && (
              <div className="relative self-center">
                <button ref={tagMenuTriggerRef} type="button" aria-label={t('tasks.tagActions')} aria-haspopup="menu" aria-expanded={tagMenuOpen} onClick={() => setTagMenuOpen((open) => !open)}
                  className="p-1 rounded-lg text-[color:var(--text-secondary)] hover:bg-[color:var(--surface-hover)] fv-focus-ring transition-colors">
                  <MoreHorizontal className="w-4 h-4" />
                </button>
                <ActionMenu
                  open={tagMenuOpen}
                  onClose={() => setTagMenuOpen(false)}
                  triggerRef={tagMenuTriggerRef}
                  ariaLabel={t('tasks.tagActions')}
                  backdrop={{ className: 'fixed inset-0 z-30' }}
                  className="absolute left-0 top-full mt-1 z-40 min-w-[132px] rounded-xl border border-[color:var(--border-hairline)] bg-[color:var(--surface)] p-1 shadow-lg"
                >
                  <button type="button" role="menuitem" onClick={() => { setTagMenuOpen(false); onEditTag(activeTagItem.id); }}
                    className="w-full flex items-center gap-2 px-2.5 py-1.5 rounded-lg text-xs text-[color:var(--text-primary)] hover:bg-[color:var(--surface-hover)] fv-focus-ring transition-colors">
                    <Pencil className="w-3.5 h-3.5" />{t('tasks.editTag')}
                  </button>
                  <button type="button" role="menuitem" onClick={() => { setTagMenuOpen(false); onDeleteTag(activeTagItem.id); }}
                    className="w-full flex items-center gap-2 px-2.5 py-1.5 rounded-lg text-xs text-[color:var(--priority-high)] hover:bg-[color:var(--surface-hover)] fv-focus-ring transition-colors">
                    <Trash2 className="w-3.5 h-3.5" />{t('tasks.deleteTag')}
                  </button>
                </ActionMenu>
              </div>
            )}
          </div>
          {headerInfo.subtitle && <p className="text-13 text-[color:var(--text-secondary)] mt-1">
            {headerInfo.subtitle}
          </p>}
        </div>

        {/* Clean Live Search Input */}
        {!isMobile && (
          <div className="relative w-56 max-w-full shrink-0">
            <Search className="w-3.5 h-3.5 text-[color:var(--text-muted)] absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" aria-hidden="true" />
            <FormField label={searchLabel} srOnly>
              {(fieldId) => (
                <input
                  id={fieldId}
                  type="text"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder={searchLabel}
                  className="w-full pl-8 pr-3 py-1.5 text-13 rounded-xl bg-[color:var(--surface)] border border-[color:var(--border-hairline)] text-[color:var(--text-primary)] placeholder:text-[color:var(--text-muted)] fv-focus-ring focus:border-[color:var(--accent)] transition-colors"
                />
              )}
            </FormField>
          </div>
        )}
      </div>

      {/* Composable filters (date / priority / tag / list / status) */}
      {activeList === 'filter' && !activeFilterId && (
        <TaskFilterBar filter={filterState} onChange={setFilterState} tagLabels={tagLabels} tagColors={tagColors} lists={customLists} matchCount={filteredTasks.length} defaultCollapsed={false} />
      )}

      <HalfSheet open={showQuickAdd && isMobile} onDismiss={() => setShowQuickAdd(false)} title={t('tasks.newTask')} placement="bottom" initialFocus={false}>
        <div className="px-4 pt-2 pb-5 overflow-y-auto" style={{ paddingBottom: keyboardInset ? keyboardInset + 16 : undefined, maxHeight: availableHeight }}>
          <div className="mb-3 flex items-center justify-between">
            <h2 className="text-sm font-semibold text-[color:var(--text-primary)]">{t('tasks.newTask')}</h2>
            <button type="button" onClick={() => setShowQuickAdd(false)}
              className="text-xs text-[color:var(--text-secondary)] hover:text-[color:var(--text-primary)]">{t('tasks.close')}</button>
          </div>
          {renderMobileQuickAdd()}
        </div>
      </HalfSheet>
      {!isMobile && renderQuickAddForm(false)}

      {!isMobile && error && <p role="alert" className="mb-2 text-xs text-[color:var(--priority-high)]">{error}</p>}
      {datePickerRequested && (
        <LazyViewBoundary resetKey={showDatePicker ? 'open' : 'closed'} onRetry={DateTimeRangeSheet.reset}
          onDismiss={() => { setShowDatePicker(false); setDatePickerRequested(false); }} overlay silent={!showDatePicker}>
          <DateTimeRangeSheet open={showDatePicker} value={schedule} onChange={setQuickSchedule} onDismiss={() => setShowDatePicker(false)} />
        </LazyViewBoundary>
      )}
      {isMobile && !showQuickAdd && (
        <button type="button" onClick={() => setShowQuickAdd(true)} aria-label={t('tasks.quickAdd')}
          className="fixed right-5 bottom-[calc(5rem+env(safe-area-inset-bottom))] z-[40] w-14 h-14 rounded-full bg-[color:var(--accent)] text-[color:var(--on-accent)] shadow-lg flex items-center justify-center active:scale-95 transition-transform">
          <Plus className="w-7 h-7" />
        </button>
      )}
      <div className={`space-y-5${isMobile ? ' flex-1 overflow-y-auto pr-0.5' : ''}`}>
        {pinnedTodayTasks.length > 0 && renderCurrentTaskList(pinnedTodayTasks)}
        {(unpinnedOverdueTasks.length > 0 || (overdueTasks.length > 0 && onRescheduleTask)) && (
          <section className="rounded-lg bg-[color:var(--surface)] border border-[color:var(--border-hairline)] shadow-[var(--card-shadow)] overflow-hidden">
            <header className="flex items-center justify-between gap-2 px-4 py-2.5">
              {unpinnedOverdueTasks.length > 0 ? (
                <button type="button" aria-expanded={showOverdue} aria-controls={overdueRowsId}
                  onClick={() => setShowOverdue((open) => !open)}
                  className="flex items-center gap-1.5 text-xs font-medium text-[color:var(--priority-high)]">
                  <ChevronDown className={`w-3.5 h-3.5 ${reducedMotion ? '' : 'transition-transform duration-200'} ${showOverdue ? '' : '-rotate-90'}`} aria-hidden="true" />
                  <span>{t('tasks.overdueCount', { count: overdueTasks.length })}</span>
                </button>
              ) : <span className="text-xs font-medium text-[color:var(--priority-high)]">{t('tasks.overdueCount', { count: overdueTasks.length })}</span>}
              {onRescheduleTask && <button type="button" disabled={rolloverBusy} onClick={() => void rollOverdue()}
                className="px-2.5 py-1.5 rounded-lg text-xs font-medium text-[color:var(--accent)] hover:bg-[color:color-mix(in_srgb,var(--accent)_10%,transparent)] active:scale-[0.97] disabled:opacity-40 transition-all">
                {t('tasks.rollover')}
              </button>}
            </header>
            <TaskCollapsiblePanel id={overdueRowsId} open={showOverdue} reducedMotion={reducedMotion}
              className="divide-y divide-[color:color-mix(in_srgb,var(--border-hairline)_80%,transparent)]">
              {unpinnedOverdueTasks.map((task) => renderTaskRow(task, true, flipRef(task.id)))}
            </TaskCollapsiblePanel>
          </section>
        )}
        {noActiveRows && syncMode !== 'local' && isSyncHydrating ? (
          <div className="task-welcome task-sync-skeleton" role="status">
            <p>{t('tasks.syncing')}</p>
            <span aria-hidden="true" />
          </div>
        ) : noActiveRows && showWelcome ? (
          <section className="task-welcome">
            <button type="button" className="task-welcome-dismiss fv-focus-ring" onClick={onDismissWelcome} aria-label={t('app.notice.dismiss')}><X size={16} aria-hidden="true" /></button>
            <p className="fv-prose">{t(welcomeMessages[syncMode])}</p>
            <button type="button" className="task-welcome-action fv-focus-ring" onClick={handleWelcomeAdd}>
              <Plus size={14} aria-hidden="true" />{t('tasks.welcomeAdd')}
            </button>
            <div className="task-welcome-starters">
              <div className="task-welcome-starters-label">{t('tasks.welcomeStarterPrompt')}</div>
              <div className="task-welcome-starters-row">
                <div className="task-welcome-chips">
                  {starterTaskTitles.map((title) => (
                    <button
                      key={title}
                      type="button"
                      disabled={starterBusy}
                      onClick={() => void handleAddStarterTasks([title])}
                      className="task-welcome-chip fv-focus-ring"
                    >
                      <Plus size={12} aria-hidden="true" />
                      <span>{title}</span>
                    </button>
                  ))}
                </div>
                <button
                  type="button"
                  disabled={starterBusy}
                  onClick={() => void handleAddStarterTasks(starterTaskTitles)}
                  className="task-welcome-sample fv-focus-ring"
                >
                  {t('tasks.welcomeSampleDay')}
                </button>
              </div>
            </div>
          </section>
        ) : noActiveRows ? (
          <div className="rounded-lg bg-[color:var(--surface)] border border-[color:var(--border-hairline)] py-14 px-6 text-center">
            <p className="text-sm font-medium text-[color:var(--text-primary)]">
              {t('tasks.empty')}
            </p>
            <p className="text-xs text-[color:var(--text-muted)] mt-1.5">
              {t(isMobile ? 'tasks.emptyDescriptionMobile' : 'tasks.emptyDescription')}
            </p>
          </div>
        ) : currentTasks.length ? renderCurrentTaskList(currentTasks) : null}

        {/* Today habits: one-tap check-in or lightweight bridge when empty */}
        {activeList === 'today' && !activeFilterId && !activeTagLabel && (todayHabits.length > 0 ? (
          <section className="rounded-lg bg-[color:var(--surface)] border border-[color:var(--border-hairline)] shadow-[var(--card-shadow)] overflow-hidden">
            <header className="flex items-center justify-between gap-2 px-4 py-2.5">
              <button type="button" aria-expanded={showHabits} aria-controls={habitsRowsId} onClick={() => setShowHabits((open) => !open)}
                className="flex items-center gap-1.5 text-xs font-medium text-[color:var(--text-secondary)] hover:text-[color:var(--text-primary)] transition-colors">
                <ChevronDown className={`w-3.5 h-3.5 ${reducedMotion ? '' : 'transition-transform duration-200'} ${showHabits ? '' : '-rotate-90'}`} aria-hidden="true" />
                <span>{t('tasks.habitCount', { completed: todayHabits.filter((habit) => habit.completedToday).length, total: todayHabits.length })}</span>
              </button>
            </header>
            <TaskCollapsiblePanel id={habitsRowsId} open={showHabits} reducedMotion={reducedMotion}>
              <div className="divide-y divide-[color:color-mix(in_srgb,var(--border-hairline)_80%,transparent)] border-t border-[color:color-mix(in_srgb,var(--border-hairline)_80%,transparent)]">
                {todayHabits.map((habit) => {
                  const todayProgress = habit.weekProgress?.at(-1);
                  const state = habit.completedToday ? 'complete' : todayProgress?.state === 'partial' ? 'partial' : 'pending';
                  const partial = state === 'partial';
                  const fraction = partial && todayProgress ? Math.min(1, todayProgress.count / Math.max(1, todayProgress.target)) : 0;
                  return (
                    <motion.button
                      key={habit.id}
                      type="button"
                      onClick={() => onToggleHabit?.(habit.id)}
                      aria-pressed={habit.completedToday}
                      data-checkin-state={state}
                      aria-label={t('tasks.checkInHabit', { name: habit.name })}
                      initial={false}
                      whileTap={reducedMotion ? undefined : 'pressed'}
                      animate={habit.completedToday && !reducedMotion ? 'checked' : 'idle'}
                      className="w-full px-4 py-2.5 flex items-center gap-3.5 text-left hover:bg-[#F5F6F8] dark:hover:bg-[#272623] transition-colors"
                    >
                      <HabitCheckCircle checked={habit.completedToday} partial={partial} fraction={fraction} color={habit.color} size="sm" />
                      <span className={`flex-1 min-w-0 text-14 truncate ${habit.completedToday ? 'line-through text-[color:var(--text-muted)]' : 'text-[color:var(--text-primary)]'}`}>{habit.name}</span>
                      {habit.note && <span className="text-xs text-[color:var(--text-muted)] tabular-nums shrink-0">{habit.note}</span>}
                    </motion.button>
                  );
                })}
              </div>
            </TaskCollapsiblePanel>
          </section>
        ) : onOpenHabits ? (
          <section aria-label={t('tasks.todayHabits')} className="rounded-lg bg-[color:var(--surface)] border border-[color:var(--border-hairline)] shadow-[var(--card-shadow)] px-4 py-3 flex items-center justify-between gap-3">
            <div className="flex items-center gap-2.5 min-w-0">
              <Sparkles className="w-4 h-4 shrink-0 text-[color:var(--accent)]" aria-hidden="true" />
              <div className="min-w-0">
                <div className="text-xs font-medium text-[color:var(--text-primary)]">{t('tasks.todayHabits')}</div>
                <div className="text-11 text-[color:var(--text-muted)] truncate">{t('tasks.todayHabitsEmpty')}</div>
              </div>
            </div>
            <button type="button" onClick={onOpenHabits}
              className="shrink-0 rounded-lg px-2.5 py-1.5 text-xs font-medium text-[color:var(--accent)] hover:bg-[color:color-mix(in_srgb,var(--accent)_10%,transparent)] fv-focus-ring active:scale-[0.97] transition-all whitespace-nowrap">
              {t('tasks.openHabits')}
            </button>
          </section>
        ) : null)}

        {/* Completed Section */}
        {completedTasks.length > 0 && (
          <div className="space-y-2 pb-4">
            <button
              type="button"
              aria-expanded={showCompleted}
              aria-controls={completedRowsId}
              onClick={() => setShowCompleted((v) => !v)}
              className="flex items-center gap-1.5 text-xs font-medium text-[color:var(--text-secondary)] hover:text-[color:var(--text-primary)] transition-colors px-1"
            >
              <ChevronDown className={`w-3.5 h-3.5 ${reducedMotion ? '' : 'transition-transform duration-200'} ${showCompleted ? '' : '-rotate-90'}`} aria-hidden="true" />
              <span>{closedLabel}</span>
            </button>

            <TaskCollapsiblePanel id={completedRowsId} open={showCompleted} reducedMotion={reducedMotion}>
              <div className="rounded-lg bg-[#FFFFFF]/70 dark:bg-[#17181B]/65 border border-[color:var(--border-hairline)] divide-y divide-[color:color-mix(in_srgb,var(--border-hairline)_70%,transparent)] overflow-hidden">
                {completedTasks.map((task) => (
                  <div
                    key={task.id}
                    className={`group relative isolate px-4 py-3 flex items-center gap-3.5 transition-colors ${
                      selectedTaskId === task.id
                        ? 'bg-[color:color-mix(in_srgb,var(--accent)_5%,transparent)] dark:bg-[color:color-mix(in_srgb,var(--accent)_8%,transparent)]'
                        : 'hover:bg-[#F5F6F8] dark:hover:bg-[#272623]'
                    }`}
                  >
                    <button
                      type="button"
                      onClick={() => onSelectTask(task.id)}
                      className="flex-1 min-w-0 flex items-center gap-3.5 text-left cursor-pointer rounded-md fv-focus-ring after:absolute after:inset-0"
                    >
                      {task.status === 'abandoned' && <span className="shrink-0 rounded px-1.5 py-0.5 text-10-5 leading-none bg-[color:var(--border-hairline)] text-[color:var(--text-secondary)]">{t('tasks.abandoned')}</span>}
                      <span className={`flex-1 text-14 line-through truncate ${task.status === 'abandoned' ? 'text-[#A9ADB6] dark:text-[#5A5750]' : 'text-[color:var(--text-muted)]'}`}>
                        {task.title}
                      </span>
                      <span className="text-xs text-[color:var(--text-muted)] tabular-nums shrink-0">
                        {getListLabel(task.listId)}
                      </span>
                    </button>
                    <div className="relative z-10 order-first">
                      <TaskCheckbox
                        checked={task.completed}
                        abandoned={task.status === 'abandoned'}
                        priority={task.priority}
                        onChange={() => void toggleTask(task)}
                        label={task.status === 'abandoned' ? t('tasks.restoreNamed', { title: task.title }) : t('tasks.undoNamedCompletion', { title: task.title })}
                      />
                    </div>
                    {renderPin(task)}
                  </div>
                ))}
              </div>
            </TaskCollapsiblePanel>
          </div>
        )}
      </div>
      <div className="fixed bottom-20 md:bottom-6 left-1/2 -translate-x-1/2 z-[55] grid gap-2 pointer-events-none">
        <AnimatePresence>
          {completionUndo && <TaskUndoSnackbar key="completion" label={t('tasks.completionNotice', { count: completionUndo.count })} notice={completionUndo} onUndo={() => void runUndo(completionUndo, () => setCompletionUndo(undefined))} />}
          {rolloverUndo && <TaskUndoSnackbar key="rollover" label={t('tasks.rolloverNotice', { count: rolloverUndo.count })} notice={rolloverUndo} onUndo={() => void runUndo(rolloverUndo, () => setRolloverUndo(undefined))} />}
        </AnimatePresence>
      </div>
    </div>
  );
};

function TaskUndoSnackbar({ label, notice, onUndo }: { label: string; notice: UndoNotice; onUndo: () => void }) {
  const { t } = useI18n();
  const reducedMotion = useReducedMotion();
  const remaining = Math.max(0, notice.expiresAt - Date.now());
  return <motion.div role="status"
    className="relative pointer-events-auto overflow-hidden rounded-xl px-4 py-2.5 flex items-center gap-4 bg-[color:var(--text-primary)] dark:bg-[color:var(--text-primary)] text-[color:var(--canvas)] shadow-[var(--card-shadow)] text-xs"
    initial={reducedMotion ? false : { opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} exit={reducedMotion ? undefined : { opacity: 0 }}>
    <span>{label}</span>
    <button type="button" onClick={onUndo} aria-label={t('tasks.undoNotice', { label })} className="text-[#9BBFE4] dark:text-[#446A91] font-medium hover:underline">{t('tasks.undo')}</button>
    {!reducedMotion && <motion.span key={notice.expiresAt} aria-hidden="true"
      className="absolute inset-x-0 bottom-0 h-0.5 origin-left bg-[color:var(--accent)]"
      initial={{ scaleX: remaining / notice.duration }} animate={{ scaleX: 0 }}
      transition={{ duration: remaining / 1000, ease: 'linear' }} />}
  </motion.div>;
}
