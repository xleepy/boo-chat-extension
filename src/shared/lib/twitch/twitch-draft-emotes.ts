import type { Operation, Path as SlatePath, Range as SlateRange, Text as SlateText } from 'slate';
import { isRecord } from '../validation';
import { requestPageData } from './page-events';
import { EDITOR } from './twitch-dom';
import { connectDraftHistory } from './twitch-draft-history';
import type { DraftDisplay, DraftHistory, SlateHistoryEditor } from './twitch-draft-history';
import { isDraftWord, moveDraftSelection, showDraftText } from './twitch-draft-layout';
import type { DraftWord } from './twitch-draft-layout';
import { reactProps } from './twitch-react';

const SLATE_INPUT = EDITOR + '[data-slate-editor="true"]';
const ATTACH = 'twitch-7tv-lite:attach-draft-emotes';
const DETACH = 'twitch-7tv-lite:detach-draft-emotes';
const PREVIEW = 'twitch-7tv-lite:preview-draft-emote';
const REFRESH = 'twitch-7tv-lite:refresh-draft-emotes';
const IMAGE_REQUEST = {
  request: 'twitch-7tv-lite:draft-emote-image',
  response: 'twitch-7tv-lite:draft-emote-image-data',
};
const EMOTE_CODE = /^[^\s\p{Cc}]{1,100}$/u;
const IMAGE_SOURCES = [
  { provider: 'sevenTV', pattern: /^https:\/\/cdn\.7tv\.app\/emote\/[a-z\d-]+\/[a-z\d_.-]+$/i },
  {
    provider: 'betterTTV',
    pattern: /^https:\/\/cdn\.betterttv\.net\/emote\/[a-z\d-]+\/[a-z\d_.-]+$/i,
  },
  {
    provider: 'ffz',
    pattern: /^https:\/\/cdn\.frankerfacez\.com\/emote\/[1-9]\d*\/(?:animated\/)?[124]$/,
  },
];
const TWITCH_EMOTE_FRAGMENT = 6;

type EmoteImageLookup = (code: string) => string | undefined;

export function connectTwitchDraftEmotes(
  input: HTMLElement,
  signal: AbortSignal,
  findImage: EmoteImageLookup,
): (() => void) | undefined {
  if (!input.matches(SLATE_INPUT)) {
    return;
  }
  input.addEventListener(
    IMAGE_REQUEST.request,
    (event) => {
      const code: unknown = (event as CustomEvent<unknown>).detail;
      if (event.target !== input || typeof code !== 'string' || !EMOTE_CODE.test(code)) {
        return;
      }
      const image = findImage(code);
      if (image) {
        input.dispatchEvent(new CustomEvent(IMAGE_REQUEST.response, { detail: image }));
      }
    },
    { signal },
  );
  signal.addEventListener('abort', () => input.dispatchEvent(new Event(DETACH)), { once: true });
  const attach = () => {
    input.dispatchEvent(new Event(ATTACH, { bubbles: true }));
  };
  attach();
  return attach;
}

export function previewTwitchDraftEmote(input: HTMLElement, code: string): void {
  input.dispatchEvent(new CustomEvent(PREVIEW, { detail: code }));
}

interface DraftSettings {
  enabled: boolean;
  loadingProviders: readonly string[];
}

export function refreshTwitchDraftEmotes(input: HTMLElement, settings: DraftSettings): void {
  input.dispatchEvent(new CustomEvent(REFRESH, { detail: settings }));
}

type SlateEntry = [unknown, SlatePath];

function draftEmoteData(code: string, image: string) {
  return {
    type: TWITCH_EMOTE_FRAGMENT,
    // Twitch reads the image sources directly when the fragment has no Twitch emote ID.
    content: { alt: code, images: { themed: false, sources: { '1x': image } } },
  };
}

function twitchDraftEmote(word: DraftWord, image: string) {
  const code = word.tclDraftText.text;
  return {
    type: 'emote',
    emoteName: code,
    ...word,
    emoteData: draftEmoteData(code, image),
    children: [{ type: 'text', text: '' }],
  } as const;
}

type TwitchDraftEmote = ReturnType<typeof twitchDraftEmote>;

interface SlateEditor extends SlateHistoryEditor {
  operations: Operation[];
  insertText(text: string): void;
  insertFragment(fragment: unknown[], options?: unknown): void;
  leaf(path: SlatePath): [SlateText, SlatePath];
  isInline(node: TwitchDraftEmote): boolean;
  isVoid(node: TwitchDraftEmote): boolean;
  insertNodes(
    node: TwitchDraftEmote | SlateText,
    options: { at: SlateRange | SlatePath; select: false },
  ): void;
  removeNodes(options: { at: SlatePath }): void;
  setNodes(props: Pick<TwitchDraftEmote, 'emoteData'>, options: { at: SlatePath }): void;
  nodes(options: { at: SlatePath; match: (node: unknown) => boolean }): Iterable<SlateEntry>;
  normalizeNode(entry: SlateEntry, options?: unknown): void;
}

const editorMethods = [
  'insertText',
  'insertFragment',
  'leaf',
  'isInline',
  'isVoid',
  'insertNodes',
  'removeNodes',
  'setNodes',
  'nodes',
  'normalizeNode',
  'withoutNormalizing',
] as const satisfies readonly (keyof SlateEditor)[];

const historyMethods = [
  'apply',
  'select',
  'undo',
  'redo',
  'writeHistory',
] as const satisfies readonly (keyof SlateHistoryEditor)[];

function isSlateEditor(value: unknown): value is SlateEditor {
  if (!isRecord(value)) {
    return false;
  }
  if (!Array.isArray(value.children) || !Array.isArray(value.operations)) {
    return false;
  }
  if (!editorMethods.every((method) => typeof value[method] === 'function')) {
    return false;
  }
  if (!isRecord(value.history)) {
    return false;
  }
  if (!Array.isArray(value.history.undos) || !Array.isArray(value.history.redos)) {
    return false;
  }
  return historyMethods.every((method) => typeof value[method] === 'function');
}

function findSlateEditor(input: HTMLElement): SlateEditor | undefined {
  for (const { editor } of reactProps(input)) {
    if (isSlateEditor(editor)) {
      return editor;
    }
  }
}

function lastInsertedText(editor: SlateEditor, from = 0): string | undefined {
  for (let index = editor.operations.length - 1; index >= from; index--) {
    const operation = editor.operations[index];
    if (operation.type === 'insert_text') {
      return operation.text;
    }
  }
}

function imageProvider(url: string): string | undefined {
  return IMAGE_SOURCES.find(({ pattern }) => pattern.test(url))?.provider;
}

function readImage(value: unknown): string | undefined {
  if (typeof value === 'string' && imageProvider(value)) {
    return value;
  }
}

function restoreDraftText(editor: SlateEditor, path: SlatePath, text: SlateText): void {
  const next = [...path];
  next[next.length - 1]++;
  editor.insertNodes(text, { at: path, select: false });
  editor.removeNodes({ at: next });
}

function currentImage(node: unknown): string | undefined {
  if (!isRecord(node) || !isRecord(node.emoteData)) {
    return;
  }
  const { content } = node.emoteData;
  if (isRecord(content) && isRecord(content.images) && isRecord(content.images.sources)) {
    const image = content.images.sources['1x'];
    if (typeof image === 'string') {
      return image;
    }
  }
}

function resolveDraftImage(
  code: string,
  previous: string | undefined,
  settings: DraftSettings,
  findImage: EmoteImageLookup,
): string | undefined {
  if (!settings.enabled) {
    return;
  }
  const image = findImage(code);
  if (image || !previous) {
    return image;
  }
  // A set can be temporarily empty while switching channels.
  const provider = imageProvider(previous);
  if (provider && settings.loadingProviders.includes(provider)) {
    return previous;
  }
}

function restoreDraftParagraphs(editor: SlateEditor, missing: ReadonlySet<DraftWord>): void {
  const { children, selection } = editor;
  for (const [index, paragraph] of children.entries()) {
    if (!('children' in paragraph)) {
      continue;
    }
    if (!paragraph.children.some((node) => isDraftWord(node) && missing.has(node))) {
      continue;
    }
    // Keep a single reversible replacement per affected paragraph, even for
    // a draft containing hundreds of previews.
    const node = { ...paragraph, children: showDraftText(paragraph.children, missing) };
    editor.apply({ type: 'remove_node', path: [index], node: paragraph });
    editor.apply({ type: 'insert_node', path: [index], node });
  }
  if (selection) {
    editor.select(moveDraftSelection(selection, children, editor.children));
  }
}

function syncDraftPreviews(
  editor: SlateEditor,
  display: DraftDisplay,
  settings: DraftSettings,
  findImage: EmoteImageLookup,
): void {
  if (settings.enabled) {
    display.restorePreviews((code) => Boolean(findImage(code)));
  }
  const images: { path: SlatePath; emoteData: TwitchDraftEmote['emoteData'] }[] = [];
  const missing = new Set<DraftWord>();
  const previews = editor.nodes({
    at: [],
    match: (node) => isRecord(node) && node.type === 'emote',
  });
  for (const [node, path] of previews) {
    if (!isDraftWord(node)) {
      continue;
    }
    const text = node.tclDraftText;
    const previous = currentImage(node);
    const image = resolveDraftImage(text.text, previous, settings, findImage);
    if (!image) {
      missing.add(node);
    } else if (image !== previous) {
      images.push({ path, emoteData: draftEmoteData(text.text, image) });
    }
  }
  if (images.length) {
    display.updateImages(() => {
      for (const { path, emoteData } of images) {
        editor.setNodes({ emoteData }, { at: path });
      }
    });
  }
  if (missing.size) {
    const codes = Array.from(missing, (word) => word.tclDraftText.text);
    display.showText(codes, () => restoreDraftParagraphs(editor, missing));
  }
}

function leafText(node: unknown): string | undefined {
  if (isRecord(node) && typeof node.text === 'string') {
    return node.text;
  }
}

function isWholeDraftWord(children: readonly unknown[], index: number, word: DraftWord): boolean {
  const before = leafText(children[index - 1]);
  if (before && !/[ \n]$/u.test(before)) {
    return false;
  }

  // Replacing a selection can leave several empty text leaves until Slate normalizes them.
  for (let next = index + 1; next < children.length; next++) {
    const text = leafText(children[next]);
    if (text !== '') {
      return text !== undefined && /^[ \n]/u.test(text);
    }
  }

  // Pasting can complete the last word without a space. For typed words,
  // deleting the space must still turn the preview back into editable text.
  return word.tclDraftEnd === true;
}

function keepDraftWordBoundaries(editor: SlateEditor, signal: AbortSignal): void {
  const normalize = editor.normalizeNode;
  const normalizeDraft = (entry: SlateEntry, options?: unknown) => {
    const [node, path] = entry;
    if (isRecord(node) && Array.isArray(node.children)) {
      const children: unknown[] = node.children;
      for (const [index, child] of children.entries()) {
        if (!isDraftWord(child) || isWholeDraftWord(children, index, child)) {
          continue;
        }

        // Twitch adds separators around its emote nodes when it reads the draft.
        editor.withoutNormalizing(() =>
          restoreDraftText(editor, [...path, index], child.tclDraftText),
        );
        return;
      }
    }
    normalize.call(editor, entry, options);
  };
  editor.normalizeNode = normalizeDraft;
  signal.addEventListener(
    'abort',
    () => {
      if (editor.normalizeNode === normalizeDraft) {
        editor.normalizeNode = normalize;
      }
    },
    { once: true },
  );
}

function draftPreview(
  editor: SlateEditor,
  word: DraftWord,
  findImage: EmoteImageLookup,
): TwitchDraftEmote | undefined {
  const code = word.tclDraftText.text;
  if (!EMOTE_CODE.test(code)) {
    return;
  }
  const image = findImage(code);
  if (!image) {
    return;
  }
  const emote = twitchDraftEmote(word, image);
  if (editor.isInline(emote) && editor.isVoid(emote)) {
    return emote;
  }
}

function previewPastedText(
  editor: SlateEditor,
  node: unknown,
  findImage: EmoteImageLookup,
): unknown[] {
  if (!isRecord(node) || typeof node.text !== 'string') {
    return [node];
  }
  const parts: unknown[] = [];
  let textStart = 0;
  // Twitch adds a space next to a preview unless the separator is a space or LF.
  // Leave words touching other whitespace as text so copying preserves the original.
  for (const match of node.text.matchAll(/[^ \n]+/gu)) {
    const code = match[0];
    const end = match.index + code.length;
    const tclDraftText = { ...node, text: code };
    const word: DraftWord =
      end === node.text.length ? { tclDraftText, tclDraftEnd: true } : { tclDraftText };
    const emote = draftPreview(editor, word, findImage);
    if (!emote) {
      continue;
    }
    if (match.index > textStart) {
      parts.push({ ...node, text: node.text.slice(textStart, match.index) });
    }
    textStart = end;
    parts.push(emote);
  }
  if (!parts.length) {
    return [node];
  }
  // Slate selects the end of the last leaf. Keep an empty text leaf after a final emote.
  parts.push({ ...node, text: node.text.slice(textStart) });
  return parts;
}

function previewCompletedWord(editor: SlateEditor, findImage: EmoteImageLookup): void {
  const selection = editor.selection;
  if (!selection) {
    return;
  }
  const { anchor, focus } = selection;
  if (
    anchor.offset !== focus.offset ||
    anchor.path.length !== focus.path.length ||
    anchor.path.some((index, depth) => index !== focus.path[depth])
  ) {
    return;
  }
  const [leaf] = editor.leaf(focus.path);
  const code = /(?:^|[ \n])(\S+) $/u.exec(leaf.text.slice(0, focus.offset))?.[1];
  if (!code) {
    return;
  }
  const emote = draftPreview(editor, { tclDraftText: { ...leaf, text: code } }, findImage);
  if (!emote) {
    return;
  }
  const end = focus.offset - 1;
  // Replace the word in the same Slate change as its trailing space, keeping the caret after it.
  editor.insertNodes(emote, {
    at: {
      anchor: { path: focus.path, offset: end - code.length },
      focus: { path: focus.path, offset: end },
    },
    select: false,
  });
}

function connectDraftInsertions(
  editor: SlateEditor,
  signal: AbortSignal,
  {
    canPreview,
    findImage,
    recordPaste,
  }: {
    canPreview: () => boolean;
    findImage: EmoteImageLookup;
    recordPaste: DraftHistory['recordPaste'];
  },
): void {
  const { insertText, insertFragment } = editor;
  const insertAndPreview = (text: string) => {
    const previous = editor.operations.length;
    insertText.call(editor, text);
    if (!canPreview() || text !== ' ' || lastInsertedText(editor, previous) !== ' ') {
      return;
    }
    previewCompletedWord(editor, findImage);
  };

  // Twitch has already applied its length limit and parsed native emotes.
  // Pass the fragment to Slate once so the whole paste remains one undoable edit.
  const pasteAndPreview = (fragment: unknown[], options?: unknown) => {
    if (signal.aborted) {
      insertFragment.call(editor, fragment, options);
      return;
    }
    const nodes = canPreview()
      ? fragment.flatMap((node) => previewPastedText(editor, node, findImage))
      : fragment;
    recordPaste(nodes, () => insertFragment.call(editor, nodes, options));
  };

  editor.insertText = insertAndPreview;
  editor.insertFragment = pasteAndPreview;
  signal.addEventListener(
    'abort',
    () => {
      if (editor.insertText === insertAndPreview) {
        editor.insertText = insertText;
      }
      if (editor.insertFragment === pasteAndPreview) {
        editor.insertFragment = insertFragment;
      }
    },
    { once: true },
  );
}

export function installTwitchDraftEmotes(): void {
  const connected = new WeakMap<HTMLElement, SlateEditor>();
  document.addEventListener(ATTACH, (event) => {
    const input = event.target;
    if (!(input instanceof HTMLElement)) {
      return;
    }
    const editor = input.matches(SLATE_INPUT) ? findSlateEditor(input) : undefined;
    const previous = connected.get(input);
    if (previous === editor) {
      return;
    }
    if (previous) {
      input.dispatchEvent(new Event(DETACH));
    }
    if (!editor) {
      return;
    }

    connected.set(input, editor);
    const lifetime = new AbortController();
    const { signal } = lifetime;
    const findImage = (code: string) => requestPageData(input, IMAGE_REQUEST, readImage, code);
    // Restore the editor methods on detach unless Twitch has since replaced them.
    keepDraftWordBoundaries(editor, signal);
    let settings: DraftSettings = { enabled: true, loadingProviders: [] };
    const { refresh, recordPaste } = connectDraftHistory(editor, signal, (display) =>
      syncDraftPreviews(editor, display, settings, findImage),
    );
    let composing = false;
    input.addEventListener('compositionstart', () => (composing = true), { signal });
    input.addEventListener(
      'compositionend',
      () => {
        composing = false;
        refresh();
      },
      { signal },
    );

    const canPreview = () => settings.enabled && !signal.aborted && !composing;
    connectDraftInsertions(editor, signal, { canPreview, findImage, recordPaste });

    input.addEventListener(
      PREVIEW,
      (event) => {
        const code: unknown = (event as CustomEvent<unknown>).detail;
        if (!settings.enabled || event.target !== input || typeof code !== 'string') {
          return;
        }
        if (lastInsertedText(editor)?.trim() !== code) {
          return;
        }
        previewCompletedWord(editor, (word) => {
          if (word === code) {
            return findImage(word);
          }
        });
      },
      { signal },
    );
    input.addEventListener(
      REFRESH,
      (event) => {
        const detail: unknown = (event as CustomEvent<unknown>).detail;
        if (event.target !== input || !isRecord(detail)) {
          return;
        }
        const { enabled, loadingProviders } = detail;
        if (typeof enabled !== 'boolean' || !Array.isArray(loadingProviders)) {
          return;
        }
        settings = {
          enabled,
          loadingProviders: loadingProviders.filter((provider) => typeof provider === 'string'),
        };
        if (!composing) {
          refresh();
        }
      },
      { signal },
    );
    input.addEventListener(
      DETACH,
      () => {
        lifetime.abort();
        connected.delete(input);
      },
      { once: true, signal },
    );
  });
}
