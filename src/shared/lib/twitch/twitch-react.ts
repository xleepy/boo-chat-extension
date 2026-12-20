import { isRecord } from '../validation';

export interface Fiber {
  return?: Fiber | null;
  child?: Fiber | null;
  sibling?: Fiber | null;
  alternate?: Fiber | null;
  memoizedProps?: Record<string, unknown> | null;
  stateNode?: unknown;
}

function committedChild(parent: Fiber, child: Fiber): Fiber {
  const other = child.alternate;
  if (!other) {
    return child;
  }
  // React can reuse a list of children without updating their return pointers.
  if (parent.child === parent.alternate?.child || child.return === other.return) {
    for (let current = parent.child; current; current = current.sibling) {
      if (current === child || current === other) {
        return current;
      }
    }
  }
  return other.return === parent ? other : child;
}

// Only call this in Twitch's page world, where React attaches its host fibers.
export function* reactAncestors(element: Element): Iterable<Fiber> {
  const key = Object.keys(element).find((name) => name.startsWith('__reactFiber$'));
  if (!key) {
    return;
  }

  // A DOM node keeps its first fiber even as React swaps the current tree on each commit.
  const path: Fiber[] = [];
  let fiber: Fiber | null | undefined = (element as unknown as Record<string, Fiber>)[key];
  while (fiber && path.length < 256) {
    path.push(fiber);
    fiber = fiber.return;
  }
  const root = path.at(-1);
  if (root?.alternate && isRecord(root.stateNode)) {
    if (root.stateNode.current === root.alternate) {
      path[path.length - 1] = root.alternate;
    }
    for (let index = path.length - 2; index >= 0; index--) {
      path[index] = committedChild(path[index + 1], path[index]);
    }
  }
  yield* path.values().take(50);
}

export function* reactProps(element: Element): Iterable<Record<string, unknown>> {
  for (const fiber of reactAncestors(element)) {
    if (fiber.memoizedProps) {
      yield fiber.memoizedProps;
    }
  }
}
