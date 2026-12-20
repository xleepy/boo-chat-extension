import { createRoot } from 'react-dom/client';
import type { Root } from 'react-dom/client';
import type { LocaleStore } from '@/shared/i18n';
import { onTwitchPopover } from '@/shared/lib/twitch';
import { I18nProvider } from '@/shared/ui/i18n';
import { chatPauseControl } from '../model/chat-pause';
import { ChatSettingsButton } from '../ui/chat-settings-button';
import { openSettingsDialog } from './settings-dialog';

export function installChatSettingsEntry(locale: LocaleStore): void {
  const entries = new WeakMap<HTMLElement, { host: HTMLElement; root: Root }>();

  function mountEntry(content: HTMLElement) {
    const host = document.createElement('div');
    host.className = 'tcl-chat-options-host tcl-owned';
    const root = createRoot(host);
    content.append(host);
    const observer = new MutationObserver(() => {
      if (host.isConnected && host.parentElement === content) {
        return;
      }
      observer.disconnect();
      entries.delete(content);
      root.unmount();
      host.remove();
    });
    observer.observe(document.body, { childList: true, subtree: true });
    return { host, root };
  }

  onTwitchPopover(document, {
    trigger: 'button[data-a-target="chat-settings"]',
    popup: '[data-a-target="chat-settings-balloon"] .chat-settings__content',
    onOpen(content, opener) {
      // Twitch can retain the menu while replacing the chat and its opener.
      const { host, root } = entries.getOrInsertComputed(content, mountEntry);
      const pause = chatPauseControl(opener, host);
      pause.read();
      root.render(
        <I18nProvider store={locale}>
          <ChatSettingsButton openDialog={() => openSettingsDialog(opener, locale, pause)} />
        </I18nProvider>,
      );
    },
  });
}
