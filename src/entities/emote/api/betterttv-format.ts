const CDN = 'https://cdn.betterttv.net/emote/';
const staticSuffix = '.png';
type ImageVariant = 'default' | 'static';

export function isBetterTTVId(value: unknown): value is string {
  return typeof value === 'string' && /^[\da-f]{24}$/i.test(value);
}

export function betterTTVImageUrl(
  id: string,
  variant: ImageVariant = 'default',
  size: '2x' | '3x' = '2x',
): string {
  const image = CDN + id + '/' + size;
  if (variant === 'static') {
    return image + staticSuffix;
  }
  return image;
}

export function betterTTVLargeImageUrl(image: string): string | undefined {
  if (image.slice(0, CDN.length).toLowerCase() !== CDN) {
    return;
  }
  const id = image.slice(CDN.length).split('/')[0];
  if (!isBetterTTVId(id)) {
    return;
  }
  const normalized = image.toLowerCase();
  let variant: ImageVariant = 'default';
  if (normalized.endsWith(staticSuffix)) {
    variant = 'static';
  }
  if (normalized !== betterTTVImageUrl(id.toLowerCase(), variant)) {
    return;
  }
  return betterTTVImageUrl(id, variant, '3x');
}
