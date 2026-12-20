import { useLayoutEffect, useRef } from 'react';

// A storage notification can arrive after editing has resumed. Only native
// change commits the draft, so focus alone must not block other tabs' updates.
export function useSavedValue<T extends HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement>(
  value: string,
) {
  const ref = useRef<T>(null);
  const draft = useRef<{ deferred?: string } | undefined>(undefined);
  useLayoutEffect(() => {
    const control = ref.current;
    if (!control) {
      return;
    }
    const lifetime = new AbortController();
    const trackDraft = (event: Event) => {
      if (!event.isTrusted) {
        return;
      }
      if (event.type === 'input') {
        draft.current ??= {};
        return;
      }
      // Reverting all edits skips change. Only then can blur see a deferred value.
      const deferred = draft.current?.deferred;
      draft.current = undefined;
      if (event.type === 'blur' && deferred !== undefined) {
        control.value = deferred;
      }
    };
    for (const type of ['input', 'change', 'blur']) {
      control.addEventListener(type, trackDraft, { signal: lifetime.signal });
    }
    return () => lifetime.abort();
  }, []);
  useLayoutEffect(() => {
    const control = ref.current;
    if (draft.current) {
      draft.current = { deferred: value };
    } else if (control && control.value !== value) {
      control.value = value;
    }
  }, [value]);
  return ref;
}
