const idPattern = /^(?:[\da-f]{24}|[0-9a-hjkmnp-tv-z]{26})$/i;
const CDN = 'https://cdn.7tv.app/emote/';

export function isSevenTVId(value: unknown): value is string {
  return typeof value === 'string' && idPattern.test(value);
}

export function sevenTVImageUrl(id: string, variant: 'default' | 'static' = 'default'): string {
  if (variant === 'static') {
    return CDN + id + '/2x_static.webp';
  }
  return CDN + id + '/2x.webp';
}

export function sevenTVLargeImageUrl(image: string): string | undefined {
  if (!image.startsWith(CDN)) {
    return;
  }
  const match = /^([^/]+)\/2x(_static)?\.webp$/.exec(image.slice(CDN.length));
  if (!match || !isSevenTVId(match[1])) {
    return;
  }
  return CDN + match[1] + '/4x' + (match[2] ?? '') + '.webp';
}
