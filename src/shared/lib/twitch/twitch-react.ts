export interface Fiber {
  return?: Fiber | null;
  child?: Fiber | null;
  sibling?: Fiber | null;
  alternate?: Fiber | null;
  memoizedProps?: Record<string, unknown> | null;
  stateNode?: unknown;
}

// Only call this in Twitch's page world, where React attaches its host fibers.
export function* reactAncestors(element: Element): Iterable<Fiber> {
  const key = Object.keys(element).find((name) => name.startsWith('__reactFiber$'));
  if (!key) {
    return;
  }

  let fiber: Fiber | null | undefined = (element as unknown as Record<string, Fiber>)[key];
  for (let depth = 0; fiber && depth < 50; depth++, fiber = fiber.return) {
    yield fiber;
  }
}

export function* reactProps(element: Element): Iterable<Record<string, unknown>> {
  for (const fiber of reactAncestors(element)) {
    if (fiber.memoizedProps) {
      yield fiber.memoizedProps;
    }
  }
}
