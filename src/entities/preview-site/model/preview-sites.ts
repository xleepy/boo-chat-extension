import { isRecord } from '@/shared/lib/validation';

const storageKeys = {
  image: 'previewSites',
  link: 'linkCheckSites',
  headers: 'previewHeaderSites',
  background: 'backgroundPreviewSites',
} as const;

export type PreviewSitePurpose = keyof typeof storageKeys;
export const previewSitePurposes: readonly PreviewSitePurpose[] = Object.keys(
  storageKeys,
) as PreviewSitePurpose[];

export interface PreviewSiteChange {
  action: 'allow' | 'forget';
  purpose: PreviewSitePurpose;
  site: string;
}

export function previewSite(value: unknown): string | undefined {
  if (typeof value !== 'string') {
    return;
  }
  try {
    const url = new URL(value);
    if (url.protocol === 'https:' && url.href === url.origin + '/') {
      return url.origin;
    }
  } catch {
    return;
  }
}

function readSites(value: unknown): Set<string> {
  const sites = new Set<string>();
  if (!Array.isArray(value)) {
    return sites;
  }
  for (const entry of value) {
    const site = previewSite(entry);
    if (site) {
      sites.add(site);
    }
  }
  return sites;
}

export async function readPreviewSites(purpose: PreviewSitePurpose): Promise<Set<string>> {
  const key = storageKeys[purpose];
  const stored = await chrome.storage.local.get(key);
  return readSites(stored[key]);
}

export function watchPreviewSites(
  purpose: PreviewSitePurpose,
  onChange: (sites: ReadonlySet<string>) => void,
): () => void {
  const storageKey = storageKeys[purpose];
  let receivedChange = false;
  let watching = true;
  const listener = (changes: Record<string, chrome.storage.StorageChange>) => {
    const change = changes[storageKey];
    if (!watching || !change) {
      return;
    }
    receivedChange = true;
    onChange(readSites(change.newValue));
  };
  chrome.storage.local.onChanged.addListener(listener);
  void chrome.storage.local
    .get(storageKey)
    .then((stored) => {
      if (!watching || receivedChange) {
        return;
      }
      onChange(readSites(stored[storageKey]));
    })
    .catch(() => {});
  return () => {
    watching = false;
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
export async function storePreviewSite({
  action,
  purpose,
  site,
}: PreviewSiteChange): Promise<void> {
  const storageKey = storageKeys[purpose];
  const sites = await readPreviewSites(purpose);
  const shouldAllowSite = action === 'allow';
  if (sites.has(site) === shouldAllowSite) {
    return;
  }
  if (shouldAllowSite) {
    sites.add(site);
  } else {
    sites.delete(site);
  }
  await chrome.storage.local.set({ [storageKey]: [...sites] });
}
