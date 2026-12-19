import { useLayoutEffect, useRef } from 'react';

// Saved values can change in another tab. Sync only when that value changes so
// status and locale updates preserve text still being edited in this form.
export function useSavedValue<T extends HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement>(
  value: string,
) {
  const ref = useRef<T>(null);
  useLayoutEffect(() => {
    const control = ref.current;
    if (control && control.value !== value) {
      control.value = value;
    }
  }, [value]);
  return ref;
}
