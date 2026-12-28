import { apiClient } from '../lib/apiClient';
import type { UserProfile } from '../types/domain';
import { getDb } from './db';
import { readUserId } from './entityHooks';
import { getSyncEngine } from './syncEngine';

export async function saveProfile(patch: Partial<UserProfile>): Promise<UserProfile> {
  const id = readUserId();
  const database = getDb();
  const workspace = apiClient.getWorkspaceKey();
  const previous = await database.userProfiles.get(id);
  const optimistic = {
    ...previous, ...patch, id, version: previous?.version ?? 0,
    phoneE164: patch.phoneE164 ?? previous?.phoneE164 ?? '',
    nickname: patch.nickname === undefined ? previous?.nickname ?? null : patch.nickname,
    bio: patch.bio === undefined ? previous?.bio ?? null : patch.bio,
    avatarFileId: patch.avatarFileId === undefined ? previous?.avatarFileId ?? null : patch.avatarFileId,
    createdAt: previous?.createdAt ?? new Date().toISOString(), updatedAt: new Date().toISOString(), deletedAt: null,
  } as UserProfile;
  await database.userProfiles.put(optimistic);
  const payload = Object.fromEntries(Object.entries(patch).map(([key, value]) => [
    key.replace(/[A-Z]/g, (letter) => '_' + letter.toLowerCase()), value,
  ]));
  if (id !== apiClient.getUserId() || workspace !== apiClient.getWorkspaceKey()) {
    await getSyncEngine().enqueueMutation({ entityType: 'userProfile', entityId: id, op: 'upsert', payload: { ...patch } });
    return optimistic;
  }
  const response = await apiClient.request<Record<string, unknown>>('/api/v1/me', { method: 'PATCH', json: payload });
  const profile = {
    ...optimistic,
    id: String(response.id ?? id),
    phoneE164: String(response.phone_e164 ?? optimistic.phoneE164),
    nickname: (response.nickname as string | null) ?? null,
    bio: (response.bio as string | null) ?? null,
    avatarFileId: (response.avatar_file_id as string | null) ?? null,
    version: Number(response.version ?? optimistic.version),
    updatedAt: String(response.updated_at ?? new Date().toISOString()),
  };
  await database.userProfiles.put(profile);
  return profile;
}

export async function refreshProfile(): Promise<UserProfile | undefined> {
  const id = apiClient.getUserId();
  if (!id) return undefined;
  const database = getDb();
  const response = await apiClient.request<Record<string, unknown>>('/api/v1/me');
  const profile: UserProfile = {
    id, version: Number(response.version ?? 0), createdAt: String(response.created_at ?? new Date().toISOString()),
    updatedAt: String(response.updated_at ?? new Date().toISOString()), deletedAt: null, phoneE164: String(response.phone_e164 ?? ''),
    nickname: (response.nickname as string | null) ?? null, bio: (response.bio as string | null) ?? null,
    avatarFileId: (response.avatar_file_id as string | null) ?? null,
  };
  await database.userProfiles.put(profile);
  return profile;
}
