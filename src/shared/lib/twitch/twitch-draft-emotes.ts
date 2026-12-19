import { isRecord } from '../validation';
import { requestPageData } from './page-events';
import { EDITOR } from './twitch-dom';
import { connectDraftHistory } from './twitch-draft-history';
import type { SlateHistoryEditor, SlateOperation } from './twitch-draft-history';
import { reactProps } from './twitch-react';

const SLATE_INPUT = EDITOR + '[data-slate-editor="true"]';
const ATTACH = 'twitch-7tv-lite:attach-draft-emotes';
const DETACH = 'twitch-7tv-lite:detach-draft-emotes';
const PREVIEW = 'twitch-7tv-lite:preview-draft-emote';
const SET_ENABLED = 'twitch-7tv-lite:set-draft-emotes';
const IMAGE_REQUEST = {
  request: 'twitch-7tv-lite:draft-emote-image',
  response: 'twitch-7tv-lite:draft-emote-image-data',
};
const EMOTE_CODE = /^[^\s\p{Cc}]{1,100}$/u;
const CDN_IMAGE =
  /^https:\/\/(?:cdn\.7tv\.app|cdn\.betterttv\.net)\/emote\/[a-z\d-]+\/[a-z\d_.-]+$/i;
const FFZ_IMAGE = /^https:\/\/cdn\.frankerfacez\.com\/emote\/[1-9]\d*\/(?:animated\/)?[124]$/;
const TWITCH_EMOTE_FRAGMENT = 6;

type EmoteImageLookup = (code: string) => string | undefined;

export function connectTwitchDraftEmotes(
  input: HTMLElement,
  signal: AbortSignal,
  findImage: EmoteImageLookup,
): void {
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
  input.dispatchEvent(new Event(ATTACH, { bubbles: true }));
}

export function previewTwitchDraftEmote(input: HTMLElement, code: string): void {
  input.dispatchEvent(new CustomEvent(PREVIEW, { detail: code }));
}

export function setTwitchDraftEmotesEnabled(input: HTMLElement, enabled: boolean): void {
  input.dispatchEvent(new CustomEvent(SET_ENABLED, { detail: enabled }));
}

type SlatePath = number[];
type SlateEntry = [unknown, SlatePath];

interface SlatePoint {
  path: SlatePath;
  offset: number;
}

interface SlateRange {
  anchor: SlatePoint;
  focus: SlatePoint;
}

interface SlateText {
  text: string;
}

function twitchDraftEmote(text: SlateText, image: string) {
  return {
    type: 'emote',
    emoteName: text.text,
    tclDraftText: text,
    emoteData: {
      type: TWITCH_EMOTE_FRAGMENT,
      // Twitch reads the image sources directly when the fragment has no Twitch emote ID.
      content: { alt: text.text, images: { themed: false, sources: { '1x': image } } },
    },
    children: [{ type: 'text', text: '' }],
  } as const;
}

type TwitchDraftEmote = ReturnType<typeof twitchDraftEmote>;

interface SlateEditor extends SlateHistoryEditor {
  children: unknown[];
  selection: SlateRange | null;
  operations: SlateOperation[];
  insertText(text: string): void;
  leaf(path: SlatePath): [SlateText, SlatePath];
  isInline(node: TwitchDraftEmote): boolean;
  isVoid(node: TwitchDraftEmote): boolean;
  insertNodes(
    node: TwitchDraftEmote | SlateText,
    options: { at: SlateRange | SlatePath; select: false },
  ): void;
  removeNodes(options: { at: SlatePath }): void;
  nodes(options: { at: SlatePath; match: (node: unknown) => boolean }): Iterable<SlateEntry>;
  normalizeNode(entry: SlateEntry, options?: unknown): void;
  withoutNormalizing(action: () => void): void;
}

function isSlateEditor(value: unknown): value is SlateEditor {
  return (
    isRecord(value) &&
    Array.isArray(value.children) &&
    Array.isArray(value.operations) &&
    typeof value.insertText === 'function' &&
    typeof value.leaf === 'function' &&
    typeof value.isInline === 'function' &&
    typeof value.isVoid === 'function' &&
    typeof value.insertNodes === 'function' &&
    typeof value.removeNodes === 'function' &&
    typeof value.nodes === 'function' &&
    typeof value.normalizeNode === 'function' &&
    typeof value.withoutNormalizing === 'function' &&
    isRecord(value.history) &&
    Array.isArray(value.history.undos) &&
    Array.isArray(value.history.redos) &&
    typeof value.apply === 'function' &&
    typeof value.undo === 'function' &&
    typeof value.redo === 'function' &&
    typeof value.writeHistory === 'function'
  );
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

function readImage(value: unknown): string | undefined {
  if (typeof value !== 'string') {
    return;
  }
  if (CDN_IMAGE.test(value) || FFZ_IMAGE.test(value)) {
    return value;
  }
}

function readDraftText(node: unknown): SlateText | undefined {
  if (!isRecord(node) || node.type !== 'emote' || typeof node.emoteName !== 'string') {
    return;
  }
  const { tclDraftText, emoteName } = node;
  if (isRecord(tclDraftText) && tclDraftText.text === emoteName) {
    return { ...tclDraftText, text: emoteName };
  }
}

function restoreDraftText(editor: SlateEditor, path: SlatePath, text: SlateText): void {
  const next = [...path];
  next[next.length - 1]++;
  editor.insertNodes(text, { at: path, select: false });
  editor.removeNodes({ at: next });
}

function restoreAllDraftText(editor: SlateEditor): void {
  const previews = Array.from(
    editor.nodes({ at: [], match: (node) => Boolean(readDraftText(node)) }),
  );
  if (!previews.length) {
    return;
  }
  editor.withoutNormalizing(() => {
    for (const [node, path] of previews.reverse()) {
      const text = readDraftText(node);
      if (text) {
        restoreDraftText(editor, path, text);
      }
    }
  });
}

function leafText(node: unknown): string | undefined {
  if (isRecord(node) && typeof node.text === 'string') {
    return node.text;
  }
}

function keepDraftWordBoundaries(editor: SlateEditor, signal: AbortSignal): void {
  const normalize = editor.normalizeNode;
  const normalizeDraft = (entry: SlateEntry, options?: unknown) => {
    const [node, path] = entry;
    if (isRecord(node) && Array.isArray(node.children)) {
      const children: unknown[] = node.children;
      for (const [index, child] of children.entries()) {
        const text = readDraftText(child);
        if (!text) {
          continue;
        }
        const before = leafText(children[index - 1]) ?? '';
        const after = leafText(children[index + 1]) ?? '';
        const startsWord = !before || /\s$/u.test(before);
        const hasTrailingSpace = /^\s/u.test(after);
        if (startsWord && hasTrailingSpace) {
          continue;
        }

        // Twitch adds separators around its emote nodes when it reads the draft.
        editor.withoutNormalizing(() => restoreDraftText(editor, [...path, index], text));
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
  const code = /(?:^|\s)(\S+) $/u.exec(leaf.text.slice(0, focus.offset))?.[1];
  if (!code || !EMOTE_CODE.test(code)) {
    return;
  }
  const image = findImage(code);
  if (!image) {
    return;
  }

  const emote = twitchDraftEmote({ ...leaf, text: code }, image);
  if (!editor.isInline(emote) || !editor.isVoid(emote)) {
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

export function installTwitchDraftEmotes(): void {
  const connected = new WeakSet<HTMLElement>();
  document.addEventListener(ATTACH, (event) => {
    const input = event.target;
    if (!(input instanceof HTMLElement) || !input.matches(SLATE_INPUT) || connected.has(input)) {
      return;
    }
    const editor = findSlateEditor(input);
    if (!editor) {
      return;
    }

    connected.add(input);
    const lifetime = new AbortController();
    const { signal } = lifetime;
    const findImage = (code: string) => requestPageData(input, IMAGE_REQUEST, readImage, code);
    keepDraftWordBoundaries(editor, signal);
    const history = connectDraftHistory(editor, signal, () => restoreAllDraftText(editor));
    let composing = false;
    input.addEventListener('compositionstart', () => (composing = true), { signal });
    input.addEventListener('compositionend', () => (composing = false), { signal });

    const insertText = editor.insertText;
    const insertAndPreview = (text: string) => {
      const previous = editor.operations.length;
      insertText.call(editor, text);
      const canPreview = history.enabled && !signal.aborted && !composing;
      if (!canPreview || text !== ' ' || lastInsertedText(editor, previous) !== ' ') {
        return;
      }
      previewCompletedWord(editor, findImage);
    };
    editor.insertText = insertAndPreview;

    input.addEventListener(
      PREVIEW,
      (event) => {
        const code: unknown = (event as CustomEvent<unknown>).detail;
        if (!history.enabled || event.target !== input || typeof code !== 'string') {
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
      SET_ENABLED,
      (event) => {
        const enabled: unknown = (event as CustomEvent<unknown>).detail;
        if (event.target === input && typeof enabled === 'boolean') {
          history.setEnabled(enabled);
        }
      },
      { signal },
    );
    input.addEventListener(
      DETACH,
      () => {
        lifetime.abort();
        connected.delete(input);
        if (editor.insertText === insertAndPreview) {
          editor.insertText = insertText;
        }
      },
      { once: true, signal },
    );
  });
}
