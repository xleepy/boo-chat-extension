import { useLayoutEffect, useRef } from 'react';

// A storage notification can arrive after editing has resumed. Only native
// change commits the draft, so focus alone must not block other tabs' updates.
export function useSavedValue<T extends HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement>(
  value: string,
) {
  const ref = useRef<T>(null);
  const hasDraft = useRef(false);
  useLayoutEffect(() => {
    const control = ref.current;
    if (!control) {
      return;
    }
    const lifetime = new AbortController();
    const trackDraft = (event: Event) => {
      if (event.isTrusted) {
        hasDraft.current = event.type === 'input';
      }
    };
    for (const type of ['input', 'change', 'blur']) {
      control.addEventListener(type, trackDraft, { signal: lifetime.signal });
    }
    return () => lifetime.abort();
  }, []);
  useLayoutEffect(() => {
    const control = ref.current;
    if (control && !hasDraft.current && control.value !== value) {
      control.value = value;
    }
  }, [value]);
  return ref;
}
