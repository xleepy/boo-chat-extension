interface Fiber {
  return?: Fiber;
  memoizedProps?: Record<string, unknown>;
}

// Only call this in Twitch's page world, where React attaches its host fibers.
export function* reactProps(element: Element): Iterable<Record<string, unknown>> {
  const key = Object.keys(element).find((name) => name.startsWith('__reactFiber$'));
  if (!key) return;

  let fiber: Fiber | undefined = (element as unknown as Record<string, Fiber>)[key];
  for (let depth = 0; fiber && depth < 50; depth++, fiber = fiber.return) {
    if (fiber.memoizedProps) yield fiber.memoizedProps;
  }
}
