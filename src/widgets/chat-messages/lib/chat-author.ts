import { ROW } from '@/shared/lib/twitch';

export const USERNAME = '.chat-author__display-name, [data-a-target="chat-message-username"]';

export function chatAuthorColor(chat: HTMLElement, login: string): string {
  const user = `[data-a-user="${CSS.escape(login)}" i]`;
  const name =
    chat.querySelector<HTMLElement>(`:is(${USERNAME})${user}`) ??
    chat.querySelector(`:is(${ROW})${user}`)?.querySelector<HTMLElement>(USERNAME);
  if (!name) {
    return '';
  }
  return getComputedStyle(name).color;
}
