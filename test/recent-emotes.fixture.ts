import { createEmoteCatalog, emoteImage, largeEmoteImage } from '@/entities/emote';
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
const hidden = { ...ffz, id: '9', code: 'ZrehplaR', hidden: true };
const giant = {
  ...emote,
  id: '100000000000000000000004',
  code: 'MegaWave',
  image: 'https://cdn.7tv.app/emote/100000000000000000000004/2x.webp',
};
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
    sevenTV: {
      channel: { emotes: [alias, giant] },
      global: { emotes: [emote, saved, unavailable] },
    },
    ffz: { channel: { emotes: [ffz, hidden] }, global: { emotes: [] } },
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
function chatImage(id: string, image: HTMLImageElement): HTMLImageElement {
  image.id = id;
  return row.appendChild(image);
}
const image = chatImage('chat-emote', emoteImage(emote, true));
chatImage(
  'giant-emote',
  largeEmoteImage(giant, true, () => {}),
);
const foreign = chatImage('foreign-emote', new Image(28, 28));
foreign.className = 'tcl-emote-image';
foreign.dataset.tclCode = giant.code;
foreign.src = 'https://cdn.7tv.app/emote/100000000000000000000005/4x.webp';
chatImage('hidden-emote', emoteImage(hidden, true));
chatImage('stale-emote', emoteImage({ ...giant, id: '100000000000000000000005' }, true));
const changed = chatImage('changed-source', emoteImage(giant, true));
changed.src = foreign.src;
const overlay = { ...emote, overlay: true };
const layer = chatImage('overlay-emote', emoteImage(overlay, true));
layer.classList.add('tcl-emote-layer');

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

// Twitch reads the selection from selectionchange before handling beforeinput.
document.addEventListener('selectionchange', () => {
  const active = document.activeElement;
  if (active instanceof HTMLElement && active.hasAttribute('data-slate-editor')) {
    active.dataset.selected = getSelection()?.toString() ?? '';
  }
});

function addSlateText(input: HTMLElement, value: string): Text {
  const text = input.appendChild(document.createElement('span'));
  text.dataset.slateNode = 'text';
  const leaf = text.appendChild(document.createElement('span'));
  if (value) {
    leaf.dataset.slateString = 'true';
  } else {
    leaf.dataset.slateZeroWidth = 'n';
  }
  const node = leaf.appendChild(document.createTextNode(value || '\uFEFF'));
  if (!value) {
    leaf.append(document.createElement('br'));
  }
  return node;
}

function wrapSlateLines(input: HTMLElement, kind: 'div' | 'p'): void {
  for (const child of Array.from(input.children)) {
    const line = document.createElement(kind);
    line.dataset.slateNode = 'element';
    child.before(line);
    line.append(child);
  }
}

Object.assign(globalThis, {
  recentEmotesFixture: {
    identity,
    alias,
    winner,
    resolveCode(code: string) {
      return catalog.byCode.get(code);
    },
    reset(text = '', start = 0) {
      history.length = 0;
      editor.value = text;
      editor.focus();
      editor.setSelectionRange(start, text.length);
      composer.refresh();
    },
    rebuildSuggestions() {
      root.querySelector('.tcl-composer')!.remove();
      composer.syncEditor([]);
    },
    addSecondComposer(disabled = true) {
      editor.blur();
      opener.id = 'original-picker';
      const box = document.createElement('div');
      box.className = 'chat-input';
      const input = box.appendChild(document.createElement('textarea'));
      input.dataset.aTarget = 'chat-input';
      input.value = 'second';
      input.disabled = disabled;
      const button = box.appendChild(document.createElement('button'));
      button.dataset.aTarget = 'emote-picker-button';
      button.id = 'second-picker';
      button.textContent = 'Emotes';
      root.prepend(box);
      composer.syncEditor([box]);
      input.disabled = false;
    },
    moveEditor() {
      const hidden = document.createElement('textarea');
      hidden.dataset.aTarget = 'chat-input';
      hidden.hidden = true;
      const box = document.createElement('div');
      editor.before(hidden, box);
      box.append(editor);
      composer.syncEditor([box]);
      hidden.remove();
    },
    focusSlate({
      prefix,
      afterEmote,
      selectFrom,
      previousLeaf,
      backward,
    }: {
      prefix: string;
      afterEmote?: boolean;
      selectFrom?: number;
      previousLeaf?: string;
      backward?: boolean;
    }) {
      const input = document.createElement('div');
      input.dataset.aTarget = 'chat-input';
      input.dataset.slateEditor = 'true';
      input.contentEditable = 'true';
      input.style.whiteSpace = 'pre-wrap';
      if (afterEmote) {
        const preview = input.appendChild(document.createElement('span'));
        preview.dataset.aTarget = 'wysiwyg-chat-input-emote';
        preview.contentEditable = 'false';
        preview.appendChild(document.createElement('img')).alt = emote.code;
        addSlateText(preview, '');
        preview.appendChild(document.createElement('p')).textContent = emote.code;
      }
      if (previousLeaf) {
        addSlateText(input, previousLeaf);
      }
      const caret = addSlateText(input, prefix);
      input.addEventListener('blur', () => delete input.dataset.selected);
      input.addEventListener('beforeinput', (event) => {
        event.preventDefault();
        input.dataset.selectedAtInsertion = input.dataset.selected ?? '';
        const ranges = event.getTargetRanges();
        const [range] = ranges;
        const leaves = input.querySelectorAll('[data-slate-string], [data-slate-zero-width]');
        const current = leaves[leaves.length - 1]?.firstChild;
        if (
          ranges.length === 1 &&
          range.startContainer === current &&
          range.endContainer === current
        ) {
          input.dataset.start = String(range.startOffset);
          input.dataset.end = String(range.endOffset);
          input.dataset.insertion = event.data ?? '';
        }
      });
      editor.replaceWith(input);
      composer.mount(root);
      input.focus();
      const start = selectFrom ?? caret.length;
      const anchor = backward ? caret.length : start;
      const focus = backward ? start : caret.length;
      getSelection()?.setBaseAndExtent(caret, anchor, caret, focus);
    },
    focusEditable() {
      const input = document.createElement('div');
      input.dataset.aTarget = 'chat-input';
      input.contentEditable = 'true';
      input.style.whiteSpace = 'pre-wrap';
      const text = input.appendChild(document.createTextNode('old draft'));
      editor.replaceWith(input);
      composer.mount(root);
      input.focus();
      getSelection()?.setBaseAndExtent(text, 9, text, 4);
    },
    finishEditable() {
      root.querySelector('[contenteditable]')!.replaceWith(editor);
      composer.mount(root);
    },
    updateSlateLeaf(value: string) {
      const input = root.querySelector('[data-slate-editor]')!;
      const text = input.lastElementChild?.firstElementChild?.firstChild;
      if (!(text instanceof Text)) {
        throw new Error('Missing Slate leaf');
      }
      text.data = value;
    },
    splitSlateLines(kind: 'br' | 'div' | 'p' | 'marker' | 'explicit') {
      const input = root.querySelector<HTMLElement>('[data-slate-editor]')!;
      const last = input.lastElementChild!;
      switch (kind) {
        case 'marker':
          addSlateText(input, '');
          last.before(input.lastElementChild!);
          return;
        case 'div':
        case 'p':
          return wrapSlateLines(input, kind);
        case 'explicit':
          input.querySelector('[data-slate-string]')!.textContent = 'old';
          break;
      }
      last.before(document.createElement('br'));
    },
    replaceSlateText(value: string) {
      const input = root.querySelector<HTMLElement>('[data-slate-editor]')!;
      input.replaceChildren();
      addSlateText(input, value);
    },
    takeSlateInsertion() {
      const input = root.querySelector<HTMLElement>('[data-slate-editor]')!;
      input.replaceWith(editor);
      composer.mount(root);
      return {
        text: input.dataset.insertion,
        selected: input.dataset.selectedAtInsertion,
        start: Number(input.dataset.start),
        end: Number(input.dataset.end),
      };
    },
    replaceEditableSelection(slate: boolean, boundary?: 'br' | 'block' | 'inline') {
      const input = document.createElement('div');
      input.dataset.aTarget = 'chat-input';
      input.contentEditable = 'true';
      let line: HTMLElement = input;
      let original = 'helloWorld';
      if (boundary) {
        input.append('hello');
        original = 'World';
        if (boundary === 'br') {
          input.append(document.createElement('br'));
        } else if (boundary === 'block') {
          line = input.appendChild(document.createElement('div'));
        } else {
          line = input.appendChild(document.createElement('span'));
        }
      }
      const text = line.appendChild(document.createTextNode(original));
      let insertion: { text: string | null; start: number; end: number } | undefined;
      if (slate) {
        input.dataset.slateEditor = 'true';
        input.addEventListener('beforeinput', (event) => {
          event.preventDefault();
          const [range] = event.getTargetRanges();
          insertion = { text: event.data, start: range.startOffset, end: range.endOffset };
        });
      }
      editor.replaceWith(input);
      composer.mount(root);
      try {
        input.focus();
        getSelection()?.setBaseAndExtent(text, text.length, text, text.length - 5);
        image.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true }));
        return insertion ?? input.innerText.replaceAll('\u00a0', ' ');
      } finally {
        input.replaceWith(editor);
        composer.mount(root);
      }
    },
    read() {
      return { draft: editor.value, history };
    },
  },
});
