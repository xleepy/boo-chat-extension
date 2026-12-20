const AVATAR_CHECK_MS = 120;
const AVATAR_TIMEOUT_MS = 5000;

function avatarUrl(image: string | undefined): string | undefined {
  if (!image) {
    return;
  }
  const url = URL.parse(image);
  if (url?.origin !== 'https://static-cdn.jtvnw.net') {
    return;
  }
  if (url.username || url.password) {
    return;
  }
  if (/^\/(?:jtv_user_pictures|user-default-pictures-uv)\//.test(url.pathname)) {
    return url.href;
  }
}

function profileAvatar(profile: Document, login: string): string | undefined {
  const username = profile.querySelector<HTMLMetaElement>(
    'meta[property="og:profile:username"]',
  )?.content;
  if (username?.toLowerCase() !== login) {
    return;
  }
  return avatarUrl(profile.querySelector<HTMLMetaElement>('meta[property="og:image"]')?.content);
}

function mountedAvatar(login: string): string | undefined {
  const images = document.querySelectorAll<HTMLImageElement>(
    `main a[href="/${CSS.escape(login)}"] img.tw-image-avatar`,
  );
  for (const image of images) {
    const url = avatarUrl(image.src);
    if (url) {
      return url;
    }
  }
  return profileAvatar(document, login);
}

async function fetchProfileAvatar(login: string, signal: AbortSignal): Promise<string | undefined> {
  try {
    const response = await fetch(location.origin + '/' + encodeURIComponent(login), {
      credentials: 'omit',
      redirect: 'error',
      referrerPolicy: 'no-referrer',
      signal,
    });
    if (!response.ok) {
      return;
    }
    const parser = new DOMParser();
    const html = await response.text();
    const profile = parser.parseFromString(html, 'text/html');
    return profileAvatar(profile, login);
  } catch {
    return undefined;
  }
}

export async function loadChannelAvatar(
  login: string,
  signal: AbortSignal,
): Promise<string | undefined> {
  if (signal.aborted) {
    return;
  }
  const avatar = mountedAvatar(login);
  if (avatar) {
    return avatar;
  }

  // Twitch keeps the original page metadata across navigation. The new profile can render
  // after the menu opens, while popout and video chat may need the profile request.
  return new Promise((resolve) => {
    const request = new AbortController();
    const cancelled = AbortSignal.any([signal, AbortSignal.timeout(AVATAR_TIMEOUT_MS)]);
    function finish(url?: string): void {
      window.clearInterval(interval);
      request.abort();
      resolve(url);
    }
    function offerAvatar(url?: string): void {
      if (url) {
        finish(url);
      }
    }
    async function checkProfile(): Promise<void> {
      const url = await fetchProfileAvatar(login, request.signal);
      offerAvatar(url);
    }
    const interval = window.setInterval(() => offerAvatar(mountedAvatar(login)), AVATAR_CHECK_MS);
    cancelled.addEventListener('abort', () => finish(), { signal: request.signal });
    void checkProfile();
  });
}
