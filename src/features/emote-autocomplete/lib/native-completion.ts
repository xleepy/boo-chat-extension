import type { EmoteThumbnail } from '@/entities/emote';
import { chatInputScope } from '@/shared/lib/twitch';
import { EMOTE_CODE } from './completion-query';

const LIST_CLASSES = ['autocomplete-match-list', 'chat-autocomplete-list', 'chat-autocomplete'];
const LIST_TARGET = 'chat-input-autocomplete';
const NATIVE_LIST = [
  ...LIST_CLASSES.map((name) => '.' + name),
  `[data-a-target="${LIST_TARGET}"]`,
].join(', ');
const NATIVE_OPTION = ':is(button, [role="option"])';
const SELECTABLE_OPTION = `${NATIVE_OPTION}:not(:disabled, [aria-disabled="true"])`;
const SUPPRESSION_ATTRIBUTE = 'data-tcl-hide-native-suggestions';
const OPTION_ATTRIBUTE = 'data-tcl-native-option';
const TWITCH_IMAGE = /^https:\/\/static-cdn\.jtvnw\.net\/emoticons\/v[12]\//;

function isVisible(element: HTMLElement): boolean {
  return !element.closest('[hidden]') && element.checkVisibility({ visibilityProperty: true });
}

function* visibleNativeOptions(scope: HTMLElement, selector: string) {
  const options = scope.querySelectorAll<HTMLElement>(`:scope :is(${NATIVE_LIST}) ${selector}`);
  if (!options.length) {
    return;
  }

  // Read Twitch's own visibility by briefly removing Boo's CSS suppression.
  // The suppression attribute is outside the suggestion observer's filter.
  const suppressed = scope.hasAttribute(SUPPRESSION_ATTRIBUTE);
  if (suppressed) {
    scope.removeAttribute(SUPPRESSION_ATTRIBUTE);
  }
  try {
    for (const option of options) {
      const owner = chatInputScope(option, scope);
      if ((!owner || owner === scope) && isVisible(option)) {
        yield option;
      }
    }
  } finally {
    if (suppressed) {
      scope.toggleAttribute(SUPPRESSION_ATTRIBUTE, true);
    }
  }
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
    const options = [...visibleNativeOptions(this.scope, NATIVE_OPTION)];
    const emotes = new Set(options.filter((option) => visibleEmoteImage(option)));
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
  return visibleNativeOptions(scope, SELECTABLE_OPTION).some(() => true);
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

function visibleEmoteImage(option: HTMLElement, prefix?: string) {
  const replacement = option.dataset.aTarget?.trim();
  for (const image of option.querySelectorAll('img')) {
    if (!isVisible(image)) {
      continue;
    }
    let code = image.alt.trim();
    if (replacement && replacement === option.textContent?.trim()) {
      code = replacement;
    }
    // Twitch can still show options for the previous query. Skip their images entirely.
    if (prefix !== undefined && (!EMOTE_CODE.test(code) || !code.toLowerCase().includes(prefix))) {
      continue;
    }
    const source = twitchImage(image);
    if (source) {
      return { code, source };
    }
  }
}

export function* readTwitchMatches(scope: HTMLElement, prefix: string): Iterable<TwitchMatch> {
  for (const option of visibleNativeOptions(scope, SELECTABLE_OPTION)) {
    const visible = visibleEmoteImage(option, prefix);
    if (!visible) {
      continue;
    }
    const { code, source } = visible;
    const emote = {
      code,
      image: source,
      stillImage: source.replace(/\/(?:animated|default)\//, '/static/'),
      width: 28,
      height: 28,
    };
    yield { emote, startsWithPrefix: code.toLowerCase().startsWith(prefix) };
  }
}

function wasNativeList({ attributeName, oldValue }: MutationRecord): boolean {
  if (attributeName === 'data-a-target') {
    return oldValue === LIST_TARGET;
  }
  if (attributeName === 'class' && oldValue) {
    return oldValue.split(/\s+/u).some((name) => LIST_CLASSES.includes(name));
  }
  return false;
}

export function nativeCompletionChanged(record: MutationRecord): boolean {
  let target: Element | null = record.target.parentElement;
  if (record.target instanceof Element) {
    target = record.target;
  }
  if (target?.closest(NATIVE_LIST) || wasNativeList(record)) {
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
