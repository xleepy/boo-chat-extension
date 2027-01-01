import { applyLegacyImport, normalizeSettings, stageLegacyImport } from '@/entities/settings';
import { installBackgroundPreviewLoader } from '@/entities/preview-image';
import {
  isEmoteProvider,
  loadEmotes,
  parseRecentSelection,
  saveRecentEmote,
} from '@/entities/emote';
import { isRecord, isTwitchChannelId } from '@/shared/lib/validation';
import { StorageWriteError, writeLocalChanges } from '@/shared/lib/worker-write';
import {
  hasPreviewGrant,
  isPreviewAccessSaved,
  pruneBackgroundPreviewAccess,
  requestPreviewAccess,
  updatePreviewSite,
} from '../model/preview-access';
import { queueWrite } from '../model/write-queue';

type WorkerMessage = Record<string, unknown>;

function isRefreshTimestamp(value: unknown): value is number {
  return (
    typeof value === 'number' && Number.isSafeInteger(value) && value >= 0 && value <= Date.now()
  );
}

function handleLoadEmotes(message: WorkerMessage) {
  const { provider, channelId, refreshAfter } = message;
  if (!isEmoteProvider(provider)) {
    return;
  }
  if (channelId !== undefined && !isTwitchChannelId(channelId)) {
    return;
  }
  if (refreshAfter !== undefined) {
    if (!channelId || !isRefreshTimestamp(refreshAfter)) {
      return;
    }
  }
  return loadEmotes(provider, { channelId, refreshAfter });
}

function handleRecentEmote(value: unknown): Promise<void> | undefined {
  const emote = parseRecentSelection(value);
  if (!emote) {
    return;
  }
  return queueWrite(() => saveRecentEmote(emote));
}

function writeSettings(input: unknown): Promise<void> {
  const changes = normalizeSettings(input);
  return queueWrite(async () => {
    if (!Object.keys(changes).length) {
      throw new Error('Invalid option');
    }
    await writeLocalChanges(changes);
  });
}

function dispatchMessage(
  message: WorkerMessage,
  sender: chrome.runtime.MessageSender,
): Promise<unknown> | undefined {
  const isTwitch = sender.origin === 'https://www.twitch.tv';
  const isOptions = sender.url === chrome.runtime.getURL('options.html');
  const isMainTwitchFrame = isTwitch && sender.frameId === 0;
  if (!isTwitch && !isOptions) {
    return;
  }

  switch (message.type) {
    case 'load-emotes':
      return isTwitch ? handleLoadEmotes(message) : undefined;
    case 'record-recent-emote':
      return isTwitch ? handleRecentEmote(message.emote) : undefined;
    case 'save-settings':
      return writeSettings(message.settings);
    case 'stage-legacy-settings':
      return isMainTwitchFrame ? queueWrite(() => stageLegacyImport(message.settings)) : undefined;
    case 'import-settings':
      return isOptions ? queueWrite(() => applyLegacyImport(message.settings)) : undefined;
    case 'open-options':
      return isTwitch ? chrome.runtime.openOptionsPage() : undefined;
    case 'request-preview-access':
      return isTwitch ? requestPreviewAccess(message.url) : undefined;
    case 'change-preview-site':
      return updatePreviewSite(message);
    case 'has-preview-grant':
      return hasPreviewGrant(message.site);
  }
}

chrome.permissions.onRemoved.addListener(({ origins }) => {
  if (!origins?.length) {
    return;
  }
  void pruneBackgroundPreviewAccess();
});
void pruneBackgroundPreviewAccess();
installBackgroundPreviewLoader(isPreviewAccessSaved);

async function sendResponse(
  result: Promise<unknown>,
  respond: (reply: unknown) => void,
): Promise<void> {
  let value: unknown;
  try {
    value = await result;
  } catch (error) {
    if (error instanceof StorageWriteError) {
      respond({ ok: false, error: 'storage' });
    } else {
      respond({ ok: false });
    }
    return;
  }
  respond({ ok: true, value });
}

chrome.runtime.onMessage.addListener((raw: unknown, sender, respond) => {
  if (sender.id !== chrome.runtime.id || !isRecord(raw)) {
    return false;
  }

  const result = dispatchMessage(raw, sender);
  if (!result) {
    return false;
  }

  void sendResponse(result, respond);
  return true;
});
