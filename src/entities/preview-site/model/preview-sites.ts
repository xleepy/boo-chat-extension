import { isRecord } from '@/shared/lib/validation';

const storageKeys = {
  image: 'previewSites',
  link: 'linkCheckSites',
  headers: 'previewHeaderSites',
  background: 'backgroundPreviewSites',
} as const;

export type PreviewSitePurpose = keyof typeof storageKeys;
export type PreviewSites = Record<PreviewSitePurpose, ReadonlySet<string>>;

const purposes = Object.keys(storageKeys) as PreviewSitePurpose[];

interface PreviewSiteChange {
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

export async function storePreviewSite({
  action,
  purpose,
  site,
}: PreviewSiteChange): Promise<void> {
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
  await writePreviewSites(purpose, sites);
}
