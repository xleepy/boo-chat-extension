import { createStore } from 'zustand/vanilla';
import type { PreviewSitePurpose } from '@/entities/preview-site';
import type { Settings } from '@/entities/settings';
import type { SettingsNotice, SettingsTab } from './form';

interface SettingsPanelState {
  settings?: Settings;
  tab: SettingsTab;
  notice?: SettingsNotice;
  previewSites: Record<PreviewSitePurpose, readonly string[]>;
  loadSettings: (initial: Promise<Settings>) => Promise<Settings | undefined>;
}

export function createSettingsPanelStore(signal?: AbortSignal) {
  return createStore<SettingsPanelState>()((set) => ({
    tab: 'emotes',
    previewSites: { image: [], link: [], headers: [], background: [] },
    async loadSettings(initial) {
      try {
        const settings = await initial;
        if (signal?.aborted) return;
        set({ settings });
        return settings;
      } catch {
        if (!signal?.aborted) set({ notice: 'unavailable' });
      }
    },
  }));
}

export type SettingsPanelStore = ReturnType<typeof createSettingsPanelStore>;
