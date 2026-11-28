import { currentLocale } from '../shared/i18n';
import { isRecord } from '../shared/validation';
import { onTwitchPopover } from '../twitch/twitch-popover';

async function openSettingsPage(): Promise<void> {
  const reply: unknown = await chrome.runtime.sendMessage({ type: 'open-options' });
  if (!isRecord(reply) || reply.ok !== true) throw new Error('Options page unavailable');
}

export function installChatSettingsEntry(openDialog?: (opener: HTMLElement) => void): void {
  onTwitchPopover(document, {
    trigger: 'button[data-a-target="chat-settings"]',
    popup: '[data-a-target="chat-settings-balloon"] .chat-settings__content',
    onOpen(content, opener) {
      if (content.querySelector('.tcl-chat-options')) return;

      const button = document.createElement('button');
      button.type = 'button';
      button.className = 'tcl-chat-options tcl-owned';
      button.lang = currentLocale.language;
      button.textContent = chrome.runtime.getManifest().name;
      if (openDialog) button.setAttribute('aria-haspopup', 'dialog');

      button.addEventListener('click', async event => {
        if (!event.isTrusted) return;
        try {
          await (openDialog ?? openSettingsPage)(opener);
        } catch {
          button.lang = currentLocale.language;
          button.textContent = currentLocale.message('settingsOpenFailed');
        }
      });
      content.append(button);
    },
  });
}
