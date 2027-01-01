import { isSevenTVId, sevenTVImageUrl } from '@/entities/emote';
import { previewPathKind } from '@/entities/preview-image';
import type { Settings } from '@/entities/settings';

export interface PreviewSource {
  readonly target: URL;
  readonly requestUrl: URL;
  readonly purpose: 'image' | 'link';
}

function sevenTVPreviewUrl({ hostname, pathname }: URL): URL | undefined {
  if (hostname !== '7tv.app' && hostname !== 'www.7tv.app') {
    return;
  }
  const id = pathname.match(/^\/emotes\/([^/]+)\/?$/)?.[1];
  if (isSevenTVId(id)) {
    return new URL(sevenTVImageUrl(id));
  }
}

function imgurPreviewUrl({ hostname, pathname }: URL): URL | undefined {
  if (hostname !== 'imgur.com' && hostname !== 'www.imgur.com') {
    return;
  }
  const id = pathname.match(/^\/([a-z0-9]+)\/?$/i)?.[1];
  if (id) {
    return new URL('https://i.imgur.com/' + id + '.jpg');
  }
}

function isHostOrSubdomain(url: URL, domain: string): boolean {
  return url.hostname === domain || url.hostname.endsWith('.' + domain);
}

function giphyPreviewUrl(url: URL): URL | undefined {
  if (!isHostOrSubdomain(url, 'giphy.com')) {
    return;
  }
  const { pathname } = url;
  // GIPHY can return 404 for the generated WebP URL of an available GIF.
  if (url.protocol === 'https:' && /\.gif$/i.test(pathname)) {
    return url;
  }

  let id =
    pathname.match(/\/media\/(?:v1\.[^/]+\/)?([a-z0-9]+)(?:\/|$)/i)?.[1] ??
    pathname.match(/^\/embed\/([a-z0-9]+)\/?$/i)?.[1];
  const slugPrefix = '/gifs/';
  if (!id && pathname.startsWith(slugPrefix)) {
    const slug = pathname.slice(slugPrefix.length).split('/').filter(Boolean).at(-1);
    id = slug?.split('-').at(-1);
  }
  if (id && /^[a-z0-9]+$/i.test(id)) {
    return new URL('https://i.giphy.com/' + id + '.webp');
  }
}

function kappaPreviewUrl(url: URL): URL | undefined {
  if (!isHostOrSubdomain(url, 'kappa.lol') && !isHostOrSubdomain(url, 'kappalol.com')) {
    return;
  }
  return /^\/[a-z0-9_-]+\/?$/i.test(url.pathname) ? url : undefined;
}

function providerImageUrl(url: URL): URL | undefined {
  return (
    sevenTVPreviewUrl(url) ?? imgurPreviewUrl(url) ?? giphyPreviewUrl(url) ?? kappaPreviewUrl(url)
  );
}

// Consent applies to the actual request host. A click always opens the original link.
export function resolvePreviewSource(
  target: URL,
  mode: Settings['mediaMode'],
): PreviewSource | 'hide' | undefined {
  if (mode === 'links') {
    return;
  }
  const image = providerImageUrl(target);
  const requestUrl = image ?? target;
  if (requestUrl.protocol !== 'https:') {
    return;
  }

  const kind = previewPathKind(requestUrl.pathname);
  const recognized = image !== undefined || kind === 'image';
  if (mode === 'hide') {
    // Hide recognized image links even when their format is not supported for previews.
    if (recognized || /\.(?:avif|tiff?)$/i.test(requestUrl.pathname)) {
      return 'hide';
    }
    return;
  }
  if (kind === 'other-file') {
    return;
  }
  return { target, requestUrl, purpose: recognized ? 'image' : 'link' };
}
