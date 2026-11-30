import { isRecord } from '@/shared/lib/validation';
import { normalizeSettings } from './settings';
import type { SettingKey, Settings } from './settings';

const importMarker = 'rteSettingsImported';
const pendingKey = 'pendingLegacySettings';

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

export async function readLegacyImport(): Promise<Partial<Settings> | undefined> {
  const pending = await chrome.storage.session.get(pendingKey);
  const settings = await unimportedSettings(pending[pendingKey]);
  if (Object.keys(settings).length) {
    return settings;
  }
}

export async function approveLegacyImport(settings: Partial<Settings>): Promise<void> {
  const reply: unknown = await chrome.runtime.sendMessage({ type: 'import-settings', settings });
  if (!isRecord(reply) || reply.ok !== true) {
    throw new Error('Legacy import unavailable');
  }
}

// The worker accepts this write from the options page and serializes it with other settings writes.
export async function applyLegacyImport(input: unknown): Promise<void> {
  const settings = await unimportedSettings(input);
  if (Object.keys(settings).length) {
    await chrome.storage.local.set({ ...settings, [importMarker]: true });
    await chrome.storage.session.remove(pendingKey).catch(() => {});
  }
}
