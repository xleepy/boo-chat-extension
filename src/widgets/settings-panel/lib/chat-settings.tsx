import { createRoot } from 'react-dom/client';
import { getCurrentLocale } from '@/shared/i18n';
import { onTwitchPopover } from '@/shared/lib/twitch';
import { ChatSettingsButton } from '../ui/chat-settings-button';

export function installChatSettingsEntry(): void {
  onTwitchPopover(document, {
    trigger: 'button[data-a-target="chat-settings"]',
    popup: '[data-a-target="chat-settings-balloon"] .chat-settings__content',
    onOpen(content, opener) {
      if (content.querySelector('.tcl-chat-options-host')) return;

      const host = document.createElement('div');
      host.className = 'tcl-chat-options-host tcl-owned';
      const root = createRoot(host);
      content.append(host);
      root.render(<ChatSettingsButton opener={opener} language={getCurrentLocale().language} />);

      const observer = new MutationObserver(() => {
        if (host.isConnected) return;
        root.unmount();
        observer.disconnect();
      });
      observer.observe(document.body, { childList: true, subtree: true });
    },
  });
}
