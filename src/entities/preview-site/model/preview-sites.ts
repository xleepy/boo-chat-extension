import { isRecord } from '@/shared/lib/validation';

const storageKey = 'previewSites';

export type PreviewSiteAction = 'allow' | 'forget';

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

function readSites(value: unknown): ReadonlySet<string> {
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

export function watchPreviewSites(onChange: (sites: ReadonlySet<string>) => void): () => void {
  let receivedChange = false;
  let watching = true;
  const listener = (changes: Record<string, chrome.storage.StorageChange>) => {
    const change = changes[storageKey];
    if (watching && change) {
      receivedChange = true;
      onChange(readSites(change.newValue));
    }
  };
  chrome.storage.local.onChanged.addListener(listener);
  void chrome.storage.local
    .get(storageKey)
    .then((stored) => {
      if (watching && !receivedChange) {
        onChange(readSites(stored[storageKey]));
      }
    })
    .catch(() => {});
  return () => {
    watching = false;
    chrome.storage.local.onChanged.removeListener(listener);
  };
}

export async function changePreviewSite(action: PreviewSiteAction, site: string): Promise<void> {
  const reply: unknown = await chrome.runtime.sendMessage({
    type: 'change-preview-site',
    action,
    site,
  });
  if (!isRecord(reply) || reply.ok !== true) {
    throw new Error('Preview site update unavailable');
  }
}

// The worker serializes these updates across tabs.
export async function storePreviewSite(action: PreviewSiteAction, site: string): Promise<void> {
  const stored = await chrome.storage.local.get(storageKey);
  const sites = readSites(stored[storageKey]);
  const allowed = action === 'allow';
  if (sites.has(site) === allowed) {
    return;
  }
  const updated = allowed ? [...sites, site] : [...sites].filter((origin) => origin !== site);
  await chrome.storage.local.set({ [storageKey]: updated });
}
