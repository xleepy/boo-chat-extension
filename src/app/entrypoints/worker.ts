import { applyLegacyImport, normalizeSettings, stageLegacyImport } from '@/entities/settings';
import { backgroundPreviewTarget, installBackgroundPreviewLoader } from '@/entities/preview-image';
import type { BackgroundPreviewTarget } from '@/entities/preview-image';
import {
  previewSite,
  readPreviewSites,
  storePreviewSite,
  writePreviewSites,
} from '@/entities/preview-site';
import type { PreviewSitePurpose } from '@/entities/preview-site';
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

async function revokePreviewAccess(site: string): Promise<void> {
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
  if (!granted) {
    return;
  }
  const removed = await chrome.permissions.remove(permission);
  if (removed) {
    return;
  }
  const stillGranted = await hasExactHostGrant(pattern);
  if (stillGranted) {
    throw new Error('Preview access still granted');
  }
}

function previewPermissions(
  message: Record<string, unknown>,
): Partial<Record<PreviewSitePurpose, boolean>> | undefined {
  const { action, purpose = 'image', mode } = message;
  const isLinkMode = mode === 'off' || mode === 'ask' || mode === 'auto';
  if (action === 'set-link-mode' && isLinkMode) {
    return { headers: mode === 'ask', link: mode === 'auto' };
  }
  if (action === 'forget' && purpose === 'all') {
    return { image: false, headers: false, link: false, background: false };
  }
  if (action === 'forget' && purpose === 'background') {
    return { background: false };
  }
  if (action === 'allow' && purpose === 'link') {
    return { headers: false, link: true };
  }
  if (action !== 'allow' && action !== 'forget') {
    return;
  }
  if (purpose === 'image' || purpose === 'link' || purpose === 'headers') {
    return { [purpose]: action === 'allow' };
  }
}

function updatePreviewSite(message: Record<string, unknown>): Promise<void> | undefined {
  const site = previewSite(message.site);
  const permissions = previewPermissions(message);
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
  void pruneBackgroundPreviewAccess().catch(() => {});
});
void pruneBackgroundPreviewAccess().catch(() => {});
installBackgroundPreviewLoader(async (site) => {
  const sites = await readPreviewSites('background');
  return sites.has(site);
});

chrome.runtime.onMessage.addListener((raw: unknown, sender, respond) => {
  if (sender.id !== chrome.runtime.id || !isRecord(raw)) return false;

  const isTwitch = sender.origin === 'https://www.twitch.tv';
  const isOptions = sender.url === chrome.runtime.getURL('options.html');
  const { type, channelId, provider } = raw;
  let result: Promise<unknown> | undefined;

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
