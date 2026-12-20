import { applyLegacyImport, normalizeSettings, stageLegacyImport } from '@/entities/settings';
import { backgroundPreviewTarget, installBackgroundPreviewLoader } from '@/entities/preview-image';
import type { BackgroundPreviewTarget } from '@/entities/preview-image';
import {
  previewSite,
  previewSitePermissions,
  readPreviewSites,
  storePreviewSite,
  writePreviewSites,
} from '@/entities/preview-site';
import {
  isEmoteProvider,
  loadEmotes,
  parseRecentSelection,
  saveRecentEmote,
} from '@/entities/emote';
import { isRecord } from '@/shared/lib/validation';
import { StorageWriteError, writeLocalChanges } from '@/shared/lib/worker-write';

let pendingWrite: Promise<unknown> = Promise.resolve();

function queueWrite<Result>(write: () => Promise<Result>): Promise<Result> {
  // Each caller receives its own error. A failed write must not block the next one.
  const operation = pendingWrite.then(write, write);
  pendingWrite = operation;
  return operation;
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

async function removeRevokedSites(): Promise<void> {
  const sites = await readPreviewSites('background');
  const previousSize = sites.size;
  for (const site of sites) {
    const target = backgroundPreviewTarget(site);
    if (!target) {
      sites.delete(site);
      continue;
    }
    const granted = await chrome.permissions.contains(target.permission);
    if (!granted) {
      sites.delete(site);
    }
  }
  if (sites.size !== previousSize) {
    await writePreviewSites('background', sites);
  }
}

async function pruneBackgroundPreviewAccess(): Promise<void> {
  try {
    await queueWrite(removeRevokedSites);
  } catch {
    // Each background download still checks Chrome's current permission.
  }
}

const pendingPreviewAccess = new Map<string, Promise<boolean>>();

async function savePreviewAccess(
  { url, permission }: BackgroundPreviewTarget,
  hadAccess: boolean | undefined,
): Promise<boolean> {
  const hasAccess = await chrome.permissions.contains(permission);
  if (!hasAccess) {
    return false;
  }
  try {
    await storePreviewSite(url.origin, { background: true });
    return true;
  } catch (error) {
    // A lost acknowledgement can follow a successful write. Only undo a new
    // grant when a fresh read confirms that the site was not saved.
    const saved = await readPreviewSites('background');
    if (saved.has(url.origin)) {
      return true;
    }
    if (hadAccess === false) {
      await revokePreviewAccess(url.origin);
    }
    throw error;
  }
}

async function checkPreviousAccess(target: BackgroundPreviewTarget): Promise<boolean | undefined> {
  try {
    return await chrome.permissions.contains(target.permission);
  } catch {
    // An unknown previous grant must never be rolled back.
    return undefined;
  }
}

async function grantPreviewAccess(target: BackgroundPreviewTarget): Promise<boolean> {
  // Start the permission check first, but request access in the same click.
  const [hadAccess, granted] = await Promise.all([
    checkPreviousAccess(target),
    chrome.permissions.request(target.permission),
  ]);
  if (!granted) {
    return false;
  }
  return queueWrite(() => savePreviewAccess(target, hadAccess));
}

function requestPreviewAccess(value: unknown): Promise<boolean> | undefined {
  const target = backgroundPreviewTarget(value);
  if (!target) {
    return;
  }
  return pendingPreviewAccess.getOrInsertComputed(target.url.origin, async (site) => {
    try {
      return await grantPreviewAccess(target);
    } finally {
      pendingPreviewAccess.delete(site);
    }
  });
}

async function hasExactHostGrant(pattern: string): Promise<boolean> {
  const { origins } = await chrome.permissions.getAll();
  return origins?.includes(pattern) ?? false;
}

async function optionalPreviewGrant(
  site: string,
): Promise<BackgroundPreviewTarget['permission'] | undefined> {
  const target = backgroundPreviewTarget(site);
  if (!target) {
    return;
  }
  const { permission } = target;
  const [pattern] = permission.origins;
  const manifest = chrome.runtime.getManifest();
  const isRequired =
    manifest.host_permissions?.includes(pattern) ||
    manifest.content_scripts?.some(({ matches }) => matches?.includes(pattern));
  if (isRequired) {
    return;
  }
  const granted = await hasExactHostGrant(pattern);
  if (granted) {
    return permission;
  }
}

async function revokePreviewAccess(site: string): Promise<void> {
  const permission = await optionalPreviewGrant(site);
  if (!permission) {
    return;
  }
  try {
    const removed = await chrome.permissions.remove(permission);
    if (removed) {
      return;
    }
  } catch {
    // Chrome may have revoked access before the reply was lost.
  }
  const stillGranted = await hasExactHostGrant(permission.origins[0]);
  if (stillGranted) {
    throw new Error('Preview access still granted');
  }
}

function updatePreviewSite(message: Record<string, unknown>): Promise<void> | undefined {
  const site = previewSite(message.site);
  const permissions = previewSitePermissions(message);
  if (!site || !permissions) {
    return;
  }
  return queueWrite(async () => {
    if (permissions.background === false) {
      await revokePreviewAccess(site);
    }
    await storePreviewSite(site, permissions);
  });
}

chrome.permissions.onRemoved.addListener(({ origins }) => {
  if (!origins?.length) {
    return;
  }
  void pruneBackgroundPreviewAccess();
});
void pruneBackgroundPreviewAccess();
installBackgroundPreviewLoader(async (site) => {
  const sites = await readPreviewSites('background');
  return sites.has(site);
});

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

  const isTwitch = sender.origin === 'https://www.twitch.tv';
  const isOptions = sender.url === chrome.runtime.getURL('options.html');
  const { type, channelId, provider } = raw;
  let result: Promise<unknown> | undefined;

  if (type === 'load-emotes' && isTwitch) {
    if (!isEmoteProvider(provider)) {
      return false;
    }
    if (channelId !== undefined) {
      if (typeof channelId !== 'string' || !/^\d{1,20}$/.test(channelId)) {
        return false;
      }
    }
    const { refreshAfter } = raw;
    if (refreshAfter !== undefined) {
      if (!channelId) {
        return false;
      }
      if (typeof refreshAfter !== 'number' || !Number.isSafeInteger(refreshAfter)) {
        return false;
      }
      if (refreshAfter < 0 || refreshAfter > Date.now()) {
        return false;
      }
    }
    result = loadEmotes(provider, { channelId, refreshAfter });
  } else if (type === 'record-recent-emote' && isTwitch) {
    const emote = parseRecentSelection(raw.emote);
    if (!emote) {
      return false;
    }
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
    result = requestPreviewAccess(raw.url);
  } else if (type === 'change-preview-site' && (isOptions || isTwitch)) {
    result = updatePreviewSite(raw);
  } else if (type === 'has-preview-grant' && (isOptions || isTwitch)) {
    const site = previewSite(raw.site);
    if (!site) {
      return false;
    }
    result = queueWrite(async () => {
      const grant = await optionalPreviewGrant(site);
      return Boolean(grant);
    });
  }
  if (!result) {
    return false;
  }

  void sendResponse(result, respond);
  return true;
});
