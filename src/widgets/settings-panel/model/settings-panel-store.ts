import { createStore } from 'zustand/vanilla';
import type { PreviewSites } from '@/entities/preview-site';
import { defaults, saveSettings } from '@/entities/settings';
import type { SettingKey, Settings } from '@/entities/settings';
import type { WriteResult } from '@/shared/lib/worker-write';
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
  submitField: (key: SettingKey, write: PendingField) => Promise<WriteResult>;
  applySavedSettings: (patch: Partial<Settings>, storedKeys?: ReadonlySet<SettingKey>) => void;
  loadSettings: (initial: Promise<Settings>) => Promise<Settings | undefined>;
}

function observeField(write: PendingField, matches: boolean, stored: boolean): PendingField {
  // A deleted key may display the submitted default without confirming it.
  if (matches && !stored && !write.observed) {
    return write;
  }
  const observed = matches && stored ? 'confirmed' : 'replaced';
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
  // An older request may still publish its event after the newest reply was lost.
  // Keep each expected value only until its event or the end of that request.
  const superseded = new Map<number, Partial<Settings>>();
  function consumeEarlierEvent(key: SettingKey, value: Settings[SettingKey] | undefined): boolean {
    for (const [operation, patch] of superseded) {
      if (patch[key] === value) {
        superseded.delete(operation);
        return true;
      }
    }
    return false;
  }
  return createStore<SettingsPanelState>()((set, get) => ({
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
    async submitField(key, write) {
      const { pending } = get();
      const previous = pending.get(key);
      if (previous && !previous.observed) {
        superseded.set(previous.operation, previous.patch);
      }
      set({ pending: new Map(pending).set(key, write) });
      try {
        return await saveSettings(write.patch);
      } finally {
        superseded.delete(write.operation);
      }
    },
    applySavedSettings(patch, storedKeys) {
      set((state) => {
        const { settings, pending, unconfirmed } = state;
        const keys = Object.keys(patch) as SettingKey[];
        const settingsChanged = !settings || keys.some((key) => settings[key] !== patch[key]);
        let remaining: Partial<Settings> | undefined;
        let updated: Map<SettingKey, PendingField> | undefined;
        for (const key of keys) {
          const stored = !storedKeys || storedKeys.has(key);
          if (storedKeys && stored && consumeEarlierEvent(key, patch[key])) {
            continue;
          }
          const write = pending.get(key);
          if (write) {
            const next = observeField(write, patch[key] === write.patch[key], stored);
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
