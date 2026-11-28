const NATIVE_LIST =
  '.autocomplete-match-list, [data-a-target="chat-input-autocomplete"], .chat-autocomplete-list, .chat-autocomplete';
const NATIVE_OPTION =
  ':is(button[data-click-index], [role="option"]):not(:disabled, [aria-disabled="true"])';

export function hasNativeCompletion(scope: HTMLElement): boolean {
  return [...scope.querySelectorAll(NATIVE_LIST)].some((list) =>
    [...list.querySelectorAll(NATIVE_OPTION)].some(
      (option) => !option.closest('[hidden]') && option.getClientRects().length > 0,
    ),
  );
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
