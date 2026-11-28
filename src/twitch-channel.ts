import { CHANNEL_REQUEST, CHANNEL_RESPONSE, CHAT_ROOT, chatRoute } from './twitch-dom';
import type { ChatChannel, ChatRoute } from './twitch-dom';

interface Fiber {
  return?: Fiber;
  memoizedProps?: Record<string, unknown>;
}

interface VideoProps {
  data?: { video?: { id?: unknown; owner?: { id?: unknown; login?: unknown } } };
}

function numericId(value: unknown): string | undefined {
  if (typeof value !== 'number' && typeof value !== 'string') return;
  const id = String(value);
  return /^\d{1,20}$/.test(id) ? id : undefined;
}

// This is the only code running in Twitch's world. It reads the broadcaster's
// public channel identity from the mounted chat and returns those two fields.
function findChannel(root: Element, route: ChatRoute): ChatChannel | undefined {
  const fiberKey = Object.keys(root).find(key => key.startsWith('__reactFiber$'));
  if (!fiberKey) return;

  let fiber: Fiber | undefined = (root as unknown as Record<string, Fiber>)[fiberKey];
  for (let depth = 0; fiber && depth < 50; depth++, fiber = fiber.return) {
    const props = fiber.memoizedProps;
    if (!props) continue;

    if (route.videoId) {
      const video = (props as VideoProps).data?.video;
      const id = numericId(video?.owner?.id);
      const login = video?.owner?.login;
      if (id && typeof login === 'string' && numericId(video?.id) === route.videoId) {
        return { id, login: login.toLowerCase() };
      }
      continue;
    }

    const id = numericId(props.channelID);
    const login = props.channelLogin;
    if (id && typeof login === 'string' && login.toLowerCase() === route.login) {
      return { id, login: login.toLowerCase() };
    }
  }
}

document.addEventListener(CHANNEL_REQUEST, event => {
  const root = event.target;
  if (!(root instanceof Element) || !root.matches(CHAT_ROOT)) return;

  const channel = findChannel(root, chatRoute(location.pathname));
  if (channel) root.dispatchEvent(new CustomEvent(CHANNEL_RESPONSE, { detail: channel }));
});
