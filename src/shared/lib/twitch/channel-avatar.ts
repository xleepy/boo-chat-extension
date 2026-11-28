import { chatRoute, getChatChannel } from './twitch-dom';

function profileAvatar(profile: Document, login: string): string | undefined {
  const username = profile.querySelector<HTMLMetaElement>(
    'meta[property="og:profile:username"]',
  )?.content;
  if (username?.toLowerCase() !== login) {
    return;
  }

  const image = profile.querySelector<HTMLMetaElement>('meta[property="og:image"]')?.content;
  if (!image) {
    return;
  }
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

export async function loadChannelAvatar(
  root: HTMLElement,
  signal: AbortSignal,
): Promise<string | undefined> {
  const route = chatRoute(location.pathname);
  const login = route.login ?? getChatChannel(root, route)?.login;
  if (!login) {
    return;
  }

  const mountedAvatar = profileAvatar(document, login);
  if (mountedAvatar) {
    return mountedAvatar;
  }

  // Popout and video chat can have no profile metadata for the broadcaster.
  try {
    const response = await fetch(location.origin + '/' + login, {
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
