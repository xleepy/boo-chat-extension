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
export type PreviewSites = Record<PreviewSitePurpose, ReadonlySet<string>>;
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

export function previewSitePermissions(
  message: Record<string, unknown>,
): PreviewPermissions | undefined {
  const { action, purpose = 'image', mode } = message;
  if (action === 'set-link-mode') {
    if (isLinkPreviewMode(mode)) {
      return linkModePermissions[mode];
    }
    return;
  }
  if (action === 'forget') {
    if (purpose === 'all') {
      return { image: false, headers: false, link: false, background: false };
    }
    if (typeof purpose === 'string' && Object.hasOwn(storageKeys, purpose)) {
      return { [purpose]: false };
    }
    return;
  }
  if (action !== 'allow') {
    return;
  }
  if (purpose === 'link') {
    return linkModePermissions.auto;
  }
  if (purpose === 'image' || purpose === 'headers') {
    return { [purpose]: true };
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

// Publish one initial snapshot, then a patch for each storage event. A change that
// races the initial read supersedes only its own list, including when a key is removed.
export function watchPreviewSites(onChange: (patch: Partial<PreviewSites>) => void): () => void {
  let initial: Partial<PreviewSites> | undefined = {};
  let stopped = false;
  const listener = (changes: Record<string, chrome.storage.StorageChange>) => {
    // Chrome can still call a listener removed during the same dispatch.
    if (stopped) {
      return;
    }
    const patch = initial ?? {};
    for (const purpose of purposes) {
      const change = changes[storageKeys[purpose]];
      if (change) {
        patch[purpose] = readSites(change.newValue);
      }
    }
    if (!initial && Object.keys(patch).length) {
      onChange(patch);
    }
  };

  function initialize(stored: Record<string, unknown>): void {
    if (!initial) {
      return;
    }
    for (const purpose of purposes) {
      initial[purpose] ??= readSites(stored[storageKeys[purpose]]);
    }
    const snapshot = initial;
    initial = undefined;
    onChange(snapshot);
  }

  chrome.storage.local.onChanged.addListener(listener);
  void chrome.storage.local.get(Object.values(storageKeys)).then(initialize, () => initialize({}));
  return () => {
    stopped = true;
    initial = undefined;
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
    if (!isRecord(reply) || reply.ok !== true || reply.value !== false) {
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
