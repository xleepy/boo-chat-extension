import { backgroundPreviewTarget } from '@/entities/preview-image';
import type { BackgroundPreviewTarget } from '@/entities/preview-image';
import {
  previewSite,
  previewSitePermissions,
  readPreviewSites,
  storePreviewSite,
  writePreviewSites,
} from '@/entities/preview-site';
import { queueWrite } from './write-queue';

const PERMISSION_BATCH_SIZE = 8;

export async function isPreviewAccessSaved(site: string): Promise<boolean> {
  const sites = await readPreviewSites('background');
  return sites.has(site);
}

async function hasBackgroundAccess(site: string): Promise<boolean> {
  const target = backgroundPreviewTarget(site);
  return target ? chrome.permissions.contains(target.permission) : false;
}

async function removeRevokedSites(): Promise<void> {
  const sites = await readPreviewSites('background');
  const candidates = [...sites];
  for (let start = 0; start < candidates.length; start += PERMISSION_BATCH_SIZE) {
    const batch = candidates.slice(start, start + PERMISSION_BATCH_SIZE);
    const grants = await Promise.allSettled(batch.map(hasBackgroundAccess));
    for (const [index, grant] of grants.entries()) {
      // A failed check leaves this site's permission unknown.
      if (grant.status === 'fulfilled' && grant.value === false) {
        sites.delete(batch[index]);
      }
    }
  }
  if (sites.size !== candidates.length) {
    await writePreviewSites('background', sites);
  }
}

export async function pruneBackgroundPreviewAccess(): Promise<void> {
  try {
    await queueWrite(removeRevokedSites);
  } catch {
    // Each background download still checks Chrome's current permission.
  }
}

// Tabs share one permission prompt per origin until its request clears the entry in finally.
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
    const saved = await isPreviewAccessSaved(url.origin);
    if (saved) {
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

export function requestPreviewAccess(value: unknown): Promise<boolean> | undefined {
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

export function hasPreviewGrant(value: unknown): Promise<boolean> | undefined {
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

export function updatePreviewSite(message: Record<string, unknown>): Promise<void> | undefined {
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
