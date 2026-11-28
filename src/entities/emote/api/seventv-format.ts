const idPattern = /^(?:[\da-f]{24}|[0-9a-hjkmnp-tv-z]{26})$/i;

export function isSevenTVId(value: unknown): value is string {
  return typeof value === 'string' && idPattern.test(value);
}

export function sevenTVImageUrl(id: string, variant: 'default' | 'static' = 'default'): string {
  return (
    'https://cdn.7tv.app/emote/' + id + (variant === 'static' ? '/2x_static.webp' : '/2x.webp')
  );
}
