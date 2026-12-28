import { useMemo } from 'react';
import type { ProjectPlacement } from '../components/ProjectFormDialog';
import { nextSortOrder, tagLabel } from '../features/tasks/taskData';
import { t } from '../i18n';
import { getDb } from '../storage/db';
import { useEntities, useUserId } from '../storage/entityHooks';
import { getSyncEngine } from '../storage/syncEngine';
import type { SyncEntities, SyncEntityType } from '../types/domain';

export function useWorkspaceMetadata() {
  const userId = useUserId();
  const database = getDb();
  const sync = getSyncEngine();
  const projectEntities = useEntities('project');
  const tags = useEntities('tag');
  const filters = useEntities('smartFilter');

  function upsertEntity<T extends SyncEntityType>(entityType: T, entityId: string, patch: Partial<SyncEntities[T]>) {
    return sync.enqueueMutation({ entityType, entityId, op: 'upsert', payload: { ...patch, userId } });
  }
  function deleteEntity<T extends SyncEntityType>(entityType: T, entityId: string) {
    return sync.enqueueMutation({ entityType, entityId, op: 'delete' });
  }

  const projects = useMemo(() => [...projectEntities].sort((a, b) => a.sortOrder - b.sortOrder), [projectEntities]);
  const customLists = useMemo(
    () => projects.map(({ id, name, colorHex }) => ({ id, name, color: colorHex ?? '#5E8BC7', description: '' })),
    [projects],
  );
  const tagColors = useMemo(
    () => Object.fromEntries(tags.filter(({ colorHex }) => colorHex).map(({ name, colorHex }) => [tagLabel(name), colorHex!])),
    [tags],
  );

  async function resolveTagIds(labels: string[]): Promise<string[]> {
    const current = await database.tags.toArray();
    const ids: string[] = [];
    for (const label of labels) {
      const name = label.replace(/^#+/, '').trim();
      if (!name) continue;
      const existing = current.find((tag) => !tag.deletedAt && tagLabel(tag.name).toLowerCase() === tagLabel(name).toLowerCase());
      const tagId = existing?.id ?? crypto.randomUUID();
      if (ids.includes(tagId)) continue;
      if (!existing) await upsertEntity('tag', tagId, { name, colorHex: null, opacity: 1, sortOrder: nextSortOrder(current) + ids.length });
      ids.push(tagId);
    }
    return ids;
  }

  async function upsertTag(name: string, colorHex: string | null, tagId?: string) {
    const clean = name.replace(/^#+/, '').trim();
    if (!clean) throw new Error(t('workspace.tagNameRequired'));
    const key = tagLabel(clean).toLowerCase();
    if (tagId) {
      if (!tags.some((tag) => tag.id === tagId)) throw new Error(t('workspace.tagMissing'));
      if (tags.some((tag) => tag.id !== tagId && tagLabel(tag.name).toLowerCase() === key)) throw new Error(t('workspace.tagDuplicate'));
      await upsertEntity('tag', tagId, { name: clean, colorHex });
      return tagId;
    }
    const existing = tags.find((tag) => tagLabel(tag.name).toLowerCase() === key);
    const id = existing?.id ?? crypto.randomUUID();
    await upsertEntity('tag', id, existing ? { colorHex } : { name: clean, colorHex, opacity: 1, sortOrder: nextSortOrder(tags) });
    return id;
  }

  /** Soft-deletes the tag (tombstone syncs) and strips it from tasks; tasks themselves are kept. */
  async function deleteTag(tagId: string) {
    const rows = await database.tasks.toArray();
    for (const task of rows) {
      if (task.userId !== userId || task.deletedAt || !task.tagIds.includes(tagId)) continue;
      await upsertEntity('task', task.id, { tagIds: task.tagIds.filter((id) => id !== tagId) });
    }
    await deleteEntity('tag', tagId);
  }

  async function upsertProject(name: string, colorHex: string, projectId?: string, placement?: ProjectPlacement) {
    const clean = name.trim();
    if (!clean) throw new Error(t('workspace.listNameRequired'));
    if (projectId) {
      if (!projects.some((project) => project.id === projectId)) throw new Error(t('workspace.listMissing'));
      await upsertEntity('project', projectId, { name: clean, colorHex, ...placement });
      return projectId;
    }
    const id = crypto.randomUUID();
    await upsertEntity('project', id, { name: clean, parentId: null, colorHex, icon: null, sortOrder: nextSortOrder(projects), isFolder: false, ...placement });
    return id;
  }

  /** Soft-deletes the project (tombstone syncs); its tasks move to the Inbox and subprojects move up one level. */
  async function deleteProject(projectId: string) {
    const target = projects.find((project) => project.id === projectId);
    if (!target) return;
    const rows = await database.tasks.toArray();
    for (const task of rows) {
      if (task.userId !== userId || task.deletedAt || task.projectId !== projectId) continue;
      await upsertEntity('task', task.id, { projectId: null });
    }
    for (const child of projects) {
      if (child.parentId === projectId) await upsertEntity('project', child.id, { parentId: target.parentId });
    }
    await deleteEntity('project', projectId);
  }

  /** Persists the drag-and-drop order by rewriting `sortOrder` for rows whose position changed. */
  async function reorderProjects(orderedIds: string[]) {
    for (const [sortOrder, id] of orderedIds.entries()) {
      const project = projects.find((item) => item.id === id);
      if (project && project.sortOrder !== sortOrder) await upsertEntity('project', id, { sortOrder });
    }
  }

  return {
    projects,
    tags,
    filters,
    customLists,
    tagColors,
    resolveTagIds,
    upsertTag,
    deleteTag,
    upsertProject,
    deleteProject,
    reorderProjects,
  };
}
