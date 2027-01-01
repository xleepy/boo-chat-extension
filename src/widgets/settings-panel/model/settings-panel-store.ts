import { createStore } from 'zustand/vanilla';
import type { PreviewSites } from '@/entities/preview-site';
import { defaults } from '@/entities/settings';
import type { SettingKey, Settings } from '@/entities/settings';
import type { ChatPauseFieldValue } from './chat-pause';
import { replacesSave } from './form';
import type { SaveProblem, SaveTarget, SettingsNotice, SettingsTab } from './form';

interface PendingField {
  readonly operation: number;
  readonly patch: Partial<Settings>;
  readonly observed?: 'confirmed' | 'replaced';
}

interface SettingsPanelState {
  // Undefined while loading, null after an unsuccessful read.
  settings?: Settings | null;
  chatPause: ChatPauseFieldValue;
  pending: ReadonlyMap<SettingKey, PendingField>;
  unconfirmed: Partial<Settings>;
  tab: SettingsTab;
  notice?: SettingsNotice;
  problems: readonly SaveProblem[];
  reportSave: (operation: number, target: SaveTarget, notice?: SaveProblem['notice']) => void;
  previewSites: PreviewSites;
  applySavedSettings: (patch: Partial<Settings>, storedKeys?: ReadonlySet<SettingKey>) => void;
  loadSettings: (initial: Promise<Settings>) => Promise<Settings | undefined>;
}

function observeField(write: PendingField, confirmed: boolean): PendingField {
  // Only after observing this edit can we tell that a change supersedes it.
  if (!confirmed && !write.observed) {
    return write;
  }
  const observed = confirmed ? 'confirmed' : 'replaced';
  return observed === write.observed ? write : { ...write, observed };
}

// An earlier save can publish a storage event after the next edit has been submitted.
export function displayedSettings({ settings, pending, unconfirmed }: SettingsPanelState) {
  const unconfirmedKeys = Object.keys(unconfirmed) as SettingKey[];
  let fields = settings ?? undefined;
  if (settings && (pending.size || unconfirmedKeys.length)) {
    fields = { ...settings, ...unconfirmed };
    for (const write of pending.values()) {
      if (!write.observed) {
        Object.assign(fields, write.patch);
      }
    }
  }
  return { fields, unconfirmedKeys };
}

export function createSettingsPanelStore(signal?: AbortSignal) {
  return createStore<SettingsPanelState>()((set) => ({
    tab: 'emotes',
    chatPause: 'open-in-chat',
    pending: new Map(),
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
    applySavedSettings(patch, storedKeys) {
      set((state) => {
        const { settings, pending, unconfirmed } = state;
        const keys = Object.keys(patch) as SettingKey[];
        const settingsChanged = !settings || keys.some((key) => settings[key] !== patch[key]);
        let remaining: Partial<Settings> | undefined;
        let updated: Map<SettingKey, PendingField> | undefined;
        for (const key of keys) {
          const stored = !storedKeys || storedKeys.has(key);
          const write = pending.get(key);
          if (write) {
            const next = observeField(write, stored && patch[key] === write.patch[key]);
            if (next !== write) {
              updated ??= new Map(pending);
              updated.set(key, next);
            }
          }
          if (Object.hasOwn(unconfirmed, key) && (stored || patch[key] !== unconfirmed[key])) {
            remaining ??= { ...unconfirmed };
            delete remaining[key];
          }
        }
        if (!settingsChanged && !remaining && !updated) {
          return state;
        }
        return {
          settings: settingsChanged ? { ...(settings ?? defaults), ...patch } : settings,
          pending: updated ?? pending,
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
          set({ settings: null });
        }
      }
    },
  }));
}

export type SettingsPanelStore = ReturnType<typeof createSettingsPanelStore>;
