import type { EmoteThumbnail } from '@/entities/emote';
import { EMOTE_CODE } from './completion-query';

const NATIVE_LIST =
  '.autocomplete-match-list, [data-a-target="chat-input-autocomplete"], .chat-autocomplete-list, .chat-autocomplete';
const NATIVE_OPTION = ':is(button, [role="option"])';
const SELECTABLE_OPTION = `${NATIVE_OPTION}:not(:disabled, [aria-disabled="true"])`;
const SUPPRESSION_ATTRIBUTE = 'data-tcl-hide-native-suggestions';
const TWITCH_IMAGE = /^https:\/\/static-cdn\.jtvnw\.net\/emoticons\/v[12]\//;

export function setNativeCompletionSuppressed(scope: HTMLElement, suppressed: boolean): void {
  scope.toggleAttribute(SUPPRESSION_ATTRIBUTE, suppressed);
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
    setNativeCompletionSuppressed(scope, false);
  }
  try {
    return [...options].filter(
      (option) =>
        !option.closest('[hidden]') && option.checkVisibility({ visibilityProperty: true }),
    );
  } finally {
    if (suppressed) {
      setNativeCompletionSuppressed(scope, true);
    }
  }
}

// Twitch can keep the previous emote options mounted after the editor leaves a :query.
// Stop hiding the list as soon as Twitch removes them or reuses it for other completions.
export function hasSuppressedEmotes(scope: HTMLElement): boolean {
  if (!scope.hasAttribute(SUPPRESSION_ATTRIBUTE)) {
    return false;
  }
  return visibleNativeOptions(scope, NATIVE_OPTION).some((option) => {
    const image = option.querySelector('img');
    return image && twitchImage(image);
  });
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
