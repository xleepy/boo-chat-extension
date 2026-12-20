import { isSevenTVId, sevenTVImageUrl } from '@/entities/emote';
import { previewPathKind } from '@/entities/preview-image';
import type { Settings } from '@/entities/settings';

export interface PreviewSource {
  readonly target: URL;
  readonly requestUrl: URL;
  readonly purpose: 'image' | 'link';
}

function providerImageUrl(url: URL): URL | undefined {
  const { hostname, pathname } = url;
  const name = pathname.split('/').filter(Boolean).at(-1) ?? '';

  if (hostname === '7tv.app' || hostname === 'www.7tv.app') {
    if (/^\/emotes\/[^/]+\/?$/.test(pathname) && isSevenTVId(name)) {
      return new URL(sevenTVImageUrl(name));
    }
  }

  const imgurHost = hostname === 'imgur.com' || hostname === 'www.imgur.com';
  if (imgurHost && /^\/[a-z0-9]+\/?$/i.test(pathname)) {
    return new URL('https://i.imgur.com/' + name + '.jpg');
  }

  if (hostname === 'giphy.com' || hostname.endsWith('.giphy.com')) {
    // GIPHY can return 404 for the generated WebP URL of an available GIF.
    if (url.protocol === 'https:' && /\.gif$/i.test(pathname)) {
      return url;
    }

    let giphyId =
      pathname.match(/\/media\/(?:v1\.[^/]+\/)?([a-z0-9]+)(?:\/|$)/i)?.[1] ??
      pathname.match(/^\/embed\/([a-z0-9]+)\/?$/i)?.[1];
    if (!giphyId && pathname.startsWith('/gifs/')) {
      giphyId = name.split('-').at(-1);
    }
    if (giphyId && /^[a-z0-9]+$/i.test(giphyId)) {
      return new URL('https://i.giphy.com/' + giphyId + '.webp');
    }
  }

  const kappaHost = hostname === 'kappa.lol' || hostname.endsWith('.kappa.lol');
  if (kappaHost && /^\/[a-z0-9_-]+\/?$/i.test(pathname)) {
    return url;
  }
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
