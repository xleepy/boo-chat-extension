import { CHANNEL_REQUEST, CHANNEL_RESPONSE, CHAT_ROOT, chatRoute } from '@/shared/lib/twitch';
import type { ChatChannel, ChatRoute } from '@/shared/lib/twitch';
import { installTwitchDraftEmotes, installTwitchEmoteReader } from '@/shared/lib/twitch';
import { installTwitchChatPause, installTwitchRewardReader } from '@/shared/lib/twitch';
import { installTwitchMessageReader, reactProps } from '@/shared/lib/twitch';
import { isTwitchChannelId } from '@/shared/lib/validation';

interface VideoProps {
  data?: { video?: { id?: unknown; owner?: { id?: unknown; login?: unknown } } };
}

function numericId(value: unknown): string | undefined {
  const id = typeof value === 'number' ? String(value) : value;
  return isTwitchChannelId(id) ? id : undefined;
}

// Expose only the broadcaster's public ID and login from the mounted chat.
function findChannel(root: Element, route: ChatRoute): ChatChannel | undefined {
  for (const props of reactProps(root)) {
    if (route.videoId) {
      const video = (props as VideoProps).data?.video;
      const id = numericId(video?.owner?.id);
      const login = video?.owner?.login;
      if (!id || typeof login !== 'string') {
        continue;
      }
      if (numericId(video?.id) !== route.videoId) {
        continue;
      }
      return { id, login: login.toLowerCase() };
    }

    const id = numericId(props.channelID);
    const channelLogin = props.channelLogin;
    if (!id || typeof channelLogin !== 'string') {
      continue;
    }
    const login = channelLogin.toLowerCase();
    if (login === route.login) {
      return { id, login };
    }
  }
}

document.addEventListener(CHANNEL_REQUEST, (event) => {
  const root = event.target;
  if (!(root instanceof Element) || !root.matches(CHAT_ROOT)) {
    return;
  }

  const channel = findChannel(root, chatRoute(location.pathname));
  if (channel) {
    root.dispatchEvent(new CustomEvent(CHANNEL_RESPONSE, { detail: channel }));
  }
});

installTwitchEmoteReader();
installTwitchDraftEmotes();
installTwitchMessageReader();
installTwitchRewardReader();
installTwitchChatPause();
