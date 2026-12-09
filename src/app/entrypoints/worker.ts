import { applyLegacyImport, normalizeSettings, stageLegacyImport } from '@/entities/settings';
import { backgroundPreviewTarget, installBackgroundPreviewLoader } from '@/entities/preview-image';
import type { BackgroundPreviewTarget } from '@/entities/preview-image';
import { previewSite, readPreviewSites, storePreviewSite } from '@/entities/preview-site';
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

function isRefreshChannelMissing(channelId: string | undefined, refreshAfter: unknown): boolean {
  return refreshAfter !== undefined && !channelId;
}

function isValidRefreshTimestamp(value: unknown): value is number {
  return (
    typeof value === 'number' && Number.isSafeInteger(value) && value >= 0 && value <= Date.now()
  );
}

function loadRequestedEmotes({ provider, channelId, refreshAfter }: Record<string, unknown>) {
  if (provider !== 'sevenTV' && provider !== 'betterTTV') {
    return;
  }
  if (channelId !== undefined && (typeof channelId !== 'string' || !/^\d{1,20}$/.test(channelId))) {
    return;
  }
  if (isRefreshChannelMissing(channelId, refreshAfter)) {
    return;
  }
  if (refreshAfter !== undefined && !isValidRefreshTimestamp(refreshAfter)) {
    return;
  }
  return loadEmotes(provider, { channelId, refreshAfter });
}

function recordRequestedEmote(value: unknown): Promise<void> | undefined {
  const emote = parseRecentSelection(value);
  if (!emote) {
    return;
  }
  return queueWrite(() => saveRecentEmote(emote));
}

function pruneBackgroundPreviewAccess(): Promise<void> {
  return queueWrite(async () => {
    const sites = await readPreviewSites('background');
    for (const site of sites) {
      const target = backgroundPreviewTarget(site);
      if (target && (await chrome.permissions.contains(target.permission))) {
        continue;
      }
      await storePreviewSite({ action: 'forget', purpose: 'background', site });
    }
  });
}

const pendingPreviewAccess = new Map<string, Promise<boolean>>();

async function savePreviewAccess({ url, permission }: BackgroundPreviewTarget): Promise<boolean> {
  if (!(await chrome.permissions.contains(permission))) {
    return false;
  }
  await storePreviewSite({ action: 'allow', purpose: 'background', site: url.origin });
  return true;
}

async function grantPreviewAccess(target: BackgroundPreviewTarget): Promise<boolean> {
  // Request the exact host while the initiating click is still active.
  const granted = await chrome.permissions.request(target.permission);
  if (!granted) {
    return false;
  }
  return queueWrite(() => savePreviewAccess(target));
}

function requestPreviewAccess(value: unknown): Promise<boolean> | undefined {
  const target = backgroundPreviewTarget(value);
  if (!target) {
    return;
  }
  const site = target.url.origin;
  const pending = pendingPreviewAccess.get(site);
  if (pending) {
    return pending;
  }

  const request = grantPreviewAccess(target).finally(() => pendingPreviewAccess.delete(site));
  pendingPreviewAccess.set(site, request);
  return request;
}

function forgetPreviewAccess({ url, permission }: BackgroundPreviewTarget): Promise<void> {
  return queueWrite(async () => {
    const site = url.origin;
    const sites = await readPreviewSites('background');
    if (!sites.has(site)) {
      return;
    }
    const [pattern] = permission.origins;
    const manifest = chrome.runtime.getManifest();
    const isRequired =
      manifest.host_permissions?.includes(pattern) ||
      manifest.content_scripts?.some(({ matches }) => matches?.includes(pattern));
    if (!isRequired) {
      await chrome.permissions.remove(permission);
    }
    await storePreviewSite({ action: 'forget', purpose: 'background', site });
  });
}

function updatePreviewSite(message: Record<string, unknown>): Promise<void> | undefined {
  const { action, purpose = 'image' } = message;
  const site = previewSite(message.site);
  const isValidAction = action === 'allow' || action === 'forget';
  if (!site || !isValidAction) {
    return;
  }
  if (purpose === 'image' || purpose === 'link' || purpose === 'headers') {
    return queueWrite(() => storePreviewSite({ action, purpose, site }));
  }
  if (purpose !== 'background' || action !== 'forget') {
    return;
  }
  const target = backgroundPreviewTarget(site);
  if (!target) {
    return;
  }
  return forgetPreviewAccess(target);
}

chrome.permissions.onRemoved.addListener(({ origins }) => {
  if (!origins?.length) {
    return;
  }
  void pruneBackgroundPreviewAccess().catch(() => {});
});
void pruneBackgroundPreviewAccess().catch(() => {});
installBackgroundPreviewLoader(async (site) => (await readPreviewSites('background')).has(site));

chrome.runtime.onMessage.addListener((raw: unknown, sender, respond) => {
  if (sender.id !== chrome.runtime.id || !isRecord(raw)) {
    return false;
  }

  const isTwitch = sender.origin === 'https://www.twitch.tv';
  const isOptions = sender.url === chrome.runtime.getURL('options.html');
  const { type } = raw;
  let result: Promise<unknown> | undefined;

  if (type === 'load-emotes' && isTwitch) {
    result = loadRequestedEmotes(raw);
  } else if (type === 'record-recent-emote' && isTwitch) {
    result = recordRequestedEmote(raw.emote);
  } else if (type === 'save-settings' && (isOptions || isTwitch)) {
    result = writeSettings(raw.settings);
  } else if (type === 'stage-legacy-settings' && isTwitch && sender.frameId === 0) {
    result = queueWrite(() => stageLegacyImport(raw.settings));
  } else if (type === 'import-settings' && isOptions) {
    result = queueWrite(() => applyLegacyImport(raw.settings));
  } else if (type === 'open-options' && isTwitch) {
    result = chrome.runtime.openOptionsPage();
  } else if (type === 'request-preview-access' && isTwitch) {
    result = requestPreviewAccess(raw.url);
  } else if (type === 'change-preview-site' && (isOptions || isTwitch)) {
    result = updatePreviewSite(raw);
  }
  if (!result) {
    return false;
  }

  result.then(
    (value) => respond({ ok: true, value }),
    () => respond({ ok: false }),
  );
  return true;
});
