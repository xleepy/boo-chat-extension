import { defaults, isRecord, normalizeSettings } from './settings';
import { loadEmotes } from './emote-sets';

const importMarker = 'rteSettingsImported';
let pendingWrite: Promise<unknown> = Promise.resolve();

function writeSettings(type: 'save-settings' | 'import-settings', input: unknown): Promise<void> {
  const changes = normalizeSettings(input);
  const keys = Object.keys(changes);
  const operation = pendingWrite.then(async () => {
    if (type !== 'import-settings') {
      if (!keys.length) throw new Error('Invalid option');
      await chrome.storage.local.set(changes);
      return;
    }

    if (!keys.length) return;
    const stored = await chrome.storage.local.get([importMarker, ...keys]);
    if (stored[importMarker]) return;
    const unset = Object.fromEntries(keys.filter(key => !(key in stored) && key in defaults)
      .map(key => [key, changes[key as keyof typeof changes]]));
    await chrome.storage.local.set({ ...unset, [importMarker]: true });
  });
  pendingWrite = operation.catch(() => {});
  return operation;
}

chrome.runtime.onMessage.addListener((raw: unknown, sender, respond) => {
  if (sender.id !== chrome.runtime.id || !isRecord(raw)) return false;

  const isTwitch = sender.origin === 'https://www.twitch.tv';
  const isOptions = sender.url === chrome.runtime.getURL('options.html');
  const { type, channelId, provider } = raw;
  let result: Promise<unknown>;

  if (type === 'load-emotes' && isTwitch) {
    if (provider !== 'sevenTV' && provider !== 'betterTTV') return false;
    if (channelId !== undefined && (typeof channelId !== 'string' || !/^\d{1,20}$/.test(channelId))) return false;
    result = loadEmotes(provider, channelId);
  } else if (type === 'open-options' && isTwitch) {
    result = chrome.runtime.openOptionsPage();
  } else if ((type === 'save-settings' && isOptions) || (type === 'import-settings' && isTwitch)) {
    result = writeSettings(type, raw.settings);
  } else {
    return false;
  }

  result.then(value => respond({ ok: true, value }), () => respond({ ok: false }));
  return true;
});
