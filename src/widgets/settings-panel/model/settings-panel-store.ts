import { createStore } from 'zustand/vanilla';
import type { PreviewSites } from '@/entities/preview-site';
import { defaults } from '@/entities/settings';
import type { SettingKey, Settings } from '@/entities/settings';
import type { ChatPauseFieldValue } from './chat-pause';
import type { SettingsNotice, SettingsTab } from './form';

interface SettingsPanelState {
  settings?: Settings;
  chatPause: ChatPauseFieldValue;
  unconfirmed: Partial<Settings>;
  tab: SettingsTab;
  notice?: SettingsNotice;
  previewSites: PreviewSites;
  applySavedSettings: (patch: Partial<Settings>) => void;
  loadSettings: (initial: Promise<Settings>) => Promise<Settings | undefined>;
}

export function createSettingsPanelStore(signal?: AbortSignal) {
  return createStore<SettingsPanelState>()((set) => ({
    tab: 'emotes',
    chatPause: 'open-in-chat',
    unconfirmed: {},
    previewSites: { image: new Set(), link: new Set(), headers: new Set(), background: new Set() },
    applySavedSettings(patch) {
      set((state) => {
        const { settings, unconfirmed } = state;
        const keys = Object.keys(patch) as SettingKey[];
        const settingsChanged = !settings || keys.some((key) => settings[key] !== patch[key]);
        let remaining: Partial<Settings> | undefined;
        for (const key of keys) {
          if (Object.hasOwn(unconfirmed, key)) {
            remaining ??= { ...unconfirmed };
            delete remaining[key];
          }
        }
        if (!settingsChanged && !remaining) {
          return state;
        }
        return {
          settings: settingsChanged ? { ...(settings ?? defaults), ...patch } : settings,
          unconfirmed: remaining ?? unconfirmed,
        };
      });
    },
    async loadSettings(initial) {
      try {
        const settings = await initial;
        if (signal?.aborted) {
          return;
        }
        set({ settings });
        return settings;
      } catch {
        if (!signal?.aborted) {
          set({ notice: 'unavailable' });
        }
      }
    },
  }));
}

export type SettingsPanelStore = ReturnType<typeof createSettingsPanelStore>;
