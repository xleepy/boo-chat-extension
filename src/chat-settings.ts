import { isRecord } from './settings';
import { onTwitchPopover } from './twitch-popover';

export function installChatSettingsEntry(): void {
  onTwitchPopover(document, {
    trigger: 'button[data-a-target="chat-settings"]',
    popup: '[data-a-target="chat-settings-balloon"] .chat-settings__content',
    onOpen(content) {
      if (content.querySelector('.tcl-chat-options')) return;

      const button = document.createElement('button');
      button.type = 'button';
      button.className = 'tcl-chat-options tcl-owned';
      button.textContent = 'Twitch 7TV Lite';
      button.addEventListener('click', async event => {
        if (!event.isTrusted) return;
        try {
          const result: unknown = await chrome.runtime.sendMessage({ type: 'open-options' });
          if (isRecord(result) && result.ok === true) return;
        } catch {
          // The extension can be reloaded while the popup is open.
        }
        button.textContent = 'Не удалось открыть настройки';
      });
      content.append(button);
    },
  });
}
