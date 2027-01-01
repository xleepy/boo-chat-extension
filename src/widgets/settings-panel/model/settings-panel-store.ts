import { createStore } from 'zustand/vanilla';
import type { PreviewSites } from '@/entities/preview-site';
import { defaults } from '@/entities/settings';
import type { SettingKey, Settings } from '@/entities/settings';
import type { ChatPauseFieldValue } from './chat-pause';
import { replacesSave } from './form';
import type { SaveProblem, SaveTarget, SettingsNotice, SettingsTab } from './form';

interface SettingsPanelState {
  settings?: Settings;
  chatPause: ChatPauseFieldValue;
  unconfirmed: Partial<Settings>;
  tab: SettingsTab;
  notice?: SettingsNotice;
  problems: readonly SaveProblem[];
  reportSave: (operation: number, target: SaveTarget, notice?: SaveProblem['notice']) => void;
  previewSites: PreviewSites;
  applySavedSettings: (patch: Partial<Settings>) => void;
  loadSettings: (initial: Promise<Settings>) => Promise<Settings | undefined>;
}

// Keep edits with a missing acknowledgement visible until storage confirms or replaces them.
export function displayedSettings({ settings, unconfirmed }: SettingsPanelState) {
  const unconfirmedKeys = Object.keys(unconfirmed) as SettingKey[];
  let fields = settings;
  if (settings && unconfirmedKeys.length) {
    fields = { ...settings, ...unconfirmed };
  }
  return { fields, unconfirmedKeys };
}

export function createSettingsPanelStore(signal?: AbortSignal) {
  return createStore<SettingsPanelState>()((set) => ({
    tab: 'emotes',
    chatPause: 'open-in-chat',
    unconfirmed: {},
    problems: [],
    reportSave(operation, target, notice) {
      set((state) => {
        // A whole-site removal may finish after a later edit to one of its controls.
        const problems = state.problems.filter(
          (issue) => issue.operation > operation || !replacesSave(target, issue.target),
        );
        if (notice) {
          problems.push({ operation, target, notice });
        } else if (problems.length === state.problems.length) {
          return state;
        }
        return { problems };
      });
    },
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
