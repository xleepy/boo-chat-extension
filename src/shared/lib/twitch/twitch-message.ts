import { isRecord } from '../validation';
import { requestPageData } from './page-events';
import { CHAT_ROOT, ROW } from './twitch-dom';
import { reactProps } from './twitch-react';

const MESSAGE_ID = {
  request: 'twitch-7tv-lite:message-id',
  response: 'twitch-7tv-lite:message-id-result',
};

function readId(value: unknown): string | undefined {
  if (typeof value === 'string' && value.trim()) {
    return value;
  }
}

export function reactMessageId(row: Element): string | undefined {
  for (const { message } of reactProps(row)) {
    if (isRecord(message)) {
      const id = readId(message.id);
      if (id) {
        return id;
      }
    }
  }
}

export function installTwitchMessageReader(): void {
  document.addEventListener(MESSAGE_ID.request, ({ target }) => {
    if (!(target instanceof Element) || !target.matches(ROW) || !target.closest(CHAT_ROOT)) {
      return;
    }
    const id = reactMessageId(target);
    if (id) {
      target.dispatchEvent(new CustomEvent(MESSAGE_ID.response, { detail: id }));
    }
  });
}

export function getTwitchMessageId(row: HTMLElement): string | undefined {
  return requestPageData(row, MESSAGE_ID, readId);
}
