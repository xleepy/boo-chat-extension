const dnsHost = /^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z](?:[a-z0-9-]{0,61}[a-z0-9])?$/;
const localDomain = /(?:^|\.)(?:localhost|local|localdomain|internal|lan|home\.arpa)$/;
const fileSuffix = /\.[^/]+\/*$/;
const rasterPath = /\.(?:apng|bmp|gif|jfif|jpe?g|png|webp)$/i;

interface BackgroundPreviewTarget {
  url: URL;
  permission: { origins: [string] };
}

export function backgroundPreviewTarget(value: unknown): BackgroundPreviewTarget | undefined {
  if (typeof value !== 'string') {
    return;
  }
  try {
    const url = new URL(value);
    if (
      url.protocol === 'https:' &&
      url.port === '' &&
      !url.username &&
      !url.password &&
      dnsHost.test(url.hostname) &&
      !localDomain.test(url.hostname) &&
      (!fileSuffix.test(url.pathname) || rasterPath.test(url.pathname))
    ) {
      return { url, permission: { origins: [url.origin + '/*'] } };
    }
  } catch {
    return;
  }
}
