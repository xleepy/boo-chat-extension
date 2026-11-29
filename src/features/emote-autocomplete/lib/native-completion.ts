import type { EmoteThumbnail } from '@/entities/emote';

const NATIVE_LIST =
  '.autocomplete-match-list, [data-a-target="chat-input-autocomplete"], .chat-autocomplete-list, .chat-autocomplete';
const NATIVE_OPTION = ':is(button, [role="option"]):not(:disabled, [aria-disabled="true"])';
const SUPPRESSION_ATTRIBUTE = 'data-tcl-hide-native-suggestions';
const TWITCH_IMAGE = /^https:\/\/static-cdn\.jtvnw\.net\/emoticons\/v[12]\//;
const EMOTE_CODE = /^[^@/\s\p{Cc}]{1,64}$/u;

export function setNativeCompletionSuppressed(scope: HTMLElement, suppressed: boolean): void {
  scope.toggleAttribute(SUPPRESSION_ATTRIBUTE, suppressed);
}

function visibleNativeOptions(scope: HTMLElement): HTMLElement[] {
  const options = scope.querySelectorAll<HTMLElement>(
    `:scope :is(${NATIVE_LIST}) ${NATIVE_OPTION}`,
  );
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
        !option.closest('[hidden]') &&
        getComputedStyle(option).visibility === 'visible' &&
        option.getClientRects().length > 0,
    );
  } finally {
    if (suppressed) {
      setNativeCompletionSuppressed(scope, true);
    }
  }
}

export function hasNativeCompletion(scope: HTMLElement): boolean {
  return visibleNativeOptions(scope).length > 0;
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

export function readTwitchEmoteMatches(scope: HTMLElement, prefix: string): EmoteThumbnail[] {
  const emotes: EmoteThumbnail[] = [];
  for (const option of visibleNativeOptions(scope)) {
    const image = option.querySelector('img');
    if (!image) {
      continue;
    }
    let code = image.alt.trim();
    const replacement = option.dataset.aTarget?.trim();
    if (replacement && replacement === option.textContent?.trim()) {
      code = replacement;
    }
    // Ignore suggestions left over from the previous query.
    if (!EMOTE_CODE.test(code) || !code.toLowerCase().includes(prefix)) {
      continue;
    }
    const source = twitchImage(image);
    if (!source) {
      continue;
    }
    emotes.push({
      code,
      image: source,
      stillImage: source.replace(/\/(?:animated|default)\//, '/static/'),
      width: 28,
      height: 28,
    });
  }
  return emotes;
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
