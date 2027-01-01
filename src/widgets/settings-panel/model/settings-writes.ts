import { changePreviewSite, linkPreviewMode, reconcilePreviewSite } from '@/entities/preview-site';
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

  async function saveField(key: SettingKey, field: SettingField): Promise<void> {
    const { fields } = displayedSettings(store.getState());
    if (!fields) {
      return;
    }
    const operation = ++writeId;
    const patch = normalizeSettings({ [key]: field.input });
    const value = patch[key];
    if (value === undefined) {
      field.show(fields[key]);
      showStatus(operation, 'invalid');
      return;
    }
    if (value !== field.input) {
      field.show(value);
    }

    store.setState(({ pending }) => ({
      pending: new Map(pending).set(key, { operation, patch }),
    }));
    const result = await getSaveStatus(saveSettings(patch));
    finishField(key, operation, field, result);
  }

  function finishField(
    key: SettingKey,
    operation: number,
    field: SettingField,
    result: SaveStatus,
  ): void {
    const current = store.getState();
    const write = current.pending.get(key);
    if (signal?.aborted || write?.operation !== operation) {
      return;
    }
    const pending = new Map(current.pending);
    pending.delete(key);
    if (result === 'saveFailed') {
      store.setState({ pending });
      const previous = current.unconfirmed[key] ?? current.settings?.[key];
      if (previous !== undefined && field.stillShows(write.patch[key]!)) {
        field.show(previous);
      }
      current.reportSave(operation, key, 'saveFailed');
      showStatus(operation);
      return;
    }
    current.reportSave(operation, key);
    if (result === 'unconfirmed' && !write.observed) {
      store.setState({ pending, unconfirmed: { ...current.unconfirmed, ...write.patch } });
      showStatus(operation);
      return;
    }
    if (!write.observed) {
      // Saving the previous value again can succeed without a storage event.
      current.applySavedSettings(write.patch);
    }
    store.setState({ pending });
    showStatus(operation, write.observed === 'replaced' ? undefined : 'saved');
  }

  async function saveSiteAndCheckMode(
    change: PreviewSiteChange,
  ): Promise<SaveStatus | 'linkModeChanged'> {
    const result = await getSaveStatus(changePreviewSite(change));
    if (change.action !== 'set-link-mode' || signal?.aborted || !pendingSiteWrites.has(change)) {
      return result;
    }
    const matches = () =>
      linkPreviewMode(store.getState().previewSites, change.site) === change.mode;
    const refresh = reconcilePreviewSite(result === 'saved', matches);
    if (!refresh) {
      return result;
    }
    const refreshed = await refresh;
    if (matches()) {
      return 'saved';
    }
    return refreshed ? 'linkModeChanged' : 'unconfirmed';
  }

  async function saveSite(change: PreviewSiteChange): Promise<boolean> {
    const operation = ++writeId;
    for (const previous of pendingSiteWrites) {
      if (replacesSave(change, previous)) {
        pendingSiteWrites.delete(previous);
      }
    }
    pendingSiteWrites.add(change);
    showStatus(operation);
    const result = await saveSiteAndCheckMode(change);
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
  return { saveField, saveSite, reportInvalid };
}
