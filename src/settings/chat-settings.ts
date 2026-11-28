import { interfaceLanguage, message } from '../shared/i18n';
import { html, render } from 'lit';
import { openSettingsDialog } from './settings-dialog';
import { onTwitchPopover } from '../twitch/twitch-popover';

export function installChatSettingsEntry(): void {
  onTwitchPopover(document, {
    trigger: 'button[data-a-target="chat-settings"]',
    popup: '[data-a-target="chat-settings-balloon"] .chat-settings__content',
    onOpen(content, opener) {
      if (content.querySelector('.tcl-chat-options')) return;

      const host = document.createElement('div');
      host.className = 'tcl-owned';
      host.lang = interfaceLanguage;
      host.style.display = 'contents';
      let label = chrome.runtime.getManifest().name;

      function refresh(): void {
        render(html`<button type="button" class="tcl-chat-options" aria-haspopup="dialog" @click=${open}>${label}</button>`, host);
      }

      function open(event: MouseEvent): void {
        if (!event.isTrusted) return;
        try {
          openSettingsDialog(opener);
        } catch {
          label = message('settingsOpenFailed');
          refresh();
        }
      }

      refresh();
      content.append(host);
    },
  });
}
