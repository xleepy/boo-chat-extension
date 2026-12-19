import { createEmoteCatalog } from '@/entities/emote';
import type { Emote } from '@/entities/emote';
import { defaults } from '@/entities/settings';
import { createLocaleStore } from '@/shared/i18n';
import { EmoteComposer } from '@/widgets/chat-composer';

type RecordedEmote = Pick<Emote, 'provider' | 'id' | 'code'>;

const identity: RecordedEmote = {
  provider: 'sevenTV',
  id: '100000000000000000000001',
  code: 'FixtureWave',
};
const emote: Emote = {
  ...identity,
  page: '',
  image: 'data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7',
  width: 28,
  height: 28,
  listed: true,
  overlay: false,
};

const saved = {
  ...emote,
  id: '100000000000000000000002',
  code: 'SharedCode',
  image:
    'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAAAXNSR0IArs4c6QAAAARnQU1BAACxjwv8YQUAAAAJcEhZcwAADsMAAA7DAcdvqGQAAAANSURBVBhXY2BoYPgPAAKEAYDVwPBdAAAAAElFTkSuQmCC',
};
const alias = { ...saved, code: 'ChannelAlias' };
const unavailable = { ...emote, id: '100000000000000000000003', code: 'NoAlias' };
const ffz: Emote = { ...emote, provider: 'ffz', id: '739826', code: 'fallDamage' };
const winner: Emote = {
  ...saved,
  provider: 'betterTTV',
  id: '200000000000000000000002',
  image:
    'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAAAXNSR0IArs4c6QAAAARnQU1BAACxjwv8YQUAAAAJcEhZcwAADsMAAA7DAcdvqGQAAAANSURBVBhXY/jPwPAfAAUAAf+mXJtdAAAAAElFTkSuQmCC',
};
const settings = { ...defaults, autocomplete: true, insertOnRightClick: true };
const catalog = createEmoteCatalog(
  undefined,
  {
    sevenTV: { channel: { emotes: [alias] }, global: { emotes: [emote, saved, unavailable] } },
    ffz: { channel: { emotes: [ffz] }, global: { emotes: [] } },
    betterTTV: {
      channel: {
        emotes: [winner, { ...winner, id: '200000000000000000000003', code: unavailable.code }],
      },
      global: { emotes: [] },
    },
  },
  settings,
);

const history: RecordedEmote[] = [];
Object.assign(globalThis, {
  chrome: {
    storage: {
      local: {
        get: async () => ({ recentEmotes: { sevenTV: [saved, unavailable] } }),
        onChanged: { addListener() {} },
      },
    },
    runtime: {
      async sendMessage(message: { type: string; emote: RecordedEmote }) {
        if (message.type === 'record-recent-emote') {
          history.push(message.emote);
        }
        return { ok: true };
      },
    },
  },
});

const root = document.body.appendChild(document.createElement('div'));
root.className = 'chat-input';
const editor = root.appendChild(document.createElement('textarea'));
editor.dataset.aTarget = 'chat-input';
const opener = root.appendChild(document.createElement('button'));
opener.type = 'button';
opener.dataset.aTarget = 'emote-picker-button';
opener.textContent = 'Emotes';

const row = root.appendChild(document.createElement('div'));
row.dataset.aTarget = 'chat-line-message';
const image = row.appendChild(new Image(emote.width, emote.height));
image.id = 'chat-emote';
image.className = 'tcl-emote-image';
image.dataset.tclCode = emote.code;
image.src = emote.image;

const composer = new EmoteComposer({
  settings: () => settings,
  locale: createLocaleStore('en'),
  emotes: {
    current: {
      catalog,
      status: {
        sevenTV: { channel: 'ready', global: 'ready' },
        betterTTV: { channel: 'ready', global: 'ready' },
        ffz: { channel: 'ready', global: 'ready' },
      },
    },
    retryFailed() {},
  },
});
composer.mount(root);

Object.assign(globalThis, {
  recentEmotesFixture: {
    identity,
    alias,
    winner,
    resolveCode(code: string) {
      return catalog.byCode.get(code);
    },
    reset() {
      history.length = 0;
      editor.value = '';
      editor.focus();
      editor.setSelectionRange(0, 0);
      composer.refresh();
    },
    read() {
      return { draft: editor.value, history };
    },
  },
});
