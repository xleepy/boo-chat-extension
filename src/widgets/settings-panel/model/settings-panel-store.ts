import { createStore } from 'zustand/vanilla';
import { defaults } from '@/entities/settings';
import type { Settings } from '@/entities/settings';
import { getLocale } from '@/shared/i18n';
import type { SettingsNotice, SettingsTab } from './form';

interface SettingsPanelState {
  settings?: Settings;
  locale: ReturnType<typeof getLocale>;
  tab: SettingsTab;
  notice?: SettingsNotice;
  previewSites: readonly string[];
  setSettings: (settings?: Settings) => void;
  loadSettings: (initial: Promise<Settings>) => Promise<Settings | undefined>;
}

export function createSettingsPanelStore(signal?: AbortSignal) {
  return createStore<SettingsPanelState>()((set, get) => ({
    locale: getLocale(defaults.language),
    tab: 'emotes',
    previewSites: [],
    setSettings(settings = get().settings) {
      const current = get();
      const locale = getLocale(settings?.language ?? defaults.language);
      if (locale.language !== current.locale.language) {
        set({ settings, locale });
      } else if (settings !== current.settings) {
        set({ settings });
      }
    },
    async loadSettings(initial) {
      try {
        const settings = await initial;
        if (signal?.aborted) return;
        get().setSettings(settings);
        return settings;
      } catch {
        if (!signal?.aborted) set({ notice: 'unavailable' });
      }
    },
  }));
}

export type SettingsPanelStore = ReturnType<typeof createSettingsPanelStore>;
