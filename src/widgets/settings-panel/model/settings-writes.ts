import { changePreviewSite } from '@/entities/preview-site';
import type { PreviewSiteChange } from '@/entities/preview-site';
import { normalizeSettings, saveSettings } from '@/entities/settings';
import type { SettingKey, Settings } from '@/entities/settings';
import type { WriteResult } from '@/shared/lib/worker-write';
import { replacesSave } from './form';
import type { SettingsNotice } from './form';
import { displayedSettings } from './settings-panel-store';
import type { SettingsPanelStore } from './settings-panel-store';

type FieldValue = Settings[SettingKey];
type SaveStatus = WriteResult | 'saveFailed';

interface SettingField {
  readonly input: FieldValue;
  show(value: FieldValue): void;
  stillShows(value: FieldValue): boolean;
}

interface PendingWrite {
  readonly key: SettingKey;
  readonly operation: number;
  readonly patch: Partial<Settings>;
  readonly value: FieldValue;
  readonly previous: FieldValue;
  confirmed: boolean;
}

async function getSaveStatus(write: Promise<WriteResult>): Promise<SaveStatus> {
  try {
    return await write;
  } catch {
    return 'saveFailed';
  }
}

export function createSettingsWrites(store: SettingsPanelStore, signal?: AbortSignal) {
  let noticeTimeout = 0;
  let writeId = 0;
  const pendingWrites = new Map<SettingKey, PendingWrite>();
  const pendingSiteWrites = new Set<PreviewSiteChange>();

  function showStatus(operation: number, next?: SettingsNotice): void {
    if (signal?.aborted || operation !== writeId) {
      return;
    }
    window.clearTimeout(noticeTimeout);
    store.setState({ notice: next });
    if (next === 'saved') {
      noticeTimeout = window.setTimeout(() => {
        store.setState({ notice: undefined });
      }, 1600);
    }
  }

  function reportInvalid(): void {
    const operation = ++writeId;
    showStatus(operation, 'invalid');
  }

  function applyStorageChange(patch: Partial<Settings>): void {
    // Storage can confirm a save before the worker replies. Update the same entry
    // checked by identity on completion so a newer edit still supersedes this one.
    for (const [key, write] of pendingWrites) {
      if (Object.hasOwn(patch, key)) {
        write.confirmed = patch[key] === write.value;
      }
    }
    store.getState().applySavedSettings(patch);
  }

  async function saveField(key: SettingKey, field: SettingField): Promise<void> {
    const { fields } = displayedSettings(store.getState());
    if (!fields) {
      return;
    }
    const operation = ++writeId;
    const patch = normalizeSettings({ [key]: field.input });
    const value = patch[key];
    if (value === undefined) {
      pendingWrites.delete(key);
      field.show(fields[key]);
      showStatus(operation, 'invalid');
      return;
    }
    if (value !== field.input) {
      field.show(value);
    }

    const write = { key, operation, patch, value, previous: fields[key], confirmed: false };
    pendingWrites.set(key, write);
    const result = await getSaveStatus(saveSettings(patch));
    finishField(write, field, result);
  }

  function finishField(write: PendingWrite, field: SettingField, result: SaveStatus): void {
    const { key, operation, patch, value } = write;
    if (signal?.aborted || pendingWrites.get(key) !== write) {
      return;
    }
    pendingWrites.delete(key);
    const current = store.getState();
    if (result === 'saveFailed') {
      if (field.stillShows(value)) {
        field.show(displayedSettings(current).fields?.[key] ?? write.previous);
      }
      current.reportSave(operation, key, 'saveFailed');
      showStatus(operation);
      return;
    }
    current.reportSave(operation, key);
    if (write.confirmed) {
      showStatus(operation, 'saved');
      return;
    }
    if (result === 'unconfirmed' && field.stillShows(value)) {
      store.setState({ unconfirmed: { ...current.unconfirmed, ...patch } });
      showStatus(operation);
      return;
    }
    // Saving the previous value again can succeed without a storage event.
    if (result === 'saved' && Object.hasOwn(current.unconfirmed, key)) {
      current.applySavedSettings(patch);
    }
    showStatus(operation, result);
  }

  async function saveSite(change: PreviewSiteChange): Promise<boolean> {
    const operation = ++writeId;
    for (const previous of pendingSiteWrites) {
      if (replacesSave(change, previous)) {
        pendingSiteWrites.delete(previous);
      }
    }
    pendingSiteWrites.add(change);
    const result = await getSaveStatus(changePreviewSite(change));
    if (!pendingSiteWrites.delete(change) || signal?.aborted) {
      return false;
    }
    const { reportSave } = store.getState();
    if (result !== 'saved') {
      reportSave(operation, change, change.action === 'forget' ? 'forgetFailed' : result);
      showStatus(operation);
      return false;
    }
    reportSave(operation, change);
    showStatus(operation, 'saved');
    return true;
  }

  signal?.addEventListener('abort', () => window.clearTimeout(noticeTimeout), { once: true });
  return { applyStorageChange, saveField, saveSite, reportInvalid };
}
