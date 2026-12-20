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
      set(({ settings, unconfirmed }) => {
        const remaining = { ...unconfirmed };
        for (const key of Object.keys(patch) as SettingKey[]) {
          delete remaining[key];
        }
        return { settings: { ...(settings ?? defaults), ...patch }, unconfirmed: remaining };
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
