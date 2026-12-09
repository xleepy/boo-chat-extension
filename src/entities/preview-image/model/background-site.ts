const dnsHost = /^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z](?:[a-z0-9-]{0,61}[a-z0-9])?$/;
const localDomain = /(?:^|\.)(?:localhost|local|localdomain|internal|lan|home\.arpa)$/;
const fileSuffix = /\.[^/]+\/*$/;
const rasterPath = /\.(?:apng|bmp|gif|jfif|jpe?g|png|webp)$/i;

export interface BackgroundPreviewTarget {
  url: URL;
  permission: { origins: [string] };
}

function isEligiblePreviewHost(url: URL): boolean {
  const usesDefaultHttpsPort = url.protocol === 'https:' && url.port === '';
  const hasCredentials = url.username !== '' || url.password !== '';
  if (!usesDefaultHttpsPort || hasCredentials) {
    return false;
  }
  return dnsHost.test(url.hostname) && !localDomain.test(url.hostname);
}

export function isEligibleBackgroundPreviewUrl(url: URL): boolean {
  if (!isEligiblePreviewHost(url)) {
    return false;
  }
  return !fileSuffix.test(url.pathname) || rasterPath.test(url.pathname);
}

export function backgroundPreviewTarget(value: unknown): BackgroundPreviewTarget | undefined {
  if (typeof value !== 'string') {
    return;
  }
  const url = URL.parse(value);
  if (!url || !isEligibleBackgroundPreviewUrl(url)) {
    return;
  }
  return { url, permission: { origins: [url.origin + '/*'] } };
}
