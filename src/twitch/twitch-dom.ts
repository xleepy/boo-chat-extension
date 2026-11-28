export const CHAT_ROOT = [
  '[data-test-selector="chat-room-component-layout"]', '.chat-room', '.video-chat', '.qa-vod-chat', '.va-vod-chat',
].join(', ');
export const ROW = [
  '[data-a-target="chat-line-message"]', '.chat-line__message', '.video-chat__message', '.vod-message',
  '.pinned-chat__message', '.thread-message__message',
].join(', ');
export const EDITOR = '[data-a-target="chat-input"]';
export const BODY = '[data-a-target="chat-line-message-body"], .video-chat__message-body';
export const TEXT = '[data-a-target="chat-message-text"], .text-fragment';
export const NATIVE_EMOTE = 'img.chat-line__message--emote, img[data-a-target="emote-name"]';
export const NATIVE_GIF = 'img[class*="gifImage"], img[src*=".giphy.com/"]';
export const NOTICE = '.chat-line__message--deleted-notice, [data-a-target="chat-message-deleted"]';
export const CHANNEL_REQUEST = 'twitch-7tv-lite:channel';
export const CHANNEL_RESPONSE = 'twitch-7tv-lite:channel-data';

const excludedRoutes = new Set([
  'bits', 'dashboard', 'directory', 'downloads', 'drops', 'friends', 'inventory', 'login', 'messages', 'moderator',
  'payments', 'prime', 'search', 'settings', 'signup', 'subscriptions', 'turbo', 'videos', 'wallet',
]);

export interface ChatRoute {
  key: string;
  login?: string;
  videoId?: string;
}

export interface ChatChannel {
  id: string;
  login: string;
}

export function chatRoute(pathname: string): ChatRoute {
  const [first, second, third] = pathname.toLowerCase().split('/').filter(Boolean);
  if (first === 'videos' && /^\d+$/.test(second ?? '')) return { key: `video:${second}`, videoId: second };

  const embedded = first === 'popout' || first === 'embed';
  const login = embedded ? (third === 'chat' ? second : undefined) : first;
  if (login && /^[a-z0-9_]{1,25}$/.test(login) && !excludedRoutes.has(login)) {
    return { key: login, login };
  }
  return { key: '' };
}

export function getChatChannel(root: Element, route: ChatRoute): ChatChannel | undefined {
  if (!route.key) return;

  let response: ChatChannel | undefined;
  const onResponse = (event: Event) => {
    const value = (event as CustomEvent<Partial<ChatChannel>>).detail;
    if (!value || typeof value.id !== 'string' || !/^\d{1,20}$/.test(value.id)) return;
    if (typeof value.login !== 'string' || !/^[a-z0-9_]{1,25}$/.test(value.login)) return;
    if (route.login && route.login !== value.login) return;
    response = { id: value.id, login: value.login };
  };
  root.addEventListener(CHANNEL_RESPONSE, onResponse, { once: true });
  root.dispatchEvent(new Event(CHANNEL_REQUEST, { bubbles: true }));
  root.removeEventListener(CHANNEL_RESPONSE, onResponse);
  return response;
}
