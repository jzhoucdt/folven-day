import { useEffect, useMemo, useRef, useState } from 'react';
import { t, useI18nStore } from './i18n';
import { describeError } from './lib/describeError';
import { dayKey } from './utils/viewData';
import { useHabitsWorkspace } from './workspace/useHabitsWorkspace';
import { useTasksWorkspace } from './workspace/useTasksWorkspace';
import { useWorkspaceMetadata } from './workspace/useWorkspaceMetadata';

export { useHabitsWorkspace } from './workspace/useHabitsWorkspace';
export { useTasksWorkspace } from './workspace/useTasksWorkspace';
export { useWorkspaceMetadata } from './workspace/useWorkspaceMetadata';

export function useWorkspaceData(now: Date) {
  const locale = useI18nStore((state) => state.locale);
  const [notice, setNotice] = useState('');

  function report(error: unknown) {
    setNotice(describeError(error));
  }

  const todayKey = dayKey(now);
  const dayAnchor = useMemo(() => new Date(`${todayKey}T12:00:00`), [todayKey]);

  const metadata = useWorkspaceMetadata();
  const habitsWorkspace = useHabitsWorkspace({ now, dayAnchor, locale });
  const tasksWorkspace = useTasksWorkspace({
    tags: metadata.tags,
    dayAnchor,
    locale,
    resolveTagIds: metadata.resolveTagIds,
    report,
  });

  const skippedRecords = useMemo(
    () => [...habitsWorkspace.skippedHabitRecords, ...tasksWorkspace.skippedTaskRecords],
    [habitsWorkspace.skippedHabitRecords, tasksWorkspace.skippedTaskRecords],
  );

  const warnedSkippedRef = useRef<Set<string>>(new Set());
  const skippedCount = skippedRecords.length;
  const skippedSignature = skippedRecords.map((item) => item.key).sort().join(',');
  useEffect(() => {
    for (const item of skippedRecords) {
      if (warnedSkippedRef.current.has(item.key)) continue;
      warnedSkippedRef.current.add(item.key);
      console.warn(`DailyOS skipped malformed ${item.kind} record (${item.id}).`, item.error);
    }
    if (skippedCount > 0) setNotice(t('workspace.malformedRecordsSkipped', { count: skippedCount }));
  }, [skippedCount, skippedSignature, skippedRecords]);

  return {
    records: tasksWorkspace.records,
    projects: metadata.projects,
    tags: metadata.tags,
    tasks: tasksWorkspace.tasks,
    tasksReady: tasksWorkspace.tasksReady,
    customLists: metadata.customLists,
    tagColors: metadata.tagColors,
    filters: metadata.filters,
    habits: habitsWorkspace.habits,
    allHabits: habitsWorkspace.allHabits,
    habitDays: habitsWorkspace.habitDays,
    checkins: habitsWorkspace.checkins,
    notice,
    setNotice,
    report,
    addTask: tasksWorkspace.addTask,
    upsertTag: metadata.upsertTag,
    deleteTag: metadata.deleteTag,
    upsertProject: metadata.upsertProject,
    deleteProject: metadata.deleteProject,
    reorderProjects: metadata.reorderProjects,
    toggleTask: tasksWorkspace.toggleTask,
    abandonTask: tasksWorkspace.abandonTask,
    reopenTask: tasksWorkspace.reopenTask,
    updateTask: tasksWorkspace.updateTask,
    rescheduleTasks: tasksWorkspace.rescheduleTasks,
    uploadAttachments: tasksWorkspace.uploadAttachments,
    openAttachment: tasksWorkspace.openAttachment,
    toggleHabit: habitsWorkspace.toggleHabit,
    addHabit: habitsWorkspace.addHabit,
    toggleHabitDate: habitsWorkspace.toggleHabitDate,
    saveHabit: habitsWorkspace.saveHabit,
    setHabitArchived: habitsWorkspace.setHabitArchived,
    removeHabit: habitsWorkspace.removeHabit,
  };
}
