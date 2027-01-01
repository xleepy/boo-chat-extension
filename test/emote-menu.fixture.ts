import type { Emote, EmoteCatalogSnapshot } from '@/entities/emote';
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
const emote: Emote = {
  code: 'Fixture',
  id: '1',
  provider: 'sevenTV',
  page: '',
  image: 'data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7',
  width: 28,
  height: 28,
  listed: true,
  overlay: false,
};
let current: EmoteCatalogSnapshot = {
  catalog: {
    byCode: new Map([[emote.code, emote]]),
    groups: [{ id: 'sevenTV-channel', provider: 'sevenTV', scope: 'channel', emotes: [emote] }],
  },
  status: {
    sevenTV: { channel: 'ready', global: 'ready' },
    betterTTV: { channel: 'ready', global: 'ready' },
    ffz: { channel: 'ready', global: 'ready' },
  },
};
const locale = createLocaleStore('en');
const menu = new EmoteMenu({
  settings: () => defaults,
  locale,
  emotes: {
    get current() {
      return current;
    },
    retryFailed() {},
  },
  prepareInsertion: () => () => {},
});
menu.connect(document.body, new AbortController().signal);
Object.assign(globalThis, {
  menuFixture: {
    clearCatalog() {
      current = { ...current, catalog: { byCode: new Map(), groups: [] } };
      menu.refresh();
    },
    setLanguage: locale.getState().setLanguage,
    catalogLabel: () => locale.getState().locale.message('emoteSets'),
  },
});
opener.focus();
document.querySelector<HTMLOutputElement>('#result')!.dataset.status = 'passed';
