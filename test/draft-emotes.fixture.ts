import { createEditor, Range } from 'slate';
import type { Editor, Element as SlateElement } from 'slate';
import { withHistory } from 'slate-history';
import { createEmoteCatalog, mapEmoteProviders } from '@/entities/emote';
import type { Emote, EmoteSets, EmoteSetStatus } from '@/entities/emote';
import { defaults } from '@/entities/settings';
import { createLocaleStore } from '@/shared/i18n';
import { EmoteComposer } from '@/widgets/chat-composer';
import {
  connectTwitchDraftEmotes,
  installTwitchDraftEmotes,
  previewTwitchDraftEmote,
  refreshTwitchDraftEmotes,
} from '@/shared/lib/twitch';
import type { DraftImage } from '@/shared/lib/twitch';
import { runFixture } from './browser-fixture';

const result = document.querySelector<HTMLOutputElement>('#result')!;
const image = 'https://cdn.7tv.app/emote/0123456789abcdef01234567/2x.webp';
const bttv = 'https://cdn.betterttv.net/emote/0123456789abcdef01234567/2x';
const ffz = 'https://cdn.frankerfacez.com/emote/739826/';
const sevenImage: DraftImage = { provider: 'sevenTV', url: image };
const betterImage: DraftImage = { provider: 'betterTTV', url: bttv };
const isEmote = (node: SlateElement) => 'type' in node && node.type === 'emote';

interface EmoteNode extends SlateElement {
  emoteName: string;
  tclDraftProvider?: string;
  emoteData?: { content: { images: { sources: { '1x': string } } } };
}

function check(condition: boolean, message: string): void {
  if (!condition) {
    throw new Error(message);
  }
}

const lifetime = new AbortController();

function draftInput(editor: Editor) {
  const input = document.createElement('div');
  input.dataset.aTarget = 'chat-input';
  input.dataset.slateEditor = 'true';
  document.body.append(input);
  return Object.assign(input, { __reactFiber$fixture: { memoizedProps: { editor } } });
}

function draftEditor(text: string, offset = text.length) {
  const editor = withHistory(createEditor());
  const paragraph = { type: 'paragraph', children: [{ type: 'text', text }] };
  editor.children = [paragraph];
  const point = { path: [0, 0], offset };
  editor.selection = { anchor: point, focus: point };
  editor.isInline = isEmote;
  editor.isVoid = isEmote;

  const input = draftInput(editor);
  const { insertText, insertFragment, normalizeNode, apply, undo, redo } = editor;
  return {
    editor,
    input,
    emotes: () =>
      Array.from(
        editor.nodes<EmoteNode>({ at: [], match: (node) => 'children' in node && isEmote(node) }),
        ([node]) => node,
      ),
    checkDetached() {
      check(editor.insertText === insertText, 'detach must restore the original insertion method');
      check(editor.insertFragment === insertFragment, 'detach must restore fragment insertion');
      check(editor.normalizeNode === normalizeNode, 'detach must restore normalization');
      check(
        editor.apply === apply && editor.undo === undo && editor.redo === redo,
        'detach must restore history methods',
      );
    },
  };
}

function draft(text: string, offset = text.length) {
  const instance = draftEditor(text, offset);
  let catalog: ReadonlyMap<string, DraftImage> = new Map([['peepoHappy', sevenImage]]);
  connectTwitchDraftEmotes(instance.input, lifetime.signal, (code) => catalog.get(code));
  return {
    ...instance,
    setCatalog(images: Record<string, DraftImage>) {
      catalog = new Map(Object.entries(images));
    },
    setPreview: (enabled: boolean) =>
      refreshTwitchDraftEmotes(instance.input, { enabled, loadingProviders: [] }),
  };
}

async function checkSlateReplacement(
  composer: EmoteComposer,
  previous: ReturnType<typeof draftEditor>,
) {
  const { input } = previous;
  const next = draftEditor('fallDamage');
  next.input.remove();
  input.__reactFiber$fixture.memoizedProps.editor = next.editor;
  composer.syncEditor([]);
  composer.refresh();
  previous.checkDetached();
  next.editor.insertText(' ');
  check(next.emotes().length === 1, 'preview in a replacement Slate editor on the same input');
  await Promise.resolve();
  next.editor.undo();
  check(next.editor.string([]) === 'fallDamage', 'keep undo on the replacement editor');
  next.editor.redo();
  check(next.emotes().length === 1, 'restore the replacement preview on redo');

  input.dispatchEvent(new CompositionEvent('compositionstart'));
  const composing = draftEditor('fallDamage');
  composing.input.remove();
  input.__reactFiber$fixture.memoizedProps.editor = composing.editor;
  composer.refresh('catalog');
  next.checkDetached();
  composing.editor.insertText(' ');
  check(!composing.emotes().length, 'keep composition active across an editor swap');
  input.dispatchEvent(new CompositionEvent('compositionend'));
  composing.editor.deleteBackward('character');
  composing.editor.insertText(' ');
  check(composing.emotes().length === 1, 'preview after the composition ends');
  composer.mount(undefined);
  composing.checkDetached();
}

function checkMissingSlate(composer: EmoteComposer, input: ReturnType<typeof draftInput>): void {
  const composing = draftEditor('fallDamage');
  composing.input.remove();
  const props: { editor?: Editor } = input.__reactFiber$fixture.memoizedProps;
  props.editor = composing.editor;
  composer.refresh('catalog');
  input.dispatchEvent(new CompositionEvent('compositionstart'));
  delete props.editor;
  composer.refresh('catalog');
  composing.checkDetached();
  props.editor = composing.editor;
  composer.refresh('catalog');
  composing.editor.insertText(' ');
  check(!composing.emotes().length, 'keep composition active while Slate is temporarily missing');
  delete props.editor;
  composer.refresh('catalog');
  input.dispatchEvent(new CompositionEvent('compositionend'));
  props.editor = composing.editor;
  composer.refresh('catalog');
  composing.editor.deleteBackward('character');
  composing.editor.insertText(' ');
  check(composing.emotes().length === 1, 'preview after composition ends while Slate is missing');
}

async function testCatalogRefresh(): Promise<void> {
  Object.assign(globalThis, {
    chrome: { storage: { local: { get: async () => ({}), onChanged: { addListener() {} } } } },
  });
  let settings = defaults;
  const channel: Emote = {
    provider: 'ffz',
    id: '739826',
    code: 'fallDamage',
    image: ffz + 'animated/2',
    stillImage: ffz + '2',
    page: '',
    width: 28,
    height: 28,
    listed: true,
    overlay: false,
  };
  const fallback: Emote = {
    ...channel,
    provider: 'sevenTV',
    id: '0123456789abcdef01234567',
    image,
    stillImage: undefined,
  };
  let sets = {
    ffz: { channel: { emotes: [channel] }, global: { emotes: [] } },
    sevenTV: { channel: { emotes: [] }, global: { emotes: [fallback] } },
    betterTTV: { channel: { emotes: [] }, global: { emotes: [] } },
  };
  const ready: EmoteSets<EmoteSetStatus> = mapEmoteProviders(() => ({
    channel: 'ready',
    global: 'ready',
  }));
  let status = ready;
  const composer = new EmoteComposer({
    settings: () => settings,
    locale: createLocaleStore('en'),
    emotes: {
      get current() {
        return { catalog: createEmoteCatalog('fixture', sets, settings), status };
      },
      retryFailed() {},
    },
  });
  const original = draftEditor('hey fallDamage');
  const { editor, input, emotes } = original;
  const root = document.body.appendChild(document.createElement('div'));
  root.append(input);
  composer.mount(root);
  function expectImage(url: string, provider: DraftImage['provider'] = 'ffz') {
    const [node] = emotes();
    check(node?.emoteData?.content.images.sources['1x'] === url, 'expected draft image ' + url);
    check(node?.tclDraftProvider === provider, 'expected draft provider ' + provider);
  }
  editor.insertText(' ');
  expectImage(channel.image);
  await Promise.resolve();
  editor.select({ anchor: { path: [0, 0], offset: 1 }, focus: { path: [0, 2], offset: 1 } });
  const selection = JSON.stringify(editor.selection);
  settings = { ...settings, animatedEmotes: false };
  composer.refresh();
  expectImage(ffz + '2');
  check(JSON.stringify(editor.selection) === selection, 'refresh must keep the selection');
  const before = editor.operations.length;
  composer.refresh();
  check(editor.operations.length === before, 'identical images must not rewrite the editor');
  editor.undo();
  check(editor.string([]) === 'hey fallDamage', 'undo must remove the space, not change animation');
  editor.redo();
  expectImage(ffz + '2');
  settings = { ...settings, animatedEmotes: true };
  composer.refresh();
  expectImage(channel.image);
  settings = { ...settings, ffz: false };
  composer.refresh();
  expectImage(image, 'sevenTV');
  sets = { ...sets, sevenTV: { ...sets.sevenTV, global: { emotes: [] } } };
  status = { ...ready, sevenTV: { ...ready.sevenTV, global: 'loading' } };
  composer.refresh();
  expectImage(image, 'sevenTV');
  status = ready;
  composer.refresh('catalog');
  check(
    !emotes().length && editor.string([]) === 'hey fallDamage ',
    'a missing code must become text after loading',
  );
  check(
    editor.selection?.focus.offset === 'hey fallDamage '.length,
    'keep the caret after the restored code',
  );
  editor.undo();
  check(editor.string([]) === 'hey fallDamage', 'restoring text must stay out of undo');
  editor.redo();
  check(
    !emotes().length && editor.string([]) === 'hey fallDamage ',
    'redo must respect the current catalog',
  );
  settings = { ...settings, ffz: true };
  composer.refresh();
  expectImage(channel.image);
  status = { ...ready, betterTTV: { ...ready.betterTTV, channel: 'loading' } };
  settings = { ...settings, ffz: false };
  composer.refresh();
  check(
    !emotes().length && editor.string([]) === 'hey fallDamage ',
    'loading BetterTTV must not keep a disabled FFZ image',
  );
  editor.select({ path: [0, 0], offset: 6 });
  settings = { ...settings, ffz: true };
  composer.refresh();
  check(
    !emotes().length && editor.selection?.focus.offset === 6,
    'leave a code under the caret editable',
  );
  const caret = JSON.stringify(editor.selection);
  composer.mount(root);
  check(
    !emotes().length && editor.string([]) === 'hey fallDamage ',
    'reconnecting the same editor must keep the active code editable',
  );
  check(JSON.stringify(editor.selection) === caret, 'preserve the caret inside the code');
  await Promise.resolve();
  editor.insertText('!');
  check(editor.string([]) === 'hey fa!llDamage ', 'insert at the preserved caret');
  await Promise.resolve();
  editor.undo();
  editor.undo();
  check(editor.string([]) === 'hey fallDamage', 'undo typing and the original separator');
  editor.redo();
  editor.redo();
  check(editor.string([]) === 'hey fa!llDamage ', 'replay the edit inside the code');
  await checkSlateReplacement(composer, original);
  composer.mount(root);
  checkMissingSlate(composer, input);
  composer.mount(undefined);
  root.remove();
}

async function testPartialRefresh(): Promise<void> {
  const { editor, setCatalog, emotes, setPreview } = draft('peepoHappy');
  setCatalog({ peepoHappy: sevenImage, Wave: betterImage });
  editor.insertText(' ');
  await Promise.resolve();
  editor.insertText('Wave');
  editor.insertText(' ');
  await Promise.resolve();
  check(emotes().length === 2, 'both providers should preview');
  setCatalog({ Wave: betterImage });
  setPreview(true);
  check(
    emotes().length === 1 && editor.string([]) === 'peepoHappy  ',
    'only the unavailable code becomes text',
  );
  setCatalog({ Wave: { provider: 'betterTTV', url: bttv + '.png' } });
  setPreview(true);
  check(
    emotes()[0]?.emoteData?.content.images.sources['1x'] === bttv + '.png',
    'the remaining preview must still update',
  );
  await Promise.resolve();
  setCatalog({});
  setPreview(true);
  check(
    editor.string([]) === 'peepoHappy Wave ',
    'multiple catalog changes must preserve separators',
  );
  editor.insertText('ok');
  await Promise.resolve();
  editor.undo();
  check(editor.string([]) === 'peepoHappy Wave ', 'undo typing after two catalog changes');
  editor.undo();
  check(editor.string([]) === 'peepoHappy ', 'undo the second emote without stale node paths');
  editor.redo();
  check(editor.string([]) === 'peepoHappy Wave ', 'redo the second emote as text');
  editor.redo();
  check(editor.string([]) === 'peepoHappy Wave ok', 'redo typing after two catalog changes');
}

function testPasteSeparators(): void {
  for (const separator of ['\t', '\r', '\u00a0', '\u2009']) {
    const { editor, emotes } = draft('');
    const text = 'peepoHappy' + separator + 'peepoHappy';
    const fragment = { type: 'text', text };
    editor.insertFragment([fragment]);
    check(
      !emotes().length && editor.string([]) === text,
      'keep separators Twitch would pad with spaces',
    );
  }

  const { editor, emotes, setPreview } = draft('');
  const text = 'peepoHappy\r\npeepoHappy peepoHappy';
  const fragment = { type: 'text', text };
  editor.insertFragment([fragment]);
  check(emotes().length === 2, 'preview words after LF and space while preserving CR');
  editor.insertText('\t');
  check(emotes().length === 1, 'restore a preview when a tab touches it');
  setPreview(false);
  check(editor.string([]) === text + '\t', 'preserve mixed separators across edits');
}

async function pasteEmotePair(separator: string) {
  const pair = draft('');
  pair.setCatalog({ peepoHappy: sevenImage, Wave: betterImage });
  const fragment = { type: 'text', text: 'peepoHappy' + separator + 'Wave' };
  pair.editor.insertFragment([fragment]);
  await Promise.resolve();
  return pair;
}

async function testPastedEmoteImages(): Promise<void> {
  const { editor, emotes } = await pasteEmotePair('\n');
  function checkImages() {
    const previews = emotes();
    check(previews.length === 2 && editor.string([]) === '\n', 'preview both lines in order');
    const [first, second] = previews;
    check(
      first.emoteName === 'peepoHappy' && first.emoteData?.content.images.sources['1x'] === image,
      'use the 7TV image for peepoHappy on the first line',
    );
    check(
      second.emoteName === 'Wave' && second.emoteData?.content.images.sources['1x'] === bttv,
      'use the BetterTTV image for Wave on the second line',
    );
  }
  checkImages();
  editor.undo();
  check(!emotes().length && editor.string([]) === '', 'undo both lines in one step');
  await Promise.resolve();
  editor.redo();
  checkImages();
}

async function testPickerAfterPaste(): Promise<void> {
  const { input, editor, emotes, setCatalog, setPreview } = draft('');
  setCatalog({ peepoHappy: sevenImage, Wave: betterImage });
  const code = { type: 'text', text: 'peepoHappy' };
  editor.insertFragment([code]);
  await Promise.resolve();
  editor.insertText(' Wave ');
  previewTwitchDraftEmote(input, 'Wave');
  await Promise.resolve();
  const previews = emotes();
  check(previews.length === 2, 'preview both the pasted and picked emotes');
  check(
    previews[0].emoteData?.content.images.sources['1x'] === image &&
      previews[1].emoteData?.content.images.sources['1x'] === bttv,
    'keep the pasted preview before the picked preview',
  );
  check(
    !!editor.selection && Range.equals(editor.selection, editor.range(editor.end([]))),
    'place the caret after the picked emote and its space',
  );
  setPreview(false);
  check(editor.string([]) === 'peepoHappy Wave ', 'keep both codes and their separators');
}

async function testSelectionBesideRestoredText(): Promise<void> {
  const code = { type: 'text', text: 'peepoHappy ' };
  const marked = draft('');
  const bold = { type: 'text', text: 'abc', bold: true };
  marked.editor.insertFragment([code, bold]);
  marked.editor.select(marked.editor.start([0, 3]));
  marked.setPreview(false);
  marked.editor.insertText('X');
  check(marked.editor.string([0, 1]) === 'Xabc', 'keep typing in the marked leaf');

  const pending = draft('');
  pending.editor.insertFragment([code]);
  await Promise.resolve();
  pending.editor.addMark('bold', true);
  pending.setPreview(false);
  const marks = pending.editor.marks;
  check(
    !!marks && 'bold' in marks && marks.bold === true,
    'keep pending formatting when hiding previews',
  );
  await Promise.resolve();
  pending.setPreview(true);
  check(pending.emotes().length === 1, 'restore the preview beside the formatted caret');
  await Promise.resolve();
  pending.editor.insertText('!');
  const [typed] = pending.editor.leaf(pending.editor.end([]));
  check(
    typed.text === '!' && 'bold' in typed && typed.bold === true,
    'apply pending formatting to the next character after restoring previews',
  );

  const mixed = draft('');
  const native = { type: 'emote', emoteName: 'Kappa', children: [{ text: '' }] };
  const tail = { type: 'text', text: ' ok' };
  mixed.editor.insertFragment([code, native, tail]);
  mixed.editor.select({
    anchor: mixed.editor.end([0, 2]),
    focus: mixed.editor.start([0, 3]),
  });
  mixed.setPreview(false);
  const selection = mixed.editor.selection;
  check(
    !!selection &&
      Range.equals(selection, {
        anchor: mixed.editor.end([0, 0]),
        focus: mixed.editor.start([0, 1]),
      }),
    'preserve a selection extending into a native emote',
  );
}

async function testUndoAfterCatalogSwap(): Promise<void> {
  const { editor, emotes, setCatalog, setPreview } = await pasteEmotePair(' ');
  setCatalog({ Wave: betterImage });
  setPreview(true);
  check(
    emotes()[0]?.emoteName === 'Wave' && editor.string([]) === 'peepoHappy ',
    'leave only Wave as a preview',
  );
  await Promise.resolve();
  editor.select({ path: [0, 0], offset: 'peepoHappy'.length });
  editor.insertText('X');
  await Promise.resolve();
  setCatalog({ peepoHappy: sevenImage });
  setPreview(true);
  await Promise.resolve();
  editor.undo();
  check(
    emotes()[0]?.emoteName === 'peepoHappy' && editor.string([]) === ' Wave',
    'undo with only peepoHappy available',
  );
  const afterPreview = editor.start([0, 2]);
  check(
    !!editor.selection && Range.equals(editor.selection, editor.range(afterPreview)),
    'restore both ends of the selection between peepoHappy and the space',
  );
  await Promise.resolve();
  editor.insertText('!');
  setPreview(false);
  check(editor.string([]) === 'peepoHappy! Wave', 'type after the newly restored preview');
}

async function testReconnectWithHiddenPreview(): Promise<void> {
  const { editor, input, emotes, checkDetached } = draftEditor('');
  const first = new AbortController();
  const findImage = (code: string) => (code === 'catDespair' ? sevenImage : undefined);
  const settings = { enabled: false, loadingProviders: [] };
  connectTwitchDraftEmotes(input, first.signal, findImage);
  const fragment = { type: 'text', text: 'hi catDespair' };
  editor.insertFragment([fragment]);
  await Promise.resolve();
  check(emotes().length === 1, 'preview the pasted code before reconnecting');
  refreshTwitchDraftEmotes(input, settings);
  const selection = { anchor: editor.start([]), focus: { path: [0, 0], offset: 'hi ca'.length } };
  editor.select(selection);
  await Promise.resolve();

  input.remove();
  first.abort();
  checkDetached();
  const replacement = draftInput(editor);
  const second = new AbortController();
  connectTwitchDraftEmotes(replacement, second.signal, findImage);
  refreshTwitchDraftEmotes(replacement, settings);
  await Promise.resolve();
  check(
    !!editor.selection && Range.equals(editor.selection, selection),
    'keep the selection ending inside the hidden code on a new input',
  );
  editor.insertText('X');
  check(editor.string([]) === 'XtDespair', 'replace only the selected prefix after reconnecting');
  await Promise.resolve();
  editor.undo();
  check(
    !!editor.selection && Range.equals(editor.selection, selection),
    'undo must recover the selection inside the code',
  );
  second.abort();
  editor.select(editor.start([]));
  connectTwitchDraftEmotes(replacement, lifetime.signal, findImage);
  refreshTwitchDraftEmotes(replacement, settings);
  await Promise.resolve();
  editor.insertText('!');
  check(editor.string([]) === '!hi catDespair', 'respect a new caret chosen while detached');
}

async function testRedoAfterBlur(): Promise<void> {
  const { editor, emotes, setPreview } = draft('hi peepoHappy');
  editor.insertText(' ');
  await Promise.resolve();
  check(emotes().length === 1, 'preview the completed word before losing focus');
  editor.deselect();
  await Promise.resolve();
  setPreview(false);
  await Promise.resolve();
  editor.select(editor.start([]));
  editor.insertText('X');
  await Promise.resolve();
  editor.undo();
  check(editor.string([]) === 'hi peepoHappy ', 'undo typing after hiding previews without focus');
  await Promise.resolve();
  editor.redo();
  await Promise.resolve();
  editor.insertText('!');
  check(editor.string([]) === 'X!hi peepoHappy ', 'continue at the redone caret after blur');
}

async function draftAtStartWithPreviewsOff() {
  const message = draft('');
  message.setCatalog({ o7: sevenImage });
  const fragment = { type: 'text', text: 'hi o7' };
  message.editor.insertFragment([fragment]);
  await Promise.resolve();
  check(message.emotes().length === 1, 'preview o7 before disabling previews');
  message.setPreview(false);
  message.editor.select(message.editor.start([]));
  return message;
}

async function testCaretAfterPreviewChanges(): Promise<void> {
  const typed = await draftAtStartWithPreviewsOff();
  typed.editor.insertText('X');
  await Promise.resolve();
  typed.editor.undo();
  check(typed.editor.string([]) === 'hi o7', 'undo typing with previews off');
  await Promise.resolve();
  typed.editor.redo();
  await Promise.resolve();
  typed.editor.insertText('!');
  check(typed.editor.string([]) === 'X!hi o7', 'type after the redone character');

  const restored = await draftAtStartWithPreviewsOff();
  restored.editor.insertText('X');
  await Promise.resolve();
  restored.editor.undo();
  await Promise.resolve();
  restored.setPreview(true);
  check(restored.emotes()[0]?.emoteName === 'o7', 'restore the preview when re-enabled after undo');
  await Promise.resolve();
  restored.editor.insertText('!');
  restored.setPreview(false);
  check(restored.editor.string([]) === '!hi o7', 'keep the caret at the start on re-enable');

  const pasted = await draftAtStartWithPreviewsOff();
  const greeting = { type: 'text', text: 'Hello ' };
  pasted.editor.insertFragment([greeting]);
  await Promise.resolve();
  pasted.setPreview(true);
  await Promise.resolve();
  pasted.editor.undo();
  check(pasted.emotes().length === 1, 'restore the o7 preview on undo');
  await Promise.resolve();
  pasted.editor.insertText('!');
  pasted.setPreview(false);
  check(pasted.editor.string([]) === '!hi o7', 'type at the start after undoing the paste');

  const replaced = await draftAtStartWithPreviewsOff();
  replaced.editor.select(replaced.editor.range([]));
  const word = { type: 'text', text: 'Hello' };
  replaced.editor.insertFragment([word]);
  await Promise.resolve();
  replaced.editor.undo();
  check(replaced.editor.string([]) === 'hi o7', 'restore the selected text with previews off');
  await Promise.resolve();
  replaced.editor.redo();
  replaced.editor.insertText('!');
  check(replaced.editor.string([]) === 'Hello!', 'keep the end of the redone replacement');
}

async function testPasteHistory(): Promise<void> {
  const { editor } = draft('');
  const code = { type: 'text', text: 'peepoHappy' };
  const greeting = { type: 'text', text: 'Hello ' };
  editor.insertFragment([code]);
  await Promise.resolve();
  editor.select(editor.start([]));
  const before = editor.selection;
  editor.insertFragment([greeting]);
  await Promise.resolve();
  editor.undo();
  check(
    JSON.stringify(editor.selection) === JSON.stringify(before),
    'undo to the caret before the preview',
  );
  editor.redo();
  editor.insertText('!');
  check(editor.string([]) === 'Hello !peepoHappy', 'type at the paste boundary after redo');

  const changed = draft('');
  const messageBefore = { type: 'text', text: 'hi peepoHappy' };
  const replacement = { type: 'text', text: 'Wave ' };
  changed.editor.insertFragment([messageBefore]);
  await Promise.resolve();
  changed.setCatalog({ Wave: { provider: 'ffz', url: ffz + '2' } });
  changed.setPreview(true);
  changed.editor.select(changed.editor.start([]));
  changed.editor.insertFragment([replacement]);
  await Promise.resolve();
  changed.editor.undo();
  changed.editor.insertText('!');
  check(
    changed.editor.string([]) === '!hi peepoHappy',
    'undo to the caret moved after a catalog change',
  );

  const dense = draft('');
  dense.setCatalog({ o7: sevenImage });
  const message = { type: 'text', text: Array(167).fill('o7').join(' ') };
  dense.editor.insertFragment([message]);
  check(dense.emotes().length === 167, 'preview every code in a 500-character draft');
  await Promise.resolve();
  dense.editor.undo();
  const [first] = dense.editor.operations;
  check(
    first.type === 'set_selection' && first.newProperties === null,
    'clear the caret once before removing hundreds of inline nodes',
  );
  check(dense.editor.string([]) === '' && !dense.emotes().length, 'undo a dense paste in one step');
  dense.editor.redo();
  const caret = dense.editor.selection?.focus;
  check(
    dense.emotes().length === 167 && !!caret && dense.editor.isEnd(caret, []),
    'redo the whole draft and restore its caret',
  );
  await Promise.resolve();
  dense.setPreview(false);
  check(dense.editor.string([]) === message.text, 'restore all 500 characters');
  const changes = dense.editor.operations.filter((op) => op.type !== 'set_selection');
  check(changes.length <= 2, 'replace one paragraph without recording a change per code');
  await Promise.resolve();
  dense.editor.undo();
  check(
    dense.editor.string([]) === '' && !dense.emotes().length,
    'undo the hidden previews in one step',
  );
  await Promise.resolve();
  dense.editor.redo();
  check(dense.editor.string([]) === message.text, 'redo the paste with all previews hidden');
}

async function testPastedEmotes(): Promise<void> {
  const { editor, emotes, setCatalog, setPreview } = draft('');
  setCatalog({ catDespair: sevenImage });
  const line = 'Никогда не кончится catDespair';
  const text = [line, line, line].join('\n');
  // Twitch passes the entire clipboard text, including line breaks, as an inline fragment.
  const fragment = [{ type: 'text', text }];
  editor.insertFragment(fragment);
  check(emotes().length === 3, 'preview every pasted code, including the last without a space');
  check(editor.string([]) === text.replaceAll('catDespair', ''), 'keep pasted line breaks');
  const caret = editor.selection?.focus;
  check(!!caret && editor.isEnd(caret, []), 'place the caret after the final preview');
  await Promise.resolve();
  editor.undo();
  check(!emotes().length && editor.string([]) === '', 'undo the entire paste in one step');
  editor.redo();
  check(emotes().length === 3, 'redo the paste with its previews');
  setPreview(false);
  check(editor.string([]) === text, 'restore the exact clipboard text without adding a space');

  const suffix = draft('');
  const code = { type: 'text', text: 'peepoHappy' };
  suffix.editor.insertFragment([code]);
  check(suffix.emotes().length === 1, 'preview a single pasted code');
  suffix.editor.insertText('ness');
  check(suffix.editor.string([]) === 'peepoHappyness', 'typing a suffix restores the pasted word');

  const middle = draft('hello', 0);
  middle.editor.insertFragment([code]);
  check(middle.editor.string([]) === 'peepoHappyhello', 'respect text after the paste');
  middle.editor.insertText('!');
  check(middle.editor.string([]) === 'peepoHappy!hello', 'keep the caret at the paste boundary');

  const prefix = draft('hello');
  prefix.editor.insertFragment([code]);
  check(prefix.editor.string([]) === 'hellopeepoHappy', 'respect text before the paste');

  const adjacent = draft('');
  adjacent.editor.insertFragment([code]);
  adjacent.editor.insertFragment([code]);
  check(
    adjacent.editor.string([]) === code.text.repeat(2),
    'pastes without a separator join into one word',
  );

  const selection = draft('a word here');
  selection.editor.select({
    anchor: { path: [0, 0], offset: 2 },
    focus: { path: [0, 0], offset: 6 },
  });
  selection.editor.insertFragment([code]);
  check(selection.emotes().length === 1, 'preview a pasted code between existing spaces');
  selection.editor.insertText('!');
  check(
    selection.editor.string([]) === 'a peepoHappy! here',
    'keep the caret before existing spaces',
  );

  const replacement = draft('');
  replacement.setCatalog({ peepoHappy: sevenImage, Wave: { provider: 'ffz', url: ffz + '2' } });
  const pair = { type: 'text', text: 'peepoHappy peepoHappy' };
  const second = { type: 'text', text: ' Wave' };
  replacement.editor.insertFragment([pair]);
  replacement.editor.select({
    anchor: replacement.editor.start([0, 2]),
    focus: replacement.editor.end([]),
  });
  replacement.editor.insertFragment([second]);
  check(replacement.emotes().length === 2, 'keep the preview before the replaced separator');
  check(replacement.editor.string([]) === ' ', 'keep one space between the previews');
  replacement.setPreview(false);
  check(replacement.editor.string([]) === 'peepoHappy Wave', 'replace only the selected code');

  const mixed = draft('');
  const native = { type: 'emote', emoteName: 'Kappa', children: [{ text: '' }] };
  const words = { type: 'text', text: ' peepoHappy  notpeepoHappy peepoHappy! ' };
  mixed.editor.insertFragment([native, words]);
  const previews = mixed.emotes();
  check(previews.length === 2 && previews[0] === native, 'preserve Twitch emotes in a paste');
  check(mixed.editor.string([]) === '   notpeepoHappy peepoHappy! ', 'match whole words only');

  const disabled = draft('');
  disabled.setPreview(false);
  disabled.editor.insertFragment([code]);
  check(disabled.editor.string([]) === code.text, 'leave pasted codes editable with previews off');
}

async function testDraftEmotes() {
  installTwitchDraftEmotes();
  await testCatalogRefresh();
  await testPartialRefresh();
  testPasteSeparators();
  await testSelectionBesideRestoredText();
  await testPastedEmoteImages();
  await testPickerAfterPaste();
  await testUndoAfterCatalogSwap();
  await testReconnectWithHiddenPreview();
  await testRedoAfterBlur();
  await testCaretAfterPreviewChanges();
  await testPasteHistory();
  await testPastedEmotes();
  const typed = draft('hi peepoHappy');
  check(!typed.emotes().length, 'typing the code alone must leave it editable as text');
  typed.editor.insertText(' ');
  const [node] = typed.emotes();
  check(
    JSON.stringify(node) ===
      JSON.stringify({
        type: 'emote',
        emoteName: 'peepoHappy',
        tclDraftText: { type: 'text', text: 'peepoHappy' },
        tclDraftProvider: 'sevenTV',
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
  const preservedNativeEmote = remainingEmotes.length === 1 && remainingEmotes[0] === nativeEmote;
  check(preservedNativeEmote, 'turning off previews must preserve Twitch emotes');

  const picked = draft('');
  picked.editor.insertText('peepoHappy ');
  check(!picked.emotes().length, 'ordinary multi-character insertion must stay text');
  picked.setCatalog({ peepoHappy: { provider: 'sevenTV', url: 'https://example.com/emote.webp' } });
  previewTwitchDraftEmote(picked.input, 'peepoHappy');
  check(!picked.emotes().length, 'draft images must come from an emote CDN');
  picked.setCatalog({ peepoHappy: { provider: 'ffz', url: image } });
  previewTwitchDraftEmote(picked.input, 'peepoHappy');
  check(!picked.emotes().length, 'reject a valid CDN URL paired with another provider');
  picked.setCatalog({ peepoHappy: sevenImage });
  previewTwitchDraftEmote(picked.input, 'peepoHappy');
  check(picked.emotes().length === 1, 'a picked emote must preview immediately');

  for (const variant of ['2x.webp', '2x_static.webp', '4x.webp', '4x_static.webp']) {
    const preview = draft('Wave');
    const url = image.replace('2x.webp', variant);
    preview.setCatalog({ Wave: { provider: 'sevenTV', url } });
    preview.editor.insertText(' ');
    check(preview.emotes().length === 1, 'allow 7TV variant ' + variant);
  }
  for (const variant of ['2x', '2x.png', '3x', '3x.png']) {
    const preview = draft('Wave');
    const url = bttv.replace('2x', variant);
    preview.setCatalog({ Wave: { provider: 'betterTTV', url } });
    preview.editor.insertText(' ');
    check(preview.emotes().length === 1, 'allow BetterTTV variant ' + variant);
  }
  for (const path of ['1', '2', '4', 'animated/1', 'animated/2', 'animated/4']) {
    const preview = draft('fallDamage');
    preview.setCatalog({ fallDamage: { provider: 'ffz', url: ffz + path } });
    preview.editor.insertText(' ');
    check(preview.emotes().length === 1, 'allow static and animated FFZ draft images');
  }
  for (const path of ['animated/3', '2?redirect=1', '../2']) {
    const invalid = draft('fallDamage');
    invalid.setCatalog({ fallDamage: { provider: 'ffz', url: ffz + path } });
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

  const pending = draft('peepoHappy');
  pending.editor.insertText(' ');
  pending.input.dispatchEvent(new CompositionEvent('compositionstart'));
  pending.setCatalog({});
  pending.setPreview(true);
  check(pending.emotes().length === 1, 'a catalog update must not interrupt composition');
  pending.input.dispatchEvent(new CompositionEvent('compositionend'));
  check(pending.editor.string([]) === 'peepoHappy ', 'apply the catalog once composition ends');

  const unavailable = draft('peepoHappy');
  unavailable.setCatalog({});
  unavailable.editor.insertText(' ');
  previewTwitchDraftEmote(unavailable.input, 'peepoHappy');
  check(!unavailable.emotes().length, 'typing or picking an unavailable code must stay text');

  typed.input.remove();
  return typed;
}

void runFixture(result, async () => {
  let typed;
  try {
    typed = await testDraftEmotes();
  } finally {
    lifetime.abort();
  }
  typed.checkDetached();
});
