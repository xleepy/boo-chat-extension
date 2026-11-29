import { isRecord } from '../validation';
import { requestPageData } from './page-events';
import { EDITOR } from './twitch-dom';
import { reactProps } from './twitch-react';

const SLATE_INPUT = EDITOR + '[data-slate-editor="true"]';
const ATTACH = 'twitch-7tv-lite:attach-draft-emotes';
const DETACH = 'twitch-7tv-lite:detach-draft-emotes';
const PREVIEW = 'twitch-7tv-lite:preview-draft-emote';
const IMAGE_REQUEST = {
  request: 'twitch-7tv-lite:draft-emote-image',
  response: 'twitch-7tv-lite:draft-emote-image-data',
};
const EMOTE_CODE = /^[^\s\p{Cc}]{1,100}$/u;
const CDN_IMAGE =
  /^https:\/\/(?:cdn\.7tv\.app|cdn\.betterttv\.net)\/emote\/[a-z\d-]+\/[a-z\d_.-]+$/i;
const TWITCH_EMOTE_FRAGMENT = 6;

type EmoteImageLookup = (code: string) => string | undefined;

export function connectTwitchDraftEmotes(
  input: HTMLElement,
  signal: AbortSignal,
  findImage: EmoteImageLookup,
): void {
  if (!input.matches(SLATE_INPUT)) return;
  input.addEventListener(
    IMAGE_REQUEST.request,
    (event) => {
      const code: unknown = (event as CustomEvent<unknown>).detail;
      if (event.target !== input || typeof code !== 'string' || !EMOTE_CODE.test(code)) return;
      const image = findImage(code);
      if (image) input.dispatchEvent(new CustomEvent(IMAGE_REQUEST.response, { detail: image }));
    },
    { signal },
  );
  signal.addEventListener('abort', () => input.dispatchEvent(new Event(DETACH)), { once: true });
  input.dispatchEvent(new Event(ATTACH, { bubbles: true }));
}

export function previewTwitchDraftEmote(input: HTMLElement, code: string, image: string): void {
  input.dispatchEvent(new CustomEvent(PREVIEW, { detail: { code, image } }));
}

interface SlatePoint {
  path: number[];
  offset: number;
}

interface SlateRange {
  anchor: SlatePoint;
  focus: SlatePoint;
}

function twitchDraftEmote(code: string, image: string) {
  return {
    type: 'emote',
    emoteName: code,
    emoteData: {
      type: TWITCH_EMOTE_FRAGMENT,
      // Twitch reads the image sources directly when the fragment has no Twitch emote ID.
      content: { alt: code, images: { themed: false, sources: { '1x': image } } },
    },
    children: [{ type: 'text', text: '' }],
  } as const;
}

type TwitchDraftEmote = ReturnType<typeof twitchDraftEmote>;

interface SlateEditor {
  children: unknown[];
  selection: SlateRange | null;
  operations: { type: string; text?: string }[];
  insertText(text: string): void;
  leaf(path: number[]): [{ text: string }, number[]];
  isInline(node: TwitchDraftEmote): boolean;
  isVoid(node: TwitchDraftEmote): boolean;
  insertNodes(node: TwitchDraftEmote, options: { at: SlateRange; select: false }): void;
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
    typeof value.insertNodes === 'function'
  );
}

function findSlateEditor(input: HTMLElement): SlateEditor | undefined {
  for (const { editor } of reactProps(input)) {
    if (isSlateEditor(editor)) return editor;
  }
}

function lastInsertedText(editor: SlateEditor, from = 0): string | undefined {
  for (let index = editor.operations.length - 1; index >= from; index--) {
    const operation = editor.operations[index];
    if (operation.type === 'insert_text') return operation.text;
  }
}

function readImage(value: unknown): string | undefined {
  if (typeof value === 'string' && CDN_IMAGE.test(value)) return value;
}

function previewCompletedWord(editor: SlateEditor, findImage: EmoteImageLookup): void {
  const selection = editor.selection;
  if (!selection) return;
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
  if (!code || !EMOTE_CODE.test(code)) return;
  const image = findImage(code);
  if (!image) return;

  const emote = twitchDraftEmote(code, image);
  if (!editor.isInline(emote) || !editor.isVoid(emote)) return;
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
    if (!(input instanceof HTMLElement) || !input.matches(SLATE_INPUT) || connected.has(input))
      return;
    const editor = findSlateEditor(input);
    if (!editor) return;

    connected.add(input);
    const lifetime = new AbortController();
    const { signal } = lifetime;
    let composing = false;
    input.addEventListener('compositionstart', () => (composing = true), { signal });
    input.addEventListener('compositionend', () => (composing = false), { signal });

    const insertText = editor.insertText;
    const insertAndPreview = (text: string) => {
      const previous = editor.operations.length;
      insertText.call(editor, text);
      if (text !== ' ' || signal.aborted || composing || lastInsertedText(editor, previous) !== ' ')
        return;
      previewCompletedWord(editor, (code) =>
        requestPageData(input, IMAGE_REQUEST, readImage, code),
      );
    };
    editor.insertText = insertAndPreview;

    input.addEventListener(
      PREVIEW,
      (event) => {
        const detail: unknown = (event as CustomEvent<unknown>).detail;
        if (event.target !== input || !isRecord(detail) || typeof detail.code !== 'string') return;
        const { code } = detail;
        const image = readImage(detail.image);
        if (!image || lastInsertedText(editor)?.trim() !== code) return;
        previewCompletedWord(editor, (word) => (word === code ? image : undefined));
      },
      { signal },
    );
    input.addEventListener(
      DETACH,
      () => {
        lifetime.abort();
        connected.delete(input);
        if (editor.insertText === insertAndPreview) editor.insertText = insertText;
      },
      { once: true, signal },
    );
  });
}
