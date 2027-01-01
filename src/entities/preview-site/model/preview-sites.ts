import { isRecord } from '@/shared/lib/validation';
import { sendWorkerWrite, writeLocalChanges } from '@/shared/lib/worker-write';
import type { WriteResult } from '@/shared/lib/worker-write';

const storageKeys = {
  image: 'previewSites',
  link: 'linkCheckSites',
  headers: 'previewHeaderSites',
  background: 'backgroundPreviewSites',
} as const;

export type PreviewSitePurpose = keyof typeof storageKeys;
type SiteLists = Record<PreviewSitePurpose, ReadonlySet<string>>;
export type PreviewSites = Readonly<SiteLists>;
type PreviewPermissions = Readonly<Partial<Record<PreviewSitePurpose, boolean>>>;

const linkModePermissions = {
  off: { headers: false, link: false },
  ask: { headers: true, link: false },
  auto: { headers: false, link: true },
} as const satisfies Record<string, Record<'headers' | 'link', boolean>>;
type LinkPreviewMode = keyof typeof linkModePermissions;

const purposes = Object.keys(storageKeys) as PreviewSitePurpose[];

export type PreviewSiteChange =
  | { action: 'allow'; purpose: Exclude<PreviewSitePurpose, 'background'>; site: string }
  | { action: 'forget'; purpose: PreviewSitePurpose | 'all'; site: string }
  | { action: 'set-link-mode'; mode: LinkPreviewMode; site: string };

export function changedPreviewSites(
  previous: PreviewSites,
  patch: Partial<PreviewSites>,
): ReadonlySet<string> {
  const changed = new Set<string>();
  for (const purpose of purposes) {
    const next = patch[purpose];
    if (!next || next === previous[purpose]) {
      continue;
    }
    for (const site of previous[purpose].symmetricDifference(next)) {
      changed.add(site);
    }
  }
  return changed;
}

export function isLinkPreviewMode(value: unknown): value is LinkPreviewMode {
  return typeof value === 'string' && Object.hasOwn(linkModePermissions, value);
}

export function linkPreviewMode(sites: PreviewSites, site: string): LinkPreviewMode {
  // Previously saved sites can have both permissions. Downloads take precedence.
  if (sites.link.has(site)) {
    return 'auto';
  }
  if (sites.headers.has(site)) {
    return 'ask';
  }
  return 'off';
}

function permissionsForAllow(purpose: unknown): PreviewPermissions | undefined {
  if (purpose === 'link') {
    return linkModePermissions.auto;
  }
  if (purpose === 'image' || purpose === 'headers') {
    return { [purpose]: true };
  }
}

function permissionsForForget(purpose: unknown): PreviewPermissions | undefined {
  if (purpose === 'all') {
    return { image: false, headers: false, link: false, background: false };
  }
  if (typeof purpose === 'string' && Object.hasOwn(storageKeys, purpose)) {
    return { [purpose]: false };
  }
}

export function previewSitePermissions(
  message: Record<string, unknown>,
): PreviewPermissions | undefined {
  const { action, purpose = 'image', mode } = message;
  switch (action) {
    case 'allow':
      return permissionsForAllow(purpose);
    case 'forget':
      return permissionsForForget(purpose);
    case 'set-link-mode':
      return isLinkPreviewMode(mode) ? linkModePermissions[mode] : undefined;
  }
}

export function previewSite(value: unknown): string | undefined {
  if (typeof value !== 'string' || /\s/u.test(value)) {
    return;
  }
  const url = URL.parse(value);
  if (url?.protocol === 'https:' && url.href === url.origin + '/') {
    return url.origin;
  }
}

function readSites(value: unknown): Set<string> {
  const sites = new Set<string>();
  if (Array.isArray(value)) {
    for (const entry of value) {
      const site = previewSite(entry);
      if (site) {
        sites.add(site);
      }
    }
  }
  return sites;
}

export async function readPreviewSites(purpose: PreviewSitePurpose): Promise<Set<string>> {
  const key = storageKeys[purpose];
  const stored = await chrome.storage.local.get(key);
  return readSites(stored[key]);
}

const refreshers = new Set<() => Promise<boolean>>();

// Saving an existing grant emits no event. Only reread after confirmation,
// and keep the synchronous path when the observer already saw the change.
export function reconcilePreviewSite(
  confirmed: boolean | undefined,
  isObserved: () => boolean,
): Promise<boolean> | undefined {
  if (confirmed && !isObserved()) {
    return refreshPreviewSites();
  }
}

export async function refreshPreviewSites(): Promise<boolean> {
  const results = await Promise.all(Array.from(refreshers, (refresh) => refresh()));
  return results.every(Boolean);
}

export function watchPreviewSites(onChange: (patch: Partial<PreviewSites>) => void): () => void {
  let pending: Partial<SiteLists> | undefined;
  let reading: Promise<boolean> | undefined;
  let initialized = false;
  let stopped = false;
  const listener = (changes: Record<string, chrome.storage.StorageChange>) => {
    // Chrome can still call a listener removed during the same dispatch.
    if (stopped) {
      return;
    }
    const patch: Partial<SiteLists> = {};
    for (const purpose of purposes) {
      const change = changes[storageKeys[purpose]];
      if (change) {
        patch[purpose] = readSites(change.newValue);
      }
    }
    // Events during a read supersede the corresponding lists, including revocations.
    if (pending) {
      Object.assign(pending, patch);
    }
    if (initialized && Object.keys(patch).length) {
      onChange(patch);
    }
  };

  async function publish(read: Promise<Record<string, unknown>>): Promise<boolean> {
    let stored: Record<string, unknown> | undefined;
    try {
      stored = await read;
    } catch {
      // Start without permissions on the first failure. Keep observed lists on later failures.
    }
    reading = undefined;
    if (!pending) {
      return true;
    }
    const snapshot = pending;
    pending = undefined;
    if (!stored && initialized) {
      return false;
    }
    for (const purpose of purposes) {
      snapshot[purpose] ??= readSites(stored?.[storageKeys[purpose]]);
    }
    initialized = true;
    onChange(snapshot);
    return stored !== undefined;
  }

  function refresh(): Promise<boolean> {
    if (reading) {
      return reading;
    }
    pending = {};
    reading = publish(chrome.storage.local.get(Object.values(storageKeys)));
    return reading;
  }

  chrome.storage.local.onChanged.addListener(listener);
  refreshers.add(refresh);
  void refresh();
  return () => {
    stopped = true;
    pending = undefined;
    refreshers.delete(refresh);
    chrome.storage.local.onChanged.removeListener(listener);
  };
}

async function readAffectedLists(permissions: PreviewPermissions) {
  const affected = purposes.filter((purpose) => permissions[purpose] !== undefined);
  const stored = await chrome.storage.local.get(affected.map((purpose) => storageKeys[purpose]));
  return { affected, stored };
}

async function isSiteChangeSaved(change: PreviewSiteChange): Promise<boolean> {
  const site = previewSite(change.site);
  const permissions = previewSitePermissions(change);
  if (!site || !permissions) {
    return false;
  }
  if (permissions.background === false) {
    // Twitch content scripts cannot inspect Chrome's optional host permissions.
    const reply: unknown = await chrome.runtime.sendMessage({ type: 'has-preview-grant', site });
    if (!isRecord(reply) || reply.ok !== true || typeof reply.value !== 'boolean') {
      throw new Error('Preview grant check unavailable');
    }
    if (reply.value) {
      return false;
    }
  }
  const { affected, stored } = await readAffectedLists(permissions);
  return affected.every((purpose) => {
    const list = stored[storageKeys[purpose]];
    if (list !== undefined && !Array.isArray(list)) {
      return false;
    }
    return readSites(list).has(site) === permissions[purpose];
  });
}

export function changePreviewSite(change: PreviewSiteChange): Promise<WriteResult> {
  return sendWorkerWrite({ ...change, type: 'change-preview-site' }, () =>
    isSiteChangeSaved(change),
  );
}

// The worker serializes these updates across tabs.
export async function writePreviewSites(
  purpose: PreviewSitePurpose,
  sites: ReadonlySet<string>,
): Promise<void> {
  await chrome.storage.local.set({ [storageKeys[purpose]]: [...sites] });
}

// Publish one change so a revoked automatic download cannot fall back to a
// header check while the other permissions for the same site are being removed.
export async function storePreviewSite(
  site: string,
  permissions: PreviewPermissions,
): Promise<void> {
  const { affected, stored } = await readAffectedLists(permissions);
  const changes: Record<string, string[]> = {};
  for (const purpose of affected) {
    const key = storageKeys[purpose];
    const sites = readSites(stored[key]);
    if (sites.has(site) === permissions[purpose]) {
      continue;
    }
    if (permissions[purpose]) {
      sites.add(site);
    } else {
      sites.delete(site);
    }
    changes[key] = [...sites];
  }
  if (Object.keys(changes).length) {
    await writeLocalChanges(changes);
  }
}
