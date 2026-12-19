import { createRoot } from 'react-dom/client';
import type { LocaleStore } from '@/shared/i18n';
import { onTwitchPopover } from '@/shared/lib/twitch';
import { I18nProvider } from '@/shared/ui/i18n';
import { ChatSettingsButton } from '../ui/chat-settings-button';
import { openSettingsDialog } from './settings-dialog';

export function installChatSettingsEntry(locale: LocaleStore): void {
  onTwitchPopover(document, {
    trigger: 'button[data-a-target="chat-settings"]',
    popup: '[data-a-target="chat-settings-balloon"] .chat-settings__content',
    onOpen(content, opener) {
      if (content.querySelector('.tcl-chat-options-host')) {
        return;
      }

      const host = document.createElement('div');
      host.className = 'tcl-chat-options-host tcl-owned';
      const root = createRoot(host);
      content.append(host);
      root.render(
        <I18nProvider store={locale}>
          <ChatSettingsButton openDialog={() => openSettingsDialog(opener, locale)} />
        </I18nProvider>,
      );

      const observer = new MutationObserver(() => {
        if (host.isConnected) {
          return;
        }
        observer.disconnect();
        root.unmount();
        host.remove();
      });
      observer.observe(document.body, { childList: true, subtree: true });
    },
  });
}
