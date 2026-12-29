import { liveQuery } from 'dexie';
import { useEffect, useState, useSyncExternalStore } from 'react';
import { getDb, useUserId } from '../../runtime';
import type { TaskAttachmentUpload } from '../../storage/db';
import { getActiveAttachmentUploadIds, subscribeActiveAttachmentUploads } from './taskFiles';

const emptyUploads: TaskAttachmentUpload[] = [];
const emptyActiveSet: ReadonlySet<string> = new Set();

export function useTaskAttachmentUploads(taskId: string | null) {
  const userId = useUserId();
  const database = getDb();
  const [snapshot, setSnapshot] = useState<{
    database: typeof database;
    userId: string;
    taskId: string | null;
    uploads: TaskAttachmentUpload[];
  }>({ database, userId, taskId, uploads: emptyUploads });

  useEffect(() => {
    if (!userId || !taskId || typeof database.taskAttachmentUploads?.where !== 'function') return;
    const subscription = liveQuery(() =>
      database.taskAttachmentUploads.where('[userId+taskId]').equals([userId, taskId]).sortBy('createdAt'),
    ).subscribe({
      next: (uploads) => setSnapshot({ database, userId, taskId, uploads }),
      error: (error: unknown) => console.error('DailyOS attachment upload subscription failed', error),
    });
    return () => subscription.unsubscribe();
  }, [database, userId, taskId]);

  const uploadingIds = useSyncExternalStore(
    subscribeActiveAttachmentUploads,
    getActiveAttachmentUploadIds,
    () => emptyActiveSet,
  );

  const uploads =
    taskId && snapshot.database === database && snapshot.userId === userId && snapshot.taskId === taskId
      ? snapshot.uploads
      : emptyUploads;

  return { uploads, uploadingIds };
}
