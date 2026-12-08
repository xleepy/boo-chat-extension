import { applyLegacyImport, normalizeSettings, stageLegacyImport } from '@/entities/settings';
import { backgroundPreviewTarget, installBackgroundPreviewLoader } from '@/entities/preview-image';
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

function pruneBackgroundPreviewAccess(): Promise<void> {
  return queueWrite(async () => {
    const sites = await readPreviewSites('background');
    for (const site of sites) {
      const target = backgroundPreviewTarget(site);
      if (!target || !(await chrome.permissions.contains(target.permission))) {
        await storePreviewSite({ action: 'forget', purpose: 'background', site });
      }
    }
  });
}

const pendingPreviewAccess = new Map<string, Promise<boolean>>();

async function requestPreviewAccess(url: URL, permission: { origins: [string] }): Promise<boolean> {
  const site = url.origin;
  const pending = pendingPreviewAccess.get(site);
  if (pending) {
    return pending;
  }

  // Request the exact host while the initiating click is still active.
  const request = chrome.permissions
    .request(permission)
    .then((granted) => {
      if (!granted) {
        return false;
      }
      return queueWrite(async () => {
        if (!(await chrome.permissions.contains(permission))) {
          return false;
        }
        await storePreviewSite({ action: 'allow', purpose: 'background', site });
        return true;
      });
    })
    .finally(() => pendingPreviewAccess.delete(site));
  pendingPreviewAccess.set(site, request);
  return request;
}

function forgetPreviewAccess(site: string, permission: { origins: [string] }): Promise<void> {
  return queueWrite(async () => {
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

chrome.permissions.onRemoved.addListener(({ origins }) => {
  if (origins?.length) {
    void pruneBackgroundPreviewAccess().catch(() => {});
  }
});
void pruneBackgroundPreviewAccess().catch(() => {});
installBackgroundPreviewLoader(async (site) => (await readPreviewSites('background')).has(site));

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
  } else if (type === 'request-preview-access' && isTwitch) {
    const target = backgroundPreviewTarget(raw.url);
    if (!target) {
      return false;
    }
    result = requestPreviewAccess(target.url, target.permission);
  } else if (type === 'change-preview-site' && (isOptions || isTwitch)) {
    const { action, purpose = 'image' } = raw;
    const site = previewSite(raw.site);
    const isValidAction = action === 'allow' || action === 'forget';
    if (!site || !isValidAction) {
      return false;
    }
    if (purpose === 'image' || purpose === 'link' || purpose === 'headers') {
      result = queueWrite(() => storePreviewSite({ action, purpose, site }));
    } else if (purpose === 'background' && action === 'forget') {
      const target = backgroundPreviewTarget(site);
      if (!target) {
        return false;
      }
      result = forgetPreviewAccess(site, target.permission);
    } else {
      return false;
    }
  } else {
    return false;
  }

  result.then(
    (value) => respond({ ok: true, value }),
    () => respond({ ok: false }),
  );
  return true;
});
