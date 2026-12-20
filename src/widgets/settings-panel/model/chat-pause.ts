import { CHAT_ROOT, changeChatPause, readChatPause } from '@/shared/lib/twitch';
import type { ChatPauseMode } from '@/shared/lib/twitch';
import type { SettingsPanelStore } from './settings-panel-store';

export type ChatPauseFieldValue = ChatPauseMode | 'twitch-menu' | 'open-in-chat';

export function chatPauseControl(opener: Element, host: Element) {
  const chat = opener.closest(CHAT_ROOT);
  function display(mode: ChatPauseMode | undefined): ChatPauseFieldValue {
    host.toggleAttribute('data-tcl-chat-pause', Boolean(mode));
    return mode ?? 'twitch-menu';
  }
  return {
    read: () => display(chat ? readChatPause(chat) : undefined),
    change: (value: string) => display(chat ? changeChatPause(chat, value) : undefined),
    restoreMenu: () => display(undefined),
  };
}

export type ChatPauseControl = ReturnType<typeof chatPauseControl>;

export function watchChatPause(
  pause: ChatPauseControl,
  store: SettingsPanelStore,
  signal: AbortSignal,
): void {
  let timer = 0;
  function refresh(): void {
    const chatPause = pause.read();
    if (chatPause !== store.getState().chatPause) {
      store.setState({ chatPause });
    }
    // Twitch can roll back the mode after a failed account update.
    if (chatPause !== 'twitch-menu') {
      timer = window.setTimeout(refresh, 1000);
    }
  }

  const unsubscribe = store.subscribe(({ tab }, previous) => {
    if (tab === previous.tab) {
      return;
    }
    window.clearTimeout(timer);
    if (tab === 'chat') {
      refresh();
    }
  });
  signal.addEventListener(
    'abort',
    () => {
      unsubscribe();
      window.clearTimeout(timer);
    },
    { once: true },
  );
}
