import { openSettingsDialog } from './settings-dialog';
import { onTwitchPopover } from '../twitch/twitch-popover';

export function installChatSettingsEntry(): void {
  onTwitchPopover(document, {
    trigger: 'button[data-a-target="chat-settings"]',
    popup: '[data-a-target="chat-settings-balloon"] .chat-settings__content',
    onOpen(content, opener) {
      if (content.querySelector('.tcl-chat-options')) return;

      const button = document.createElement('button');
      button.type = 'button';
      button.className = 'tcl-chat-options tcl-owned';
      button.textContent = 'Twitch 7TV Lite';
      button.setAttribute('aria-haspopup', 'dialog');
      button.addEventListener('click', event => {
        if (!event.isTrusted) return;
        try {
          openSettingsDialog(opener);
        } catch {
          button.textContent = 'Не удалось открыть настройки';
        }
      });
      content.append(button);
    },
  });
}
