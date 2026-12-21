import { create } from 'zustand';
import { createJSONStorage, persist } from 'zustand/middleware';
import { createDualKeyStateStorage, storageKeyPair } from '../lib/storageKeys';
import type { UserPreferences } from '../types/domain';

export const appearanceStorageKeyPair = storageKeyPair('folven-day-appearance', 'dailyos-appearance', { demoScoped: true });
export const appearanceStorageKey = appearanceStorageKeyPair.current;

export type AppearancePreferences = Pick<UserPreferences, 'theme' | 'sleepModeEnabled'>;

interface AppearanceStore extends AppearancePreferences {
  applyAppearancePreferences: (preferences: Partial<AppearancePreferences>) => void;
}

export const useAppearanceStore = create<AppearanceStore>()(
  persist(
    (set) => ({
      theme: 'system',
      sleepModeEnabled: false,
      applyAppearancePreferences: (preferences) => set(preferences),
    }),
    {
      name: appearanceStorageKey,
      storage: createJSONStorage(() => createDualKeyStateStorage(appearanceStorageKeyPair.legacy)),
      partialize: ({ theme, sleepModeEnabled }) => ({ theme, sleepModeEnabled }),
      merge: (persisted, current) => {
        const saved = persisted as Partial<AppearancePreferences> | undefined;
        const theme = saved?.theme;

        return {
          ...current,
          theme: theme === 'light' || theme === 'dark' || theme === 'system' ? theme : current.theme,
          sleepModeEnabled: typeof saved?.sleepModeEnabled === 'boolean'
            ? saved.sleepModeEnabled
            : current.sleepModeEnabled,
        };
      },
    },
  ),
);
