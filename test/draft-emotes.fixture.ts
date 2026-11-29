import {
  connectTwitchDraftEmotes,
  installTwitchDraftEmotes,
  previewTwitchDraftEmote,
} from '@/shared/lib/twitch';

const result = document.querySelector<HTMLOutputElement>('#result')!;
const point = (offset: number) => ({ path: [0, 0], offset });
const image = 'https://cdn.7tv.app/emote/0123456789abcdef01234567/2x.webp';
let text = '';
let inserted: { node: unknown; options: unknown } | undefined;
let imageEnabled = true;
const editor = {
  children: [],
  selection: { anchor: point(0), focus: point(0) },
  operations: [] as { type: string; text: string }[],
  leaf: () => [{ text }, [0, 0]],
  isInline: () => true,
  isVoid: () => true,
  insertText(value: string) {
    text += value;
    editor.operations.push({ type: 'insert_text', text: value });
    editor.selection = { anchor: point(text.length), focus: point(text.length) };
  },
  insertNodes(node: unknown, options: unknown) {
    inserted = { node, options };
  },
};

function check(condition: boolean, message: string): void {
  if (!condition) throw new Error(message);
}

function beginDraft(value: string): void {
  text = value;
  editor.selection = { anchor: point(value.length), focus: point(value.length) };
  editor.operations.length = 0;
  inserted = undefined;
}

try {
  const input = document.createElement('div');
  input.dataset.aTarget = 'chat-input';
  input.dataset.slateEditor = 'true';
  Object.defineProperty(input, '__reactFiber$fixture', {
    enumerable: true,
    value: { memoizedProps: { editor } },
  });
  document.body.append(input);
  const originalInsert = editor.insertText;
  const lifetime = new AbortController();
  installTwitchDraftEmotes();
  connectTwitchDraftEmotes(input, lifetime.signal, (code) =>
    imageEnabled && code === 'peepoHappy' ? image : undefined,
  );

  editor.insertText('hi peepoHappy');
  check(inserted === undefined, 'typing the code alone must leave it editable as text');
  editor.insertText(' ');
  check(
    JSON.stringify(inserted) ===
      JSON.stringify({
        node: {
          type: 'emote',
          emoteName: 'peepoHappy',
          emoteData: {
            type: 6,
            content: { alt: 'peepoHappy', images: { themed: false, sources: { '1x': image } } },
          },
          children: [{ type: 'text', text: '' }],
        },
        options: { at: { anchor: point(3), focus: point(13) }, select: false },
      }),
    'the completed code should become an inline image with the space outside it',
  );

  beginDraft('');
  editor.insertText('peepoHappy ');
  check(inserted === undefined, 'an ordinary multi-character insertion must keep its own meaning');
  previewTwitchDraftEmote(input, 'peepoHappy', 'https://example.com/emote.webp');
  check(inserted === undefined, 'a draft image must come from an emote CDN');
  previewTwitchDraftEmote(input, 'peepoHappy', image);
  check(inserted !== undefined, 'a picked emote should preview immediately');

  beginDraft('notpeepoHappy');
  editor.insertText(' ');
  check(inserted === undefined, 'a suffix of an ordinary word must stay text');

  beginDraft('peepoHappy');
  input.dispatchEvent(new CompositionEvent('compositionstart'));
  editor.insertText(' ');
  check(inserted === undefined, 'space used during composition must stay with the editor');
  input.dispatchEvent(new CompositionEvent('compositionend'));

  beginDraft('peepoHappy');
  imageEnabled = false;
  editor.insertText(' ');
  check(inserted === undefined, 'manual previews should follow the current catalog');

  input.remove();
  lifetime.abort();
  check(editor.insertText === originalInsert, 'remounting must restore the original Slate method');
  result.dataset.status = 'passed';
} catch (error) {
  result.dataset.status = 'failed';
  result.textContent = String(error);
}
