import { loadEmotes, requestEmoteSet } from '@/entities/emote';
import { defaults } from '@/entities/settings';
import { EmoteCatalogLoader } from '@/pages/twitch-chat/model/emote-catalog-loader';
import { expect, rejectionOf, runFixture } from './browser-fixture';

async function checkChannelRefresh(timing: 'pending' | 'cached'): Promise<void> {
  let now = Date.now();
  Date.now = () => now;
  let reads = 0;
  globalThis.fetch = async () => {
    reads++;
    const code = reads === 1 ? 'Old' : 'New';
    return Response.json({
      channelEmotes: [{ id: '5f1b0186cf6d2144653d2970', code }],
      sharedEmotes: [],
    });
  };
  const channelId = timing === 'pending' ? '101' : '102';
  const read = (refreshAfter?: number) =>
    requestEmoteSet({ provider: 'betterTTV', channelId, refreshAfter });

  const first = read();
  // The change happened after this request began, despite its earlier wall-clock time.
  now -= 60_000;
  const changedAt = now;
  now += 1_000;
  if (timing === 'cached') {
    await first;
  }
  const [original, refreshed, otherTab] = await Promise.all([
    first,
    read(changedAt),
    read(changedAt),
  ]);
  expect(original?.emotes[0]?.code === 'Old', 'Return the original snapshot to its caller');
  expect(refreshed?.emotes[0]?.code === 'New', 'Refresh the ' + timing + ' set after rollback');
  expect(otherTab?.emotes[0]?.code === 'New', 'Share the refreshed snapshot with other tabs');
  expect(reads === 2, 'Read the new set only once per notification');
}

async function checkRefreshAfterFailure(): Promise<void> {
  const firstResponse = Promise.withResolvers<Response>();
  const failure = new Error('First request failed');
  let reads = 0;
  globalThis.fetch = async () => {
    reads++;
    if (reads === 1) {
      return firstResponse.promise;
    }
    return Response.json({ channelEmotes: [], sharedEmotes: [] });
  };
  const channelId = '103';
  const first = rejectionOf(loadEmotes('betterTTV', { channelId }));
  const refresh = { channelId, refreshAfter: Date.now() };
  const followUp = loadEmotes('betterTTV', refresh);
  const otherTab = loadEmotes('betterTTV', refresh);
  expect(followUp === otherTab, 'Share the pending refresh across tabs');

  // Give queued microtasks a chance to start a premature refresh.
  await new Promise((resolve) => setTimeout(resolve, 0));
  const readsWhilePending = reads;
  firstResponse.reject(failure);
  const [original, refreshed] = await Promise.all([first, followUp]);
  expect(readsWhilePending === 1, 'Wait for the first request to settle before refreshing');
  expect(original?.reason === failure, 'Keep the error on the original request');
  expect(reads === 2 && !refreshed.emotes.length, 'Refresh once even when the first request fails');
}

async function checkGlobalCache(): Promise<void> {
  const start = Date.now();
  let now = start;
  let reads = 0;
  Date.now = () => now;
  globalThis.fetch = async () => {
    reads++;
    return Response.json({ default_sets: [] });
  };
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

  // The chat should recheck the worker after the remaining cache lifetime,
  // even when the wall clock changes after the reply reaches the tab.
  now = reused.expiresAt - 150;
  const ready = Promise.withResolvers<void>();
  const loader = new EmoteCatalogLoader(() => {
    if (loader.current.status.ffz.global === 'ready') {
      ready.resolve();
    }
  });
  loader.updateSettings({ ...defaults, sevenTV: false, betterTTV: false });
  try {
    loader.mount(document.body, { key: '' });
    await ready.promise;
    expectReads(3, 'Start with the cached global set');
    const rolledBack = now - 3_600_000;
    const startTime = performance.now();
    Date.now = () => rolledBack + Math.floor(performance.now() - startTime);
    await new Promise((resolve) => setTimeout(resolve, 350));
    expectReads(4, 'Refresh the catalog on time after the wall clock moves backwards');
  } finally {
    loader.mount(undefined, { key: '' });
  }
}

// The worker and the second tab read browser globals directly. Run cases serially
// and restore each override before the next case, even when an assertion fails.
async function withBrowserMocks(check: () => Promise<void>): Promise<void> {
  const originalNow = Date.now;
  const originalFetch = globalThis.fetch;
  const originalChrome = Object.getOwnPropertyDescriptor(globalThis, 'chrome');
  try {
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
    await check();
  } finally {
    Date.now = originalNow;
    globalThis.fetch = originalFetch;
    if (originalChrome) {
      Object.defineProperty(globalThis, 'chrome', originalChrome);
    } else {
      Reflect.deleteProperty(globalThis, 'chrome');
    }
  }
}

const result = document.querySelector<HTMLOutputElement>('#result')!;
void runFixture(result, async () => {
  await withBrowserMocks(checkGlobalCache);
  await withBrowserMocks(() => checkChannelRefresh('pending'));
  await withBrowserMocks(() => checkChannelRefresh('cached'));
  await withBrowserMocks(checkRefreshAfterFailure);
});
