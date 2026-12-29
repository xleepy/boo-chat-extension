import type { EmoteThumbnail } from '@/entities/emote';
import { EMOTE_CODE } from './completion-query';

const NATIVE_LIST =
  '.autocomplete-match-list, [data-a-target="chat-input-autocomplete"], .chat-autocomplete-list, .chat-autocomplete';
const NATIVE_OPTION = ':is(button, [role="option"])';
const SELECTABLE_OPTION = `${NATIVE_OPTION}:not(:disabled, [aria-disabled="true"])`;
const SUPPRESSION_ATTRIBUTE = 'data-tcl-hide-native-suggestions';
const OPTION_ATTRIBUTE = 'data-tcl-native-option';
const TWITCH_IMAGE = /^https:\/\/static-cdn\.jtvnw\.net\/emoticons\/v[12]\//;

function isVisible(element: HTMLElement): boolean {
  return !element.closest('[hidden]') && element.checkVisibility({ visibilityProperty: true });
}

function visibleNativeOptions(scope: HTMLElement, selector: string): HTMLElement[] {
  const options = scope.querySelectorAll<HTMLElement>(`:scope :is(${NATIVE_LIST}) ${selector}`);
  if (!options.length) {
    return [];
  }

  // Read Twitch's own visibility by briefly removing Boo's CSS suppression.
  // The suppression attribute is outside the suggestion observer's filter.
  const suppressed = scope.hasAttribute(SUPPRESSION_ATTRIBUTE);
  if (suppressed) {
    scope.removeAttribute(SUPPRESSION_ATTRIBUTE);
  }
  try {
    return [...options].filter(isVisible);
  } finally {
    if (suppressed) {
      scope.toggleAttribute(SUPPRESSION_ATTRIBUTE, true);
    }
  }
}

function hasEmoteImage(option: HTMLElement): boolean {
  return option
    .querySelectorAll('img')
    .values()
    .some((image) => isVisible(image) && twitchImage(image) !== undefined);
}

export class NativeCompletionSuppression {
  private marked?: readonly HTMLElement[];

  constructor(private readonly scope: HTMLElement) {}

  refresh(emoteQuery: boolean): void {
    this.clearMarks();
    if (emoteQuery) {
      this.scope.toggleAttribute(SUPPRESSION_ATTRIBUTE, true);
      return;
    }
    if (!this.scope.hasAttribute(SUPPRESSION_ATTRIBUTE)) {
      return;
    }

    // Read Twitch's own styles before deciding which rows still need hiding.
    this.scope.removeAttribute(SUPPRESSION_ATTRIBUTE);
    const options = visibleNativeOptions(this.scope, NATIVE_OPTION);
    const emotes = new Set(options.filter(hasEmoteImage));
    if (!emotes.size) {
      return;
    }

    // Twitch can replace a list one row at a time or mount a second list first.
    if (emotes.size < options.length) {
      this.marked = options;
      for (const option of options) {
        option.setAttribute(OPTION_ATTRIBUTE, emotes.has(option) ? 'emote' : 'keep');
      }
    }
    this.scope.toggleAttribute(SUPPRESSION_ATTRIBUTE, true);
  }

  clear(): void {
    this.scope.removeAttribute(SUPPRESSION_ATTRIBUTE);
    this.clearMarks();
  }

  private clearMarks(): void {
    if (!this.marked) {
      return;
    }
    // Twitch may detach and reuse an option outside the current editor.
    for (const option of this.marked) {
      option.removeAttribute(OPTION_ATTRIBUTE);
    }
    this.marked = undefined;
  }
}

export function hasNativeCompletion(scope: HTMLElement): boolean {
  return visibleNativeOptions(scope, SELECTABLE_OPTION).length > 0;
}

function twitchImage(image: HTMLImageElement): string | undefined {
  let firstCandidate: string | undefined;
  // React can reuse the image while currentSrc still refers to the previous option.
  for (const candidate of image.srcset.split(',')) {
    const [source, density] = candidate.trim().split(/\s+/u);
    let url = source;
    if (source.startsWith('//')) {
      url = `https:${source}`;
    }
    if (!TWITCH_IMAGE.test(url)) {
      continue;
    }
    if (density?.endsWith('x') && Number(density.slice(0, -1)) === 2) {
      return url;
    }
    firstCandidate ??= url;
  }
  if (firstCandidate) {
    return firstCandidate;
  }
  if (TWITCH_IMAGE.test(image.src)) {
    return image.src;
  }
}

export interface TwitchMatch {
  emote: EmoteThumbnail;
  startsWithPrefix: boolean;
}

export function* readTwitchMatches(scope: HTMLElement, prefix: string): Iterable<TwitchMatch> {
  for (const option of visibleNativeOptions(scope, SELECTABLE_OPTION)) {
    const image = option.querySelector('img');
    if (!image) {
      continue;
    }
    let code = image.alt.trim();
    const replacement = option.dataset.aTarget?.trim();
    if (replacement && replacement === option.textContent?.trim()) {
      code = replacement;
    }
    if (!EMOTE_CODE.test(code)) {
      continue;
    }
    // Twitch can still show options for the previous query. Skip their images entirely.
    const index = code.toLowerCase().indexOf(prefix);
    if (index < 0) {
      continue;
    }
    const source = twitchImage(image);
    if (!source) {
      continue;
    }
    const emote = {
      code,
      image: source,
      stillImage: source.replace(/\/(?:animated|default)\//, '/static/'),
      width: 28,
      height: 28,
    };
    yield { emote, startsWithPrefix: index === 0 };
  }
}

export function nativeCompletionChanged(record: MutationRecord): boolean {
  let target: Element | null = record.target.parentElement;
  if (record.target instanceof Element) {
    target = record.target;
  }
  if (target?.closest(NATIVE_LIST)) {
    return true;
  }
  if (record.type === 'attributes' && target?.querySelector(NATIVE_LIST)) {
    return true;
  }
  return [...record.addedNodes, ...record.removedNodes].some(
    (node) =>
      node instanceof Element && (node.matches(NATIVE_LIST) || node.querySelector(NATIVE_LIST)),
  );
}
