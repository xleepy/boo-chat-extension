const AVATAR_CHECK_MS = 120;
const AVATAR_TIMEOUT_MS = 5000;

function avatarUrl(image: string | undefined): string | undefined {
  if (!image) return;
  try {
    const url = new URL(image);
    const isAvatar =
      url.origin === 'https://static-cdn.jtvnw.net' &&
      !url.username &&
      !url.password &&
      /^\/(?:jtv_user_pictures|user-default-pictures-uv)\//.test(url.pathname);
    return isAvatar ? url.href : undefined;
  } catch {
    return undefined;
  }
}

function profileAvatar(profile: Document, login: string): string | undefined {
  const username = profile.querySelector<HTMLMetaElement>(
    'meta[property="og:profile:username"]',
  )?.content;
  if (username?.toLowerCase() !== login) return;
  return avatarUrl(profile.querySelector<HTMLMetaElement>('meta[property="og:image"]')?.content);
}

function mountedAvatar(login: string): string | undefined {
  const images = document.querySelectorAll<HTMLImageElement>(
    `main a[href="/${CSS.escape(login)}"] img.tw-image-avatar`,
  );
  for (const image of images) {
    const url = avatarUrl(image.src);
    if (url) return url;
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
    const profile = new DOMParser().parseFromString(await response.text(), 'text/html');
    return profileAvatar(profile, login);
  } catch {
    return undefined;
  }
}

export async function loadChannelAvatar(
  login: string,
  signal: AbortSignal,
): Promise<string | undefined> {
  if (signal.aborted) return;
  const avatar = mountedAvatar(login);
  if (avatar) return avatar;

  // Twitch keeps the original page metadata across navigation. The new profile can render
  // after the menu opens, while popout and video chat may need the profile request.
  return new Promise((resolve) => {
    const request = new AbortController();
    function finish(url?: string): void {
      if (request.signal.aborted) return;
      window.clearInterval(interval);
      window.clearTimeout(timeout);
      signal.removeEventListener('abort', abort);
      request.abort();
      resolve(url);
    }
    const abort = () => finish();
    const interval = window.setInterval(() => {
      const mounted = mountedAvatar(login);
      if (mounted) finish(mounted);
    }, AVATAR_CHECK_MS);
    const timeout = window.setTimeout(abort, AVATAR_TIMEOUT_MS);
    signal.addEventListener('abort', abort, { once: true });
    void fetchProfileAvatar(login, request.signal).then((url) => {
      if (url) finish(url);
    });
  });
}
