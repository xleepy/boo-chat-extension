import { createWaitFor, expect, rejectionOf, runFixture } from './browser-fixture';

async function exerciseWait(): Promise<void> {
  const waitFor = createWaitFor(800);
  let attempts = 0;
  await waitFor(
    () => {
      attempts++;
      return attempts === 1;
    },
    'Check immediately',
    0,
  );
  expect(attempts === 1, 'Do not repeat a successful read');

  let ready = false;
  const timer = setTimeout(() => {
    ready = true;
  }, 0);
  try {
    await waitFor(() => ready, 'Observe a later change');
  } finally {
    clearTimeout(timer);
  }

  const expired = await rejectionOf(waitFor(() => false, 'Missing button', 0));
  expect(
    expired?.reason instanceof Error && expired.reason.message === 'Missing button',
    'Use the override and retain the scenario diagnostic',
  );
  let reads = 0;
  const missing = await rejectionOf(
    waitFor(
      () => {
        reads++;
        return false;
      },
      () => `Missing on attempt ${reads}`,
      32,
    ),
  );
  const finalReads = reads;
  expect(
    finalReads > 1 &&
      missing?.reason instanceof Error &&
      missing.reason.message === `Missing on attempt ${finalReads}`,
    'Report the last observed state at timeout',
  );
  await new Promise((resolve) => setTimeout(resolve, 32));
  expect(reads === finalReads && attempts === 1, 'Stop polling after timeout or success');

  const error = new Error('Cannot read the button');
  const failed = await rejectionOf(
    waitFor(() => {
      throw error;
    }, 'Unexpected timeout'),
  );
  expect(failed?.reason === error, 'Propagate a failed read without retrying');
}

const result = document.querySelector<HTMLOutputElement>('#result');
expect(result, 'Missing result element');
void runFixture(result, exerciseWait);
