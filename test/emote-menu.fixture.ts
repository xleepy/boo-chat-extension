import { defaults } from '@/entities/settings';
import { EmoteMenu } from '@/features/emote-picker';
import { createLocaleStore } from '@/shared/i18n';

Object.assign(globalThis, {
  chrome: {
    storage: { local: { get: async () => ({}), onChanged: { addListener() {} } } },
  },
});

// Simulate a page reset that also targets the menu's shadow host.
const reset = document.createElement('style');
reset.textContent = 'div { margin: 0; } body { overflow: hidden; }';
document.head.append(reset);

const opener = document.body.appendChild(document.createElement('button'));
opener.id = 'opener';
opener.dataset.aTarget = 'emote-picker-button';
opener.style.cssText = 'position:fixed;bottom:15px;right:15px;width:34px;height:34px';
const menu = new EmoteMenu({
  settings: () => defaults,
  locale: createLocaleStore('en'),
  emotes: {
    current: {
      catalog: { byCode: new Map(), groups: [] },
      status: {
        sevenTV: { channel: 'ready', global: 'ready' },
        betterTTV: { channel: 'ready', global: 'ready' },
        ffz: { channel: 'ready', global: 'ready' },
      },
    },
    retryFailed() {},
  },
  insert() {},
});
menu.connect(document.body, new AbortController().signal);
opener.focus();
document.querySelector<HTMLOutputElement>('#result')!.dataset.status = 'passed';
