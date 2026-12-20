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

type WorkerMessage = Record<string, unknown>;

let pendingWrite: Promise<unknown> = Promise.resolve();

function queueWrite<Result>(write: () => Promise<Result>): Promise<Result> {
  const operation = pendingWrite.then(write);
  pendingWrite = operation.catch(() => {});
  return operation;
}

function isChannelId(value: unknown): value is string {
  return typeof value === 'string' && /^\d{1,20}$/.test(value);
}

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
  if (channelId !== undefined && !isChannelId(channelId)) {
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

function pruneBackgroundPreviewAccess(): Promise<void> {
  return queueWrite(async () => {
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
  });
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

async function grantPreviewAccess(target: BackgroundPreviewTarget): Promise<boolean> {
  // Start the permission check first, but request access in the same click.
  const [hadAccess, granted] = await Promise.all([
    chrome.permissions.contains(target.permission).catch(() => undefined),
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
  return pendingPreviewAccess.getOrInsertComputed(target.url.origin, (site) =>
    grantPreviewAccess(target).finally(() => pendingPreviewAccess.delete(site)),
  );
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

function hasPreviewGrant(value: unknown): Promise<boolean> | undefined {
  const site = previewSite(value);
  if (!site) {
    return;
  }
  return queueWrite(async () => {
    const grant = await optionalPreviewGrant(site);
    return Boolean(grant);
  });
}

async function revokePreviewAccess(site: string): Promise<void> {
  const permission = await optionalPreviewGrant(site);
  if (!permission) {
    return;
  }
  const removed = await chrome.permissions.remove(permission).catch(() => false);
  if (removed) {
    return;
  }
  const stillGranted = await hasExactHostGrant(permission.origins[0]);
  if (stillGranted) {
    throw new Error('Preview access still granted');
  }
}

function updatePreviewSite(message: WorkerMessage): Promise<void> | undefined {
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
  void pruneBackgroundPreviewAccess().catch(() => {});
});
void pruneBackgroundPreviewAccess().catch(() => {});
installBackgroundPreviewLoader(async (site) => {
  const sites = await readPreviewSites('background');
  return sites.has(site);
});

chrome.runtime.onMessage.addListener((raw: unknown, sender, respond) => {
  if (sender.id !== chrome.runtime.id || !isRecord(raw)) {
    return false;
  }

  const result = dispatchMessage(raw, sender);
  if (!result) {
    return false;
  }

  result.then(
    (value) => respond({ ok: true, value }),
    (error: unknown) => {
      if (error instanceof StorageWriteError) {
        respond({ ok: false, error: 'storage' });
        return;
      }
      respond({ ok: false });
    },
  );
  return true;
});
