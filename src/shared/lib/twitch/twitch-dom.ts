import { isRecord, isTwitchChannelId } from '../validation';
import { requestPageData } from './page-events';

const PINNED_ROW = '.pinned-chat__message';

export const CHAT_ROOT = [
  '[data-test-selector="chat-room-component-layout"]',
  '.chat-room',
  '.video-chat',
  '.qa-vod-chat',
  '.va-vod-chat',
].join(', ');
export const ROW = [
  '[data-a-target="chat-line-message"]',
  '.chat-line__message',
  '.video-chat__message',
  '.vod-message',
  PINNED_ROW,
  '.thread-message__message',
].join(', ');
export const PINNED_MESSAGE = [PINNED_ROW, '.pinned-chat__highlight-card'].join(', ');
// Twitch controls can share a parent with messages and Boo UI, but cannot be inside either.
const NON_CONTROLS = `:is(${ROW}, .tcl-owned)`;
const CHAT_CONTROL = `:not(${NON_CONTROLS}, ${NON_CONTROLS} *)`;
export const EDITOR = '[data-a-target="chat-input"]' + CHAT_CONTROL;
export const POINTS_SUMMARY = '[data-test-selector="community-points-summary"]' + CHAT_CONTROL;
const controlSelectors = new Map([
  ['data-a-target', EDITOR],
  ['data-test-selector', POINTS_SUMMARY],
]);
export const CHAT_CONTROL_ATTRIBUTES = [...controlSelectors.keys()];
export const BODY = '[data-a-target="chat-line-message-body"], .video-chat__message-body';
export const TEXT = '[data-a-target="chat-message-text"], .text-fragment';
export const NATIVE_EMOTE = 'img.chat-line__message--emote, img[data-a-target="emote-name"]';
export const NATIVE_GIF = 'img[class*="gifImage"], img[src*=".giphy.com/"]';
export const NOTICE = '.chat-line__message--deleted-notice, [data-a-target="chat-message-deleted"]';
export const CHANNEL_REQUEST = 'twitch-7tv-lite:channel';
export const CHANNEL_RESPONSE = 'twitch-7tv-lite:channel-data';

// A chat can contain multiple inputs, each with its own picker and native suggestions.
export function chatInputScope(element: Element, root: HTMLElement): HTMLElement | undefined {
  const scope = element.closest<HTMLElement>('.chat-input');
  return scope && root.contains(scope) ? scope : undefined;
}

// Each mutation describes an earlier edit. Only inspect controls still in this chat.
export function chatControlCandidates(
  root: HTMLElement,
  records: readonly MutationRecord[],
): HTMLElement[] {
  const candidates = new Set<HTMLElement>();
  for (const { attributeName, target, addedNodes } of records) {
    const selector = attributeName && controlSelectors.get(attributeName);
    if (
      selector &&
      target instanceof HTMLElement &&
      root.contains(target) &&
      target.matches(selector)
    ) {
      candidates.add(target);
    }
    for (const node of addedNodes) {
      if (node instanceof HTMLElement && root.contains(node) && node.matches(CHAT_CONTROL)) {
        candidates.add(node);
      }
    }
  }
  return [...candidates];
}

const excludedRoutes = new Set([
  'bits',
  'dashboard',
  'directory',
  'downloads',
  'drops',
  'friends',
  'inventory',
  'login',
  'messages',
  'moderator',
  'payments',
  'prime',
  'search',
  'settings',
  'signup',
  'subscriptions',
  'turbo',
  'videos',
  'wallet',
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

function isChannelLogin(login: unknown): login is string {
  return typeof login === 'string' && /^[a-z0-9_]{1,25}$/.test(login);
}

export function chatRoute(pathname: string): ChatRoute {
  const [first, second, third] = pathname.toLowerCase().split('/').filter(Boolean);
  if (first === 'videos' && /^\d+$/.test(second ?? '')) {
    return { key: `video:${second}`, videoId: second };
  }

  let login = first;
  if (first === 'popout' || first === 'embed') {
    if (third !== 'chat') {
      return { key: '' };
    }
    login = second;
  }
  if (!isChannelLogin(login) || excludedRoutes.has(login)) {
    return { key: '' };
  }
  return { key: login, login };
}

export function getChatChannel(root: Element, route: ChatRoute): ChatChannel | undefined {
  if (!route.key) {
    return;
  }

  return requestPageData(
    root,
    { request: CHANNEL_REQUEST, response: CHANNEL_RESPONSE },
    (value) => {
      if (!isRecord(value)) {
        return;
      }
      if (!isTwitchChannelId(value.id)) {
        return;
      }
      if (!isChannelLogin(value.login)) {
        return;
      }
      if (route.login && route.login !== value.login) {
        return;
      }
      return { id: value.id, login: value.login };
    },
  );
}
