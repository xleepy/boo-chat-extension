import { applyLegacyImport, normalizeSettings, stageLegacyImport } from '@/entities/settings';
import { previewSite, storePreviewSite } from '@/entities/preview-site';
import { loadEmotes } from '@/entities/emote';
import { parseRecentSelection, saveRecentEmote } from '@/entities/emote';
import { isRecord } from '@/shared/lib/validation';

let pendingWrite: Promise<unknown> = Promise.resolve();

function queueWrite<Result>(write: () => Promise<Result>): Promise<Result> {
  const operation = pendingWrite.then(write);
  pendingWrite = operation.catch(() => {});
  return operation;
}

function writeSettings(input: unknown): Promise<void> {
  const changes = normalizeSettings(input);
  return queueWrite(async () => {
    if (!Object.keys(changes).length) {
      throw new Error('Invalid option');
    }
    await chrome.storage.local.set(changes);
  });
}

chrome.runtime.onMessage.addListener((raw: unknown, sender, respond) => {
  if (sender.id !== chrome.runtime.id || !isRecord(raw)) return false;

  const isTwitch = sender.origin === 'https://www.twitch.tv';
  const isOptions = sender.url === chrome.runtime.getURL('options.html');
  const { type, channelId, provider } = raw;
  let result: Promise<unknown>;

  if (type === 'load-emotes' && isTwitch) {
    if (provider !== 'sevenTV' && provider !== 'betterTTV') return false;
    if (channelId !== undefined && (typeof channelId !== 'string' || !/^\d{1,20}$/.test(channelId)))
      return false;
    const { refreshAfter } = raw;
    if (
      refreshAfter !== undefined &&
      (!channelId ||
        typeof refreshAfter !== 'number' ||
        !Number.isSafeInteger(refreshAfter) ||
        refreshAfter < 0 ||
        refreshAfter > Date.now())
    ) {
      return false;
    }
    result = loadEmotes(provider, { channelId, refreshAfter });
  } else if (type === 'record-recent-emote' && isTwitch) {
    const emote = parseRecentSelection(raw.emote);
    if (!emote) return false;
    result = queueWrite(() => saveRecentEmote(emote));
  } else if (type === 'save-settings' && (isOptions || isTwitch)) {
    result = writeSettings(raw.settings);
  } else if (type === 'stage-legacy-settings' && isTwitch && sender.frameId === 0) {
    result = queueWrite(() => stageLegacyImport(raw.settings));
  } else if (type === 'import-settings' && isOptions) {
    result = queueWrite(() => applyLegacyImport(raw.settings));
  } else if (type === 'open-options' && isTwitch) {
    result = chrome.runtime.openOptionsPage();
  } else if (type === 'change-preview-site' && (isOptions || isTwitch)) {
    const { action, purpose = 'image' } = raw;
    const site = previewSite(raw.site);
    const isValidAction = action === 'allow' || action === 'forget';
    const isValidPurpose = purpose === 'image' || purpose === 'link' || purpose === 'headers';
    if (!site || !isValidAction || !isValidPurpose) {
      return false;
    }
    result = queueWrite(() => storePreviewSite({ action, purpose, site }));
  } else {
    return false;
  }

  result.then(
    (value) => respond({ ok: true, value }),
    () => respond({ ok: false }),
  );
  return true;
});
