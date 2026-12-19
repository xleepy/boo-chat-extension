import { createStore } from 'zustand/vanilla';
import type { PreviewSites } from '@/entities/preview-site';
import type { Settings } from '@/entities/settings';
import type { SettingsNotice, SettingsTab } from './form';

interface SettingsPanelState {
  settings?: Settings;
  tab: SettingsTab;
  notice?: SettingsNotice;
  previewSites: PreviewSites;
  loadSettings: (initial: Promise<Settings>) => Promise<Settings | undefined>;
}

export function createSettingsPanelStore(signal?: AbortSignal) {
  return createStore<SettingsPanelState>()((set) => ({
    tab: 'emotes',
    previewSites: { image: new Set(), link: new Set(), headers: new Set(), background: new Set() },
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
