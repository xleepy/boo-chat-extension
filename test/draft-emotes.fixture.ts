import { createEditor } from 'slate';
import type { Element as SlateElement } from 'slate';
import { withHistory } from 'slate-history';
import {
  connectTwitchDraftEmotes,
  installTwitchDraftEmotes,
  previewTwitchDraftEmote,
  setTwitchDraftEmotesEnabled,
} from '@/shared/lib/twitch';

const result = document.querySelector<HTMLOutputElement>('#result')!;
const image = 'https://cdn.7tv.app/emote/0123456789abcdef01234567/2x.webp';
const isEmote = (node: SlateElement) => 'type' in node && node.type === 'emote';

function check(condition: boolean, message: string): void {
  if (!condition) {
    throw new Error(message);
  }
}

const lifetime = new AbortController();

function draft(text: string, offset = text.length) {
  const editor = withHistory(createEditor());
  const paragraph = { type: 'paragraph', children: [{ type: 'text', text }] };
  editor.children = [paragraph];
  const point = { path: [0, 0], offset };
  editor.selection = { anchor: point, focus: point };
  editor.isInline = isEmote;
  editor.isVoid = isEmote;

  const input = document.createElement('div');
  input.dataset.aTarget = 'chat-input';
  input.dataset.slateEditor = 'true';
  Object.defineProperty(input, '__reactFiber$fixture', {
    enumerable: true,
    value: { memoizedProps: { editor } },
  });
  document.body.append(input);
  const { insertText, normalizeNode, apply, undo, redo } = editor;
  const catalog = new Map([['peepoHappy', image]]);
  connectTwitchDraftEmotes(input, lifetime.signal, (code) => catalog.get(code));
  return {
    editor,
    input,
    catalog,
    emotes: () =>
      Array.from(editor.nodes({ at: [], match: (node) => 'children' in node && isEmote(node) })),
    setPreview: (enabled: boolean) => setTwitchDraftEmotesEnabled(input, enabled),
    checkDetached() {
      check(editor.insertText === insertText, 'detach must restore the original insertion method');
      check(editor.normalizeNode === normalizeNode, 'detach must restore normalization');
      check(
        editor.apply === apply && editor.undo === undo && editor.redo === redo,
        'detach must restore history methods',
      );
    },
  };
}

async function testDraftEmotes(): Promise<void> {
  installTwitchDraftEmotes();
  const typed = draft('hi peepoHappy');
  check(!typed.emotes().length, 'typing the code alone must leave it editable as text');
  typed.editor.insertText(' ');
  const [node] = typed.emotes()[0] ?? [];
  check(
    JSON.stringify(node) ===
      JSON.stringify({
        type: 'emote',
        emoteName: 'peepoHappy',
        tclDraftText: { type: 'text', text: 'peepoHappy' },
        emoteData: {
          type: 6,
          content: { alt: 'peepoHappy', images: { themed: false, sources: { '1x': image } } },
        },
        children: [{ type: 'text', text: '' }],
      }),
    'the completed word should become an inline image',
  );
  check(typed.editor.selection?.focus.offset === 1, 'the caret must stay after the space');
  await Promise.resolve();
  typed.editor.deleteBackward('character');
  check(
    !typed.emotes().length && typed.editor.string([]) === 'hi peepoHappy',
    'removing the separator must restore the code',
  );
  await Promise.resolve();
  typed.editor.insertText('ness');
  check(
    typed.editor.string([]) === 'hi peepoHappyness',
    'continued typing must keep the word joined',
  );
  await Promise.resolve();
  typed.editor.undo();
  check(typed.editor.string([]) === 'hi peepoHappy', 'undo must remove the appended text');
  typed.editor.undo();
  check(typed.emotes().length === 1, 'undo must restore the preview and its separator together');
  typed.editor.redo();
  check(
    typed.editor.string([]) === 'hi peepoHappy',
    'redo must remove the separator and restore the code together',
  );

  const middle = draft('peepoHappyhello', 10);
  middle.editor.insertText(' ');
  check(
    middle.emotes().length === 1,
    'typing a space in the middle of the draft must still preview',
  );
  middle.editor.select({ path: [0, 2], offset: 0 });
  middle.editor.deleteForward('character');
  check(
    !middle.emotes().length && middle.editor.string([]) === 'peepoHappyhello',
    'Delete must also respect a removed separator',
  );

  const disabled = draft('peepoHappy');
  disabled.editor.insertText(' ');
  await Promise.resolve();
  disabled.setPreview(false);
  check(
    !disabled.emotes().length && disabled.editor.string([]) === 'peepoHappy ',
    'turning off previews must restore editable text',
  );
  disabled.setPreview(true);
  check(disabled.emotes().length === 1, 'turning previews back on must restore the existing image');
  disabled.setPreview(false);
  disabled.editor.undo();
  check(
    disabled.editor.string([]) === 'peepoHappy',
    'the setting change must stay out of the undo stack',
  );
  disabled.editor.redo();
  check(
    !disabled.emotes().length && disabled.editor.string([]) === 'peepoHappy ',
    'redo must respect the disabled setting',
  );
  disabled.editor.deleteBackward('character');
  disabled.editor.deleteBackward('character');
  check(
    disabled.editor.string([]) === 'peepoHapp',
    'Backspace must remove a single letter with previews off',
  );
  await Promise.resolve();
  disabled.editor.undo();
  check(
    !disabled.emotes().length && disabled.editor.string([]) === 'peepoHappy ',
    'editing and undoing text must preserve the disabled setting',
  );
  disabled.editor.redo();
  check(
    disabled.editor.string([]) === 'peepoHapp',
    'redo must replay edits made with previews off',
  );

  const mixed = draft('peepoHappy');
  mixed.editor.insertText(' ');
  const nativeEmote = { type: 'emote', emoteName: 'Kappa', children: [{ text: '' }] };
  mixed.editor.insertNodes(nativeEmote);
  mixed.setPreview(false);
  const remainingEmotes = mixed.emotes();
  const [remaining] = remainingEmotes[0] ?? [];
  const preservedNativeEmote = remainingEmotes.length === 1 && remaining === nativeEmote;
  check(preservedNativeEmote, 'turning off previews must preserve Twitch emotes');

  const picked = draft('');
  picked.editor.insertText('peepoHappy ');
  check(!picked.emotes().length, 'ordinary multi-character insertion must stay text');
  picked.catalog.set('peepoHappy', 'https://example.com/emote.webp');
  previewTwitchDraftEmote(picked.input, 'peepoHappy');
  check(!picked.emotes().length, 'draft images must come from an emote CDN');
  picked.catalog.set('peepoHappy', image);
  previewTwitchDraftEmote(picked.input, 'peepoHappy');
  check(picked.emotes().length === 1, 'a picked emote must preview immediately');

  const ffz = 'https://cdn.frankerfacez.com/emote/739826/';
  for (const path of ['2', 'animated/2']) {
    const preview = draft('fallDamage');
    preview.catalog.set('fallDamage', ffz + path);
    preview.editor.insertText(' ');
    check(preview.emotes().length === 1, 'allow static and animated FFZ draft images');
  }
  for (const path of ['animated/3', '2?redirect=1', '../2']) {
    const invalid = draft('fallDamage');
    invalid.catalog.set('fallDamage', ffz + path);
    invalid.editor.insertText(' ');
    check(!invalid.emotes().length, 'reject unsupported FFZ draft URLs');
  }

  const unmatched = draft('notpeepoHappy');
  unmatched.editor.insertText(' ');
  check(!unmatched.emotes().length, 'a suffix of an ordinary word must stay text');

  const composing = draft('peepoHappy');
  composing.input.dispatchEvent(new CompositionEvent('compositionstart'));
  composing.editor.insertText(' ');
  check(!composing.emotes().length, 'space used during composition must stay with the editor');
  composing.input.dispatchEvent(new CompositionEvent('compositionend'));

  const unavailable = draft('peepoHappy');
  unavailable.catalog.clear();
  unavailable.editor.insertText(' ');
  previewTwitchDraftEmote(unavailable.input, 'peepoHappy');
  check(!unavailable.emotes().length, 'typing or picking an unavailable code must stay text');

  typed.input.remove();
  lifetime.abort();
  typed.checkDetached();
}

void testDraftEmotes().then(
  () => {
    result.dataset.status = 'passed';
  },
  (error: unknown) => {
    lifetime.abort();
    result.dataset.status = 'failed';
    result.textContent = String(error);
  },
);
