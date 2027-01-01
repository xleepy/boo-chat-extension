import type actions from './fixture-actions.json';

// Keep the driver's ordered expectations separate from the page's assertions about effects.
export function fixtureActions<Scenario extends keyof typeof actions>(
  output: HTMLOutputElement,
  scenario: Scenario,
) {
  return (step: keyof (typeof actions)[Scenario] & string) => {
    output.dataset[scenario] = step;
  };
}

export function expect(condition: unknown, message: string): asserts condition {
  if (!condition) {
    throw new Error(message);
  }
}

export function createWaitFor(defaultTimeout: number) {
  return async function waitFor(
    check: () => unknown,
    message: string | (() => string),
    timeout = defaultTimeout,
  ): Promise<void> {
    const deadline = performance.now() + timeout;
    while (!check()) {
      if (performance.now() >= deadline) {
        throw new Error(typeof message === 'string' ? message : message());
      }
      await new Promise((resolve) => setTimeout(resolve, 16));
    }
  };
}

export async function runFixture(
  result: HTMLOutputElement,
  exercise: () => Promise<void>,
): Promise<void> {
  try {
    await exercise();
    result.dataset.status = 'passed';
  } catch (error) {
    result.dataset.status = 'failed';
    result.textContent = String(error);
  }
}

// Wrap the reason so a rejection with undefined is distinct from a fulfilled promise.
export async function rejectionOf(
  task: Promise<unknown>,
): Promise<{ reason: unknown } | undefined> {
  try {
    await task;
  } catch (reason) {
    return { reason };
  }
}
