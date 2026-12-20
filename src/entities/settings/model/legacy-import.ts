import { isRecord } from '@/shared/lib/validation';
import { defaults, normalizeSettings } from './settings';
import type { SettingKey, Settings } from './settings';

const importMarker = 'rteSettingsImported';
const pendingKey = 'pendingLegacySettings';

export type LegacyImportResult = 'imported' | 'empty' | 'unconfirmed';

async function unimportedSettings(input: unknown): Promise<Partial<Settings>> {
  const settings = normalizeSettings(input);
  const keys = Object.keys(settings) as SettingKey[];
  if (!keys.length) {
    return {};
  }
  const stored = await chrome.storage.local.get([importMarker, ...keys]);
  if (stored[importMarker]) {
    return {};
  }
  return Object.fromEntries(
    keys.filter((key) => !Object.hasOwn(stored, key)).map((key) => [key, settings[key]]),
  );
}

export async function stageLegacyImport(input: unknown): Promise<void> {
  const settings = await unimportedSettings(input);
  if (Object.keys(settings).length) {
    await chrome.storage.session.set({ [pendingKey]: settings });
  }
}

async function readLegacyImport(): Promise<Partial<Settings> | undefined> {
  const pending = await chrome.storage.session.get(pendingKey);
  const settings = await unimportedSettings(pending[pendingKey]);
  if (Object.keys(settings).length) {
    return settings;
  }
}

export function watchLegacyImport(
  onChange: (proposal: Partial<Settings> | undefined) => void,
): () => void {
  let latestRead = 0;

  async function refresh(): Promise<void> {
    const read = ++latestRead;
    let proposal: Partial<Settings> | undefined;
    try {
      proposal = await readLegacyImport();
    } catch {
      return;
    }
    if (read === latestRead) {
      onChange(proposal);
    }
  }

  function onStorageChanged(
    changes: Record<string, chrome.storage.StorageChange>,
    area: string,
  ): void {
    const proposalChanged = area === 'session' && Object.hasOwn(changes, pendingKey);
    const settingsChanged =
      area === 'local' &&
      (Object.hasOwn(changes, importMarker) ||
        Object.keys(changes).some((key) => Object.hasOwn(defaults, key)));
    if (proposalChanged || settingsChanged) {
      void refresh();
    }
  }

  chrome.storage.onChanged.addListener(onStorageChanged);
  void refresh();
  return () => {
    latestRead++;
    chrome.storage.onChanged.removeListener(onStorageChanged);
  };
}

export async function approveLegacyImport(
  settings: Partial<Settings>,
): Promise<LegacyImportResult> {
  const request = chrome.runtime.sendMessage({ type: 'import-settings', settings });
  let reply: unknown;
  try {
    reply = await request;
  } catch {
    // The worker can commit the settings and marker before its reply is lost.
  }
  if (isRecord(reply)) {
    const { ok, value } = reply;
    if (ok === false) {
      throw new Error('Legacy import failed');
    }
    const knownResult = value === 'imported' || value === 'empty';
    if (ok === true && knownResult) {
      return value;
    }
  }

  const keys = Object.keys(settings) as SettingKey[];
  const read = chrome.storage.local.get([importMarker, ...keys]);
  let stored: Record<string, unknown>;
  try {
    stored = await read;
  } catch {
    return 'unconfirmed';
  }
  if (stored?.[importMarker] !== true) {
    return 'unconfirmed';
  }
  if (keys.length && keys.every((key) => stored[key] === settings[key])) {
    return 'imported';
  }
  return 'unconfirmed';
}

// The worker accepts this write from the options page and serializes it with other settings writes.
export async function applyLegacyImport(input: unknown): Promise<LegacyImportResult> {
  const settings = await unimportedSettings(input);
  if (!Object.keys(settings).length) {
    return 'empty';
  }
  await chrome.storage.local.set({ ...settings, [importMarker]: true });
  const removal = chrome.storage.session.remove(pendingKey);
  try {
    await removal;
  } catch {
    // The saved marker already prevents a second import.
  }
  return 'imported';
}
