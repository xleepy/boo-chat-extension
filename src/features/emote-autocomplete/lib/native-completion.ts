const NATIVE_LIST =
  '.autocomplete-match-list, [data-a-target="chat-input-autocomplete"], .chat-autocomplete-list, .chat-autocomplete';
const NATIVE_OPTION = ':is(button, [role="option"]):not(:disabled, [aria-disabled="true"])';
const SUPPRESSION_ATTRIBUTE = 'data-tcl-hide-native-suggestions';

export function setNativeCompletionSuppressed(scope: HTMLElement, suppressed: boolean): void {
  scope.toggleAttribute(SUPPRESSION_ATTRIBUTE, suppressed);
}

export function hasNativeCompletion(scope: HTMLElement): boolean {
  const options = scope.querySelectorAll(`:scope :is(${NATIVE_LIST}) ${NATIVE_OPTION}`);
  if (!options.length) return false;

  // Read Twitch's own visibility by briefly removing Boo's CSS suppression.
  // The suppression attribute is outside the suggestion observer's filter.
  const suppressed = scope.hasAttribute(SUPPRESSION_ATTRIBUTE);
  if (suppressed) setNativeCompletionSuppressed(scope, false);
  try {
    return [...options].some(
      (option) =>
        !option.closest('[hidden]') &&
        getComputedStyle(option).visibility === 'visible' &&
        option.getClientRects().length > 0,
    );
  } finally {
    if (suppressed) setNativeCompletionSuppressed(scope, true);
  }
}

export function nativeCompletionChanged(record: MutationRecord): boolean {
  const target = record.target instanceof Element ? record.target : record.target.parentElement;
  if (target?.closest(NATIVE_LIST)) return true;
  if (record.type === 'attributes' && target?.querySelector(NATIVE_LIST)) return true;
  return [...record.addedNodes, ...record.removedNodes].some(
    (node) =>
      node instanceof Element && (node.matches(NATIVE_LIST) || node.querySelector(NATIVE_LIST)),
  );
}
