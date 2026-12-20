import { isRecord } from '../validation';
import { requestPageData } from './page-events';
import { CHAT_ROOT } from './twitch-dom';
import { reactAncestors } from './twitch-react';

const CHAT_PAUSE = {
  request: 'twitch-7tv-lite:chat-pause',
  response: 'twitch-7tv-lite:chat-pause-result',
};

export type ChatPauseMode = 'SCROLL_ONLY' | 'MOUSEOVER' | 'ALTKEY' | 'MOUSEOVER_ALTKEY';

function parseMode(value: unknown): ChatPauseMode | undefined {
  switch (value) {
    case 'SCROLL_ONLY':
    case 'MOUSEOVER':
    case 'ALTKEY':
    case 'MOUSEOVER_ALTKEY':
      return value;
  }
}

export function readChatPause(root: Element): ChatPauseMode | undefined {
  return requestPageData(root, CHAT_PAUSE, parseMode);
}

export function changeChatPause(root: Element, value: string): ChatPauseMode | undefined {
  const mode = parseMode(value);
  if (mode) {
    return requestPageData(root, CHAT_PAUSE, parseMode, mode);
  }
}

function chatPauseProps(root: Element) {
  const messages = root.querySelector('.chat-scrollable-area__message-container');
  if (!messages) {
    return;
  }
  // The mounted instance has the current props even when React has switched fibers.
  for (const { stateNode } of reactAncestors(messages)) {
    if (!isRecord(stateNode) || !isRecord(stateNode.props)) {
      continue;
    }
    const { chatPauseSetting, setChatPauseSetting } = stateNode.props;
    const mode = parseMode(chatPauseSetting);
    if (mode && typeof setChatPauseSetting === 'function') {
      return { mode, setChatPauseSetting };
    }
  }
}

export function installTwitchChatPause(): void {
  document.addEventListener(CHAT_PAUSE.request, (event) => {
    const root = event.target;
    if (!(event instanceof CustomEvent) || !(root instanceof Element) || !root.matches(CHAT_ROOT)) {
      return;
    }
    const pause = chatPauseProps(root);
    if (!pause) {
      return;
    }
    const mode = event.detail === null ? pause.mode : parseMode(event.detail);
    if (!mode) {
      return;
    }
    if (mode !== pause.mode) {
      // Twitch updates the live chat and handles persistence and account sync.
      pause.setChatPauseSetting(mode);
    }
    root.dispatchEvent(new CustomEvent(CHAT_PAUSE.response, { detail: mode }));
  });
}
