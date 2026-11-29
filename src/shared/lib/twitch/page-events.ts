interface PageEvents {
  request: string;
  response: string;
}

// The listener responds during dispatch, before the caller resumes.
export function requestPageData<T>(
  target: Element,
  events: PageEvents,
  parse: (detail: unknown) => T | undefined,
  detail?: unknown,
): T | undefined {
  let value: T | undefined;
  const onResponse = (event: Event) => {
    value = parse((event as CustomEvent<unknown>).detail);
  };
  target.addEventListener(events.response, onResponse, { once: true });
  try {
    target.dispatchEvent(new CustomEvent(events.request, { bubbles: true, detail }));
  } finally {
    target.removeEventListener(events.response, onResponse);
  }
  return value;
}
