interface PageEvents {
  request: string;
  response: string;
}

// The page script responds during dispatch, before the caller resumes.
export function requestPageData<T>(
  target: Element,
  events: PageEvents,
  parse: (detail: unknown) => T | undefined,
): T | undefined {
  let value: T | undefined;
  const onResponse = (event: Event) => {
    value = parse((event as CustomEvent<unknown>).detail);
  };
  target.addEventListener(events.response, onResponse, { once: true });
  try {
    target.dispatchEvent(new Event(events.request, { bubbles: true }));
  } finally {
    target.removeEventListener(events.response, onResponse);
  }
  return value;
}
