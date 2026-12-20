import { loadEmotes, requestEmoteSet } from '@/entities/emote';

function expect(condition: unknown, message: string): asserts condition {
  if (!condition) {
    throw new Error(message);
  }
}

async function exercise(): Promise<void> {
  const start = Date.now();
  let now = start;
  let reads = 0;
  Date.now = () => now;
  globalThis.fetch = async () => {
    reads++;
    return Response.json({ default_sets: [] });
  };
  // Use the real worker cache and the same reply validation as a second tab.
  Object.assign(globalThis, {
    chrome: {
      runtime: {
        async sendMessage(request: Parameters<typeof requestEmoteSet>[0]) {
          const value = await loadEmotes(request.provider, request);
          return { ok: true, value: structuredClone(value) };
        },
      },
    },
  });
  const read = () => requestEmoteSet({ provider: 'ffz' });
  const expectReads = (count: number, message: string) => expect(reads === count, message);
  const first = await read();
  expect(first, 'Accept a fresh worker reply');
  const lifetime = first.expiresAt - start;
  now = first.expiresAt - 1000;
  const cached = await read();
  expect(cached?.expiresAt === first.expiresAt, 'A second tab must not extend the expiry');
  expectReads(1, 'Reuse the cached response until its deadline');

  now = start - 60_000;
  const afterRollback = await read();
  expect(afterRollback?.expiresAt === now + lifetime, 'Replace a cache entry from the future');
  expectReads(2, 'Read the set again after the clock moves backwards');

  now = afterRollback.expiresAt;
  const pending = read();
  now -= 60_000;
  const delayed = await pending;
  expect(delayed?.expiresAt === now + lifetime, 'Accept a reply when the clock changes in flight');
  const reused = await read();
  expect(reused?.expiresAt === delayed.expiresAt, 'Keep the adjusted deadline for other tabs');
  expectReads(3, 'Reuse the adjusted entry');
}

const result = document.querySelector<HTMLOutputElement>('#result')!;
void exercise().then(
  () => {
    result.dataset.status = 'passed';
  },
  (error: unknown) => {
    result.dataset.status = 'failed';
    result.textContent = String(error);
  },
);
