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

interface ExpectedEvents {
  readonly writes: Map<number, Settings[SettingKey]>;
  confirmed?: number;
}

interface FieldChange {
  readonly value: Settings[SettingKey] | undefined;
  readonly stored: boolean;
  readonly matchesLatest: boolean;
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
  submitField: (
    key: SettingKey,
    write: PendingField,
  ) => Promise<'saved' | 'saveFailed' | undefined>;
  applySavedSettings: (patch: Partial<Settings>, storedKeys?: ReadonlySet<SettingKey>) => void;
  loadSettings: (initial: Promise<Settings>) => Promise<Settings | undefined>;
}

function observeField(write: PendingField, { matchesLatest, stored }: FieldChange): PendingField {
  // A deleted key may display the submitted default without confirming it.
  if (matchesLatest && !stored && !write.observed) {
    return write;
  }
  const observed = matchesLatest && stored ? 'confirmed' : 'replaced';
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
  // The worker serializes writes, but their replies and storage events travel separately.
  // Chrome provides no operation ID. Match repeated values to the first outstanding write.
  const expectedEvents = new Map<SettingKey, ExpectedEvents>();
  function consumeEvent(key: SettingKey, change: FieldChange) {
    const expected = expectedEvents.get(key);
    if (!expected || (!change.stored && change.matchesLatest)) {
      return 'current';
    }
    if (change.stored) {
      for (const [operation, value] of expected.writes) {
        // A later notification also retires writes that produced no event.
        expected.writes.delete(operation);
        if (value !== change.value) {
          continue;
        }
        if (expected.confirmed !== undefined && operation < expected.confirmed) {
          return 'stale';
        }
        if (expected.writes.size) {
          return 'earlier';
        }
        break;
      }
    }
    expectedEvents.delete(key);
    return 'current';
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
    async submitField(key, { operation, patch }) {
      const expected = expectedEvents.getOrInsertComputed(key, () => ({ writes: new Map() }));
      expected.writes.set(operation, patch[key]!);
      set({ pending: new Map(get().pending).set(key, { operation, patch }) });
      let result: WriteResult | 'saveFailed';
      try {
        result = await saveSettings(patch);
      } catch {
        expected.writes.delete(operation);
        result = 'saveFailed';
      }
      const state = get();
      const write = state.pending.get(key);
      if (signal?.aborted || write?.operation !== operation) {
        return;
      }
      const pending = new Map(state.pending);
      pending.delete(key);
      if (result === 'saveFailed') {
        set({ pending });
        state.reportSave(operation, key, result);
        return result;
      }
      state.reportSave(operation, key);
      if (write.observed) {
        set({ pending });
        return write.observed === 'confirmed' ? 'saved' : undefined;
      }
      if (result === 'unconfirmed') {
        set({ pending, unconfirmed: { ...state.unconfirmed, ...patch } });
        return;
      }

      // Saving the stored value again can resolve an uncertain edit without an event.
      // Overlapping writes can still emit changes after this acknowledgement.
      const changed = state.settings?.[key] !== patch[key];
      const retry = Object.hasOwn(state.unconfirmed, key);
      if (!changed && (retry || expected.writes.size === 1)) {
        expectedEvents.delete(key);
      } else {
        expected.confirmed = operation;
      }
      let unconfirmed = state.unconfirmed;
      if (retry) {
        unconfirmed = { ...unconfirmed };
        delete unconfirmed[key];
      }
      const settings = changed ? { ...(state.settings ?? defaults), ...patch } : state.settings;
      set({ pending, settings, unconfirmed });
      return 'saved';
    },
    applySavedSettings(patch, storedKeys) {
      set((state) => {
        const { settings, pending, unconfirmed } = state;
        const keys = Object.keys(patch) as SettingKey[];
        let saved: Settings | undefined;
        let remaining: Partial<Settings> | undefined;
        let updated: Map<SettingKey, PendingField> | undefined;
        for (const key of keys) {
          const write = pending.get(key);
          const latest = write?.patch[key] ?? unconfirmed[key];
          const change = {
            value: patch[key],
            stored: !storedKeys || storedKeys.has(key),
            matchesLatest: patch[key] === latest,
          };
          const event = consumeEvent(key, change);
          if (event === 'stale') {
            continue;
          }
          if (!settings || settings[key] !== patch[key]) {
            saved ??= { ...(settings ?? defaults) };
            Object.assign(saved, { [key]: patch[key] });
          }
          if (event === 'earlier') {
            continue;
          }
          if (write) {
            const next = observeField(write, change);
            if (next !== write) {
              updated ??= new Map(pending);
              updated.set(key, next);
            }
          }
          if (
            Object.hasOwn(unconfirmed, key) &&
            (change.stored || patch[key] !== unconfirmed[key])
          ) {
            remaining ??= { ...unconfirmed };
            delete remaining[key];
          }
        }
        if (!saved && !remaining && !updated) {
          return state;
        }
        return {
          settings: saved ?? settings,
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
