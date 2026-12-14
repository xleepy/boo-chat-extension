import { isRecord } from '@/shared/lib/validation';

const storageKeys = {
  image: 'previewSites',
  link: 'linkCheckSites',
  headers: 'previewHeaderSites',
  background: 'backgroundPreviewSites',
} as const;

export type PreviewSitePurpose = keyof typeof storageKeys;
export type PreviewSites = Record<PreviewSitePurpose, ReadonlySet<string>>;
export type LinkPreviewMode = 'off' | 'ask' | 'auto';

const purposes = Object.keys(storageKeys) as PreviewSitePurpose[];

export type PreviewSiteChange =
  | { action: 'allow'; purpose: Exclude<PreviewSitePurpose, 'background'>; site: string }
  | { action: 'forget'; purpose: PreviewSitePurpose | 'all'; site: string }
  | { action: 'set-link-mode'; mode: LinkPreviewMode; site: string };

export function previewSite(value: unknown): string | undefined {
  if (typeof value !== 'string') {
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

export async function changePreviewSite(change: PreviewSiteChange): Promise<void> {
  const reply: unknown = await chrome.runtime.sendMessage({
    ...change,
    type: 'change-preview-site',
  });
  if (!isRecord(reply) || reply.ok !== true) {
    throw new Error('Preview site update unavailable');
  }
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
  permissions: Partial<Record<PreviewSitePurpose, boolean>>,
  revokeAccess: (site: string) => Promise<void>,
): Promise<void> {
  const affected = purposes.filter((purpose) => permissions[purpose] !== undefined);
  const stored = await chrome.storage.local.get(affected.map((purpose) => storageKeys[purpose]));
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
  if (changes[storageKeys.background] && !permissions.background) {
    await revokeAccess(site);
  }
  if (Object.keys(changes).length) {
    await chrome.storage.local.set(changes);
  }
}
