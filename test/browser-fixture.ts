export function expect(condition: unknown, message: string): asserts condition {
  if (!condition) {
    throw new Error(message);
  }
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
