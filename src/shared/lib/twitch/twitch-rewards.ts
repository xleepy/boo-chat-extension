import { isRecord } from '../validation';
import { requestPageData } from './page-events';
import { CHAT_ROOT, ROW, chatRoute } from './twitch-dom';
import { reactAncestors, reactProps } from './twitch-react';
import type { Fiber } from './twitch-react';

const WATCH_REWARDS = 'twitch-7tv-lite:watch-chat-rewards';
const GIANT_REWARD = {
  request: 'twitch-7tv-lite:giant-emote-reward',
  response: 'twitch-7tv-lite:giant-emote-reward-result',
};
const REWARD_NOTICE = '[data-test-selector="user-notice-line"]';
const RAW_REWARD_EVENT = 'channelpointsreward';
const GIANT_EMOTE_MARKER = 'FFZ:GE';
const RETRY_MS = 250;
const ATTACH_TIMEOUT_MS = 8_000;
const MAX_MESSAGES = 256;

interface ChatRewardSource {
  props: { channelLogin: string; rewardMap?: unknown };
  client: {
    events: {
      subscribe: (name: string, listener: (event: unknown) => void) => unknown;
    };
  };
}

function isRewardSource(value: unknown, login: string): value is ChatRewardSource {
  if (!isRecord(value) || typeof value.onChannelPointsRewardEvent !== 'function') {
    return false;
  }
  if (!isRecord(value.props) || value.props.channelLogin !== login) {
    return false;
  }
  if (!isRecord(value.client) || !isRecord(value.client.events)) {
    return false;
  }
  return typeof value.client.events.subscribe === 'function';
}

function findRewardSource(container: Fiber, login: string): ChatRewardSource | undefined {
  const pending = [container];
  for (let visited = 0; pending.length && visited < 2_000; visited++) {
    const fiber = pending.pop();
    if (!fiber) {
      break;
    }
    if (isRewardSource(fiber.stateNode, login)) {
      return fiber.stateNode;
    }
    for (let child = fiber.child; child; child = child.sibling) {
      pending.push(child);
    }
  }
}

function chatRewardSource(root: Element, login: string): ChatRewardSource | undefined {
  // The service is a sibling of the chat UI within Twitch's chat controller.
  for (const ancestor of reactAncestors(root)) {
    const props = ancestor.memoizedProps;
    if (props?.channelLogin !== login || typeof props.setChatConnectionAPI !== 'function') {
      continue;
    }
    const source = findRewardSource(ancestor, login);
    if (source) {
      return source;
    }
    if (ancestor.alternate) {
      const alternateSource = findRewardSource(ancestor.alternate, login);
      if (alternateSource) {
        return alternateSource;
      }
    }
  }
}

function giantRewardMessageId(event: unknown, source: ChatRewardSource): string | undefined {
  if (!isRecord(event) || typeof event.channel !== 'string') {
    return;
  }
  const channel = event.channel.replace(/^#/, '').toLowerCase();
  if (channel !== source.props.channelLogin) {
    return;
  }
  if (typeof event.rewardID !== 'string' || !isRecord(event.message)) {
    return;
  }
  if (typeof event.message.id !== 'string' || !event.message.id) {
    return;
  }

  const rewards = source.props.rewardMap;
  if (!isRecord(rewards) || !Object.hasOwn(rewards, event.rewardID)) {
    return;
  }
  const reward = rewards[event.rewardID];
  if (!isRecord(reward) || reward.__typename !== 'CommunityPointsCustomReward') {
    return;
  }
  const hasGiantEmoteMarker = [reward.title, reward.prompt].some(
    (text) => typeof text === 'string' && text.includes(GIANT_EMOTE_MARKER),
  );
  if (hasGiantEmoteMarker) {
    return event.message.id;
  }
}

function messageId(row: Element): string | undefined {
  for (const { message } of reactProps(row)) {
    if (isRecord(message) && typeof message.id === 'string' && message.id) {
      return message.id;
    }
  }
}

export function watchTwitchChatRewards(root: HTMLElement | undefined): void {
  (root ?? document).dispatchEvent(new Event(WATCH_REWARDS, { bubbles: true }));
}

export function isTwitchGiantEmoteReward(row: HTMLElement): boolean {
  if (!row.closest(REWARD_NOTICE)) {
    return false;
  }
  return requestPageData(row, GIANT_REWARD, (detail) => detail === true) === true;
}

export function installTwitchRewardReader(): void {
  let root: Element | undefined;
  let channelLogin: string | undefined;
  let unsubscribe: (() => void) | undefined;
  let retry = 0;
  const giantMessages = new Set<string>();

  document.addEventListener(WATCH_REWARDS, ({ target }) => {
    window.clearTimeout(retry);
    unsubscribe?.();
    unsubscribe = undefined;
    root = undefined;

    const { login } = chatRoute(location.pathname);
    if (channelLogin !== login) {
      channelLogin = login;
      giantMessages.clear();
    }
    if (!(target instanceof Element) || !target.matches(CHAT_ROOT) || !login) {
      return;
    }

    root = target;
    const deadline = Date.now() + ATTACH_TIMEOUT_MS;
    const connect = () => {
      if (!target.isConnected || chatRoute(location.pathname).login !== login) {
        return;
      }
      const source = chatRewardSource(target, login);
      if (!source) {
        if (Date.now() < deadline) {
          retry = window.setTimeout(connect, RETRY_MS);
        }
        return;
      }

      // Twitch drops the reward ID when it converts this event to a chat line.
      const stop = source.client.events.subscribe(RAW_REWARD_EVENT, (event) => {
        const id = giantRewardMessageId(event, source);
        if (!id) {
          return;
        }
        giantMessages.add(id);
        const oldest = giantMessages.values().next().value;
        if (giantMessages.size > MAX_MESSAGES && oldest) {
          giantMessages.delete(oldest);
        }
      });
      if (typeof stop === 'function') {
        unsubscribe = () => stop();
      }
    };
    connect();
  });

  document.addEventListener(GIANT_REWARD.request, ({ target }) => {
    if (!(target instanceof Element) || !root?.contains(target) || !target.matches(ROW)) {
      return;
    }
    const id = messageId(target);
    if (id && giantMessages.has(id)) {
      target.dispatchEvent(new CustomEvent(GIANT_REWARD.response, { detail: true }));
    }
  });
}
