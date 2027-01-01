import { ChatEmoteSets, loadEmotes } from '@/entities/emote';
import type { EmoteSet } from '@/entities/emote';
import { defaults } from '@/entities/settings';
import { EmoteCatalogLoader } from '@/pages/twitch-chat/model/emote-catalog-loader';
import { CHANNEL_REQUEST, CHANNEL_RESPONSE, chatRoute } from '@/shared/lib/twitch';
import { expect, rejectionOf, runFixture } from './browser-fixture';

const channelId = '89057996';
const userId = '01H215QB2G0000RZ6N0QXF6Z2H';
const firstSet = '01H215QZJR000CVRT9DGWRABE5';
const secondSet = '01H215QZJR000CVRT9DGWRABE6';
const addedId = '5f1b0186cf6d2144653d2970';
const removedId = '5f1b0186cf6d2144653d2971';
const existingId = '5f1b0186cf6d2144653d2972';
const caughtUpId = '5f1b0186cf6d2144653d2973';
const bttvChannel = `twitch:${channelId}`;

const sockets: FixtureSocket[] = [];

class FixtureSocket {
  readonly sent: string[] = [];
  onopen?: () => void;
  onmessage?: (event: { data: string }) => void;
  onclose?: () => void;
  closed = false;

  constructor(readonly url: string) {
    sockets.push(this);
  }

  open(): void {
    this.onopen?.();
  }

  send(message: string): void {
    this.sent.push(message);
  }

  receive(message: unknown): void {
    this.onmessage?.({ data: JSON.stringify(message) });
  }

  close(): void {
    this.closed = true;
    this.onclose?.();
  }
}

type WorkerMessageHandler = (
  request: unknown,
  sender: chrome.runtime.MessageSender,
  respond: (reply: unknown) => void,
) => boolean;

interface SetRequest {
  init?: RequestInit;
  respond: (body: unknown) => void;
}

const sevenTVRequests: SetRequest[] = [];
const betterTTVRequests: SetRequest[] = [];
const ffzRequests: SetRequest[] = [];

function response(body: unknown): Response {
  return new Response(JSON.stringify(body));
}

function sevenTVSet(id: string, name: string) {
  return {
    user: { id: userId },
    emote_set_id: id,
    emote_set: {
      id,
      emotes: [{ id: addedId, name, data: { host: { url: `//cdn.7tv.app/emote/${addedId}` } } }],
    },
  };
}

function betterTTVSet(...channelEmotes: Array<{ id: string; code: string }>) {
  return { channelEmotes, sharedEmotes: [] };
}

function refreshSevenTV(refreshAfter: number): Promise<{ ok: boolean; value?: EmoteSet }> {
  return chrome.runtime.sendMessage({
    type: 'load-emotes',
    provider: 'sevenTV',
    channelId,
    refreshAfter,
  });
}

async function waitFor<Value>(read: () => Value | undefined, message: string): Promise<Value> {
  const deadline = performance.now() + 2_500;
  let value = read();
  while (!value && performance.now() < deadline) {
    await new Promise((resolve) => setTimeout(resolve, 16));
    value = read();
  }
  expect(value, message);
  return value;
}

function latestSocket(host: string): FixtureSocket | undefined {
  return sockets.filter((socket) => new URL(socket.url).host === host && !socket.closed).at(-1);
}

async function checkSevenTVConnections(): Promise<void> {
  const valid = sevenTVSet(firstSet, 'RecoveredSeven');
  const invalid = [
    { ...valid, id: '555', platform: 'TWITCH' },
    { ...valid, id: '124', platform: 'YOUTUBE' },
    { id: 124, emote_set_id: firstSet },
    { platform: null, emote_set_id: firstSet },
    { emote_set_id: 123, emote_set: { id: 123, emotes: [] } },
    { emote_set_id: 123 },
    { emote_set: { id: 123, emotes: [] } },
    { emote_set_id: 'invalid', emote_set: valid.emote_set },
    { emote_set_id: firstSet, emote_set: { id: 123 } },
    { emote_set: { emotes: 'bad' } },
    { emote_set: {} },
    { emote_set: 42 },
  ];
  const request = { channelId: '124' };
  for (const connection of invalid) {
    let reads = 0;
    globalThis.fetch = async () => {
      reads++;
      return response(connection);
    };
    const failure = await rejectionOf(loadEmotes('sevenTV', request));
    expect(
      failure?.reason instanceof Error,
      'Reject a malformed 7TV connection: ' + JSON.stringify(connection),
    );
    expect(reads === 1, 'Reject malformed connections before requesting a separate set');
  }

  globalThis.fetch = async () => response({ ...valid, id: '124', platform: 'TWITCH' });
  const recovered = await loadEmotes('sevenTV', request);
  expect(recovered.emotes[0]?.code === 'RecoveredSeven', 'Do not cache a malformed set as empty');
  expect(recovered.sevenTVChannel?.setId === firstSet, 'Publish the recovered subscription ID');
  expect(recovered.sevenTVChannel?.userId === userId, 'Keep the distinct 7TV user ID');

  globalThis.fetch = async () =>
    response({ user: valid.user, emote_set_id: null, emote_set: null });
  const absent = await loadEmotes('sevenTV', { channelId: '125' });
  expect(absent.emotes.length === 0, 'Allow an explicitly absent 7TV set');
  expect(absent.sevenTVChannel?.userId === userId, 'Keep watching a user with no active set');

  globalThis.fetch = async () => response({ emote_set: valid.emote_set });
  const embedded = await loadEmotes('sevenTV', { channelId: '126' });
  expect(embedded.sevenTVChannel?.setId === firstSet, 'Allow the embedded set to supply its ID');

  globalThis.fetch = async () => response({});
  const missing = await loadEmotes('sevenTV', { channelId: '127' });
  expect(!missing.sevenTVChannel && !missing.emotes.length, 'Allow an omitted set');

  globalThis.fetch = async (input) => {
    if (String(input).endsWith('/users/twitch/128')) {
      return response({ id: '128', emote_set_id: firstSet });
    }
    if (String(input).endsWith('/users/twitch/129')) {
      return response({ emote_set: { id: firstSet, emotes: 'bad' } });
    }
    expect(String(input).endsWith('/emote-sets/' + firstSet), 'Load the declared 7TV set');
    return response(valid.emote_set);
  };
  const separate = await loadEmotes('sevenTV', { channelId: '128' });
  expect(separate.emotes[0]?.code === 'RecoveredSeven', 'Load a set without embedded emotes');
  const fallback = await loadEmotes('sevenTV', { channelId: '129' });
  expect(fallback.emotes[0]?.code === 'RecoveredSeven', 'Recover a malformed list by set ID');
}

async function checkSevenTVFlags(): Promise<void> {
  const valid = sevenTVSet(firstSet, 'Plain');
  const [emote] = valid.emote_set.emotes;
  const cases: [string, unknown, unknown, boolean][] = [
    ['Plain', undefined, undefined, false],
    ['Zero', 0, 0, false],
    ['Active', 1, { toString: null }, true],
    ['Default', 0, 256, true],
    ['OtherBits', 256, 1, false],
    ['Boolean', true, null, false],
    ['Array', [1], [256], false],
    ['Fraction', 1.5, 256.5, false],
    ['String', '1', '256', false],
    ['Overflow', 2 ** 31 + 1, 2 ** 32 + 256, false],
    ['NegativeDefault', 0, -1, false],
    ['HighBit', 0, 2 ** 31 + 256, true],
    ['Object', { toString: null }, { toString: null }, false],
    ['Fallback', [1], 256, true],
  ];
  const emotes = cases.map(([name, flags, dataFlags]) => ({
    ...emote,
    name,
    flags,
    data: { ...emote.data, flags: dataFlags },
  }));
  globalThis.fetch = async () => response({ emote_set: { id: firstSet, emotes } });
  const result = await loadEmotes('sevenTV', { channelId: '130' });
  for (const [index, [name, , , overlay]] of cases.entries()) {
    const current = result.emotes[index];
    expect(current?.code === name, 'Preserve the 7TV alias and order for ' + name);
    expect(current.overlay === overlay, 'Use only valid 7TV flag bits for ' + name);
  }
}

async function checkChannelResponses(): Promise<void> {
  const request = { channelId: '123' };
  const sevenTV = () => loadEmotes('sevenTV', request);
  const betterTTV = () => loadEmotes('betterTTV', request);
  const originalFetch = globalThis.fetch;
  try {
    await checkSevenTVConnections();
    await checkSevenTVFlags();

    const mismatched = { ...sevenTVSet(secondSet, 'OtherSet'), emote_set_id: firstSet };
    globalThis.fetch = async () => response(mismatched);
    const conflict = await rejectionOf(sevenTV());
    expect(conflict?.reason instanceof Error, 'Do not subscribe to one 7TV set and render another');

    globalThis.fetch = async () => response(null);
    for (const read of [sevenTV, betterTTV]) {
      const failure = await rejectionOf(read());
      expect(
        failure?.reason instanceof Error,
        'An HTTP 200 null response must not clear the channel',
      );
    }

    globalThis.fetch = async () => new Response(null, { status: 404 });
    for (const read of [sevenTV, betterTTV]) {
      const set = await read();
      expect(set.emotes.length === 0, 'HTTP 404 means the channel has no emotes');
    }
  } finally {
    globalThis.fetch = originalFetch;
  }
}

function checkPendingExpiry(sets: ChatEmoteSets, socket: FixtureSocket, original: EmoteSet): void {
  const realNow = Date.now;
  let now = realNow();
  Date.now = () => now;
  try {
    socket.receive({ name: 'emote_delete', data: { channel: bttvChannel, emoteId: addedId } });
    // The socket stays live through a REST outage lasting the full cache lifetime.
    now += 15 * 60_000;
    socket.receive({
      name: 'emote_create',
      data: { channel: bttvChannel, emote: { id: caughtUpId, code: 'Recent' } },
    });

    // A wall-clock correction before the next response must not revive an expired removal.
    now -= 1_000;
    sets.replace('betterTTV', 'channel', original);
    const codes = sets.current.betterTTV.channel.emotes.map((emote) => emote.code);
    expect(codes.join() === 'Wave,Recent', 'Expire old events without dropping the new addition');
  } finally {
    Date.now = realNow;
  }
}

function checkEmoteSetSnapshots(): void {
  let updates = 0;
  const sets = new ChatEmoteSets({
    onChannelRefresh() {},
    onLiveChange() {
      updates++;
    },
  });
  const initial = sets.current;
  sets.watchChannel(channelId, { sevenTV: false, betterTTV: true, ffz: false });
  try {
    const socket = latestSocket('sockets.betterttv.net');
    expect(socket, 'Watch the BetterTTV channel for live changes');
    socket.open();
    socket.receive({
      name: 'emote_create',
      data: { channel: bttvChannel, emote: { id: addedId, code: 'Wave' } },
    });
    const live = sets.current;
    expect(
      live !== initial && !initial.betterTTV.channel.emotes.length,
      'Preserve the initial sets',
    );
    expect(live.betterTTV.channel.emotes[0]?.code === 'Wave', 'Publish the new emote');
    expect(updates === 1, 'Notify the catalog when the emote is added');
    expect(live.sevenTV === initial.sevenTV, 'Keep unrelated providers');
    expect(live.betterTTV.global === initial.betterTTV.global, 'Keep the global set');

    const unchangedAlias = {
      name: 'emote_update',
      data: { channel: bttvChannel, emote: { id: addedId, code: 'Wave' } },
    };
    socket.receive(unchangedAlias);
    expect(sets.current === live, 'Keep a pending addition when the alias is unchanged');

    const confirmed = [{ ...live.betterTTV.channel.emotes[0], width: 42 }];
    const changed = sets.replace('betterTTV', 'channel', { emotes: confirmed });
    expect(changed, 'Report a change to the published emote dimensions');
    const saved = sets.current;
    expect(
      saved.betterTTV.channel.emotes === confirmed,
      'Reuse a response that confirms all changes',
    );
    expect(
      saved !== live && live.betterTTV.channel.emotes[0].width === 28,
      'Preserve the live snapshot',
    );

    const sameSet = structuredClone(saved.betterTTV.channel);
    const changedOnRepeat = sets.replace('betterTTV', 'channel', sameSet);
    expect(
      changedOnRepeat === false,
      'Skip rebuilding the catalog after an identical worker reply',
    );
    expect(sets.current === saved, 'Share the published objects after an identical worker reply');
    socket.receive(unchangedAlias);
    expect(sets.current === saved, 'Keep the confirmed set when the alias is unchanged');
    expect(updates === 1, 'Only the initial addition should notify the catalog');

    const [wave] = confirmed;
    const alias = { ...wave, code: 'Alias' };
    sets.replace('betterTTV', 'global', { emotes: [wave, alias] });
    sets.replace('betterTTV', 'global', { emotes: [alias, wave] });
    expect(sets.current.betterTTV.global.emotes[0] === alias, 'Preserve the order of aliases');
    const unlisted = { ...alias, listed: false };
    sets.replace('betterTTV', 'global', { emotes: [unlisted, wave] });
    expect(
      !sets.current.betterTTV.global.emotes[0].listed,
      'Keep listing changes for later filtering even if the current catalog is unchanged',
    );

    checkPendingExpiry(sets, socket, saved.betterTTV.channel);
    sets.resetChannel();
    expect(!sets.current.betterTTV.channel.emotes.length, 'Clear channel emotes on navigation');
    expect(saved.betterTTV.channel.emotes === confirmed, 'Keep the previous channel snapshot');
  } finally {
    sets.watchChannel(undefined, defaults);
  }
}

function checkSevenTVSubscriptionChange(): void {
  const sets = new ChatEmoteSets({ onChannelRefresh() {}, onLiveChange() {} });
  sets.watchChannel(channelId, { sevenTV: true, betterTTV: false, ffz: false });
  try {
    const replaceSet = (setId: string) =>
      sets.replace('sevenTV', 'channel', { emotes: [], sevenTVChannel: { userId, setId } });
    replaceSet(firstSet);
    const previous = latestSocket('events.7tv.io');
    expect(previous, 'Watch the initial empty 7TV set');
    const changed = replaceSet(secondSet);
    expect(changed === false, 'A subscription change alone does not affect the emote list');
    const current = latestSocket('events.7tv.io');
    expect(previous.closed && current, 'Switch subscriptions even when both sets are empty');
    current.receive({ op: 1, d: {} });
    expect(current.sent[0].includes(secondSet), 'Subscribe to the replacement set');
  } finally {
    sets.watchChannel(undefined, defaults);
  }
}

async function checkRefreshRetries(
  loader: EmoteCatalogLoader,
  root: HTMLElement,
  route: ReturnType<typeof chatRoute>,
): Promise<void> {
  loader.updateSettings({ ...defaults, ffz: false, betterTTV: false });
  loader.mount(root, route);
  const socket = latestSocket('events.7tv.io');
  expect(socket, 'Resume the 7TV subscription with the cached set');
  const realNow = Date.now;
  const send = chrome.runtime.sendMessage;
  const originalFetch = globalThis.fetch;
  const clockChangeAfterLoss = new Map([
    ['rollback', -60_000],
    ['restoredClock', 60_000],
  ]);
  let elapsed = Math.ceil(performance.now());
  let pending: Promise<unknown> | undefined;
  let now = Date.now() + 1_000;
  Date.now = () => now;
  performance.now = () => elapsed;
  // Recheck the mounted chat at each deadline without waiting 30 seconds for the retry.
  async function advance(ms: number) {
    elapsed += ms;
    now += ms;
    loader.mount(root, route);
    // Wait for the worker and let the loader consume its reply before changing the clock.
    await pending;
    await new Promise((resolve) => setTimeout(resolve, 0));
  }

  const notify = () => socket.receive({ op: 5, d: { command: 'SUBSCRIBE' } });
  function notifyDuringRollback() {
    now -= 60_000;
    notify();
    now += 60_000;
  }

  try {
    for (const loss of [
      'request',
      'reply',
      'rollback',
      'restoredClock',
      'newEvent',
      'rollbackAfterLoss',
      'rollbackWhilePending',
      'rollbackAfterLostReply',
    ]) {
      const code = 'AfterLost' + loss;
      let attempts = 0;
      let reads = 0;
      const lostReply = loss === 'reply' || loss === 'rollbackAfterLostReply';
      let remoteCode = loss === 'rollbackAfterLostReply' ? 'BeforeSecondEvent' : code;
      globalThis.fetch = async () => {
        reads++;
        return response(sevenTVSet(secondSet, remoteCode));
      };
      Object.assign(chrome.runtime, {
        async sendMessage(request: unknown) {
          attempts++;
          if (attempts === 1 && !lostReply) {
            if (loss === 'rollbackWhilePending') {
              notifyDuringRollback();
            }
            throw new Error('Lost request');
          }
          pending = send(request);
          const reply: unknown = await pending;
          if (attempts === 1) {
            throw new Error('Lost reply');
          }
          return reply;
        },
      });

      notify();
      if (loss === 'restoredClock') {
        now -= 60_000;
      }
      await advance(501);
      expect(attempts === 1, 'Send the initial refresh for ' + loss);
      expect(!loader.current.catalog.byCode.has(code), 'Wait for a confirmed snapshot');
      now += clockChangeAfterLoss.get(loss) ?? 0;
      switch (loss) {
        case 'newEvent':
          notify();
          await advance(501);
          break;
        case 'rollbackAfterLoss':
        case 'rollbackAfterLostReply':
          await advance(100);
          remoteCode = code;
          notifyDuringRollback();
          await advance(501);
          break;
        case 'rollbackWhilePending':
          await advance(501);
          break;
        default:
          await advance(29_999);
          expect(attempts === 1, 'Respect the retry interval after ' + loss);
          await advance(2);
      }
      expect(loader.current.catalog.byCode.has(code), 'Recover fresh 7TV emotes after ' + loss);
      const expectedReads = loss === 'rollbackAfterLostReply' ? 2 : 1;
      expect(reads === expectedReads, 'Expect ' + expectedReads + ' network reads after ' + loss);
      if (loss === 'rollback') {
        // A successful retry must release the pre-rollback timestamp. A later
        // notification can share a fresh read by another tab on the new clock.
        remoteCode = 'SharedAfterRollback';
        const changedAt = now;
        notify();
        await advance(1);
        await refreshSevenTV(changedAt);
        await advance(500);
        expect(
          reads === 2 && loader.current.catalog.byCode.has(remoteCode),
          'Share the next refresh after a successful retry on a new clock',
        );
      }
    }
  } finally {
    Reflect.deleteProperty(performance, 'now');
    Date.now = realNow;
    globalThis.fetch = originalFetch;
    chrome.runtime.sendMessage = send;
  }
}

async function exercise(): Promise<void> {
  await checkChannelResponses();
  let onMessage: WorkerMessageHandler | undefined;
  const extensionId = 'boo-chat-fixture';
  const sender = { id: extensionId, origin: 'https://www.twitch.tv' };
  Object.assign(globalThis, {
    WebSocket: FixtureSocket,
    async fetch(input: string, init?: RequestInit): Promise<Response> {
      const { hostname, pathname } = new URL(input);
      if (hostname === 'api.frankerfacez.com') {
        if (pathname === '/v1/set/global') {
          return response({ default_sets: [], sets: {} });
        }
        expect(pathname === '/v1/room/id/' + channelId, 'Load FFZ by Twitch channel ID');
        return new Promise((resolve) => {
          ffzRequests.push({ init, respond: (body) => resolve(response(body)) });
        });
      }
      if (pathname.endsWith('/global')) {
        if (hostname === 'api.7tv.app') {
          return response({ emotes: [] });
        }
        return response([]);
      }
      expect(pathname.endsWith(`/users/twitch/${channelId}`), 'Unexpected emote API request');
      let requests = betterTTVRequests;
      if (hostname === 'api.7tv.app') {
        requests = sevenTVRequests;
      }
      return new Promise((resolve) => {
        requests.push({ init, respond: (body) => resolve(response(body)) });
      });
    },
    chrome: {
      permissions: {
        onRemoved: { addListener() {} },
        contains: async () => false,
      },
      runtime: {
        id: extensionId,
        onConnect: { addListener() {} },
        getURL: (path: string) => `chrome-extension://${extensionId}/${path}`,
        onMessage: {
          addListener(listener: WorkerMessageHandler) {
            onMessage = listener;
          },
        },
        sendMessage(request: unknown): Promise<unknown> {
          return new Promise((resolve, reject) => {
            if (!onMessage?.(request, sender, resolve)) {
              reject(new Error('Worker rejected request'));
            }
          });
        },
      },
    },
  });
  checkEmoteSetSnapshots();
  checkSevenTVSubscriptionChange();
  await import('@/app/entrypoints/worker');

  expect(onMessage, 'The worker should listen for emote requests');
  const longest = '12345678901234567890';
  const invalidRequests = [
    { channelId: 42 },
    { channelId: '' },
    { channelId: longest + '1' },
    { channelId: '123x' },
    { refreshAfter: 0 },
    { channelId, refreshAfter: -1 },
    { channelId, refreshAfter: 1.5 },
    { channelId, refreshAfter: Number.MAX_SAFE_INTEGER },
  ];
  for (const fields of invalidRequests) {
    const request = { type: 'load-emotes', provider: 'sevenTV', ...fields };
    const accepted = onMessage(request, sender, () => {});
    expect(
      accepted === false,
      'Reject invalid emote requests immediately: ' + JSON.stringify(fields),
    );
  }

  const originalFetch = globalThis.fetch;
  try {
    globalThis.fetch = async () => response({});
    for (const id of ['1', longest]) {
      const reply = await chrome.runtime.sendMessage({
        type: 'load-emotes',
        provider: 'sevenTV',
        channelId: id,
      });
      expect(reply.ok, 'Accept a valid channel ID in the worker: ' + id);
    }
  } finally {
    globalThis.fetch = originalFetch;
  }

  const route = chatRoute('/tomatosyell');
  const root = document.body.appendChild(document.createElement('div'));
  root.addEventListener(CHANNEL_REQUEST, () => {
    root.dispatchEvent(
      new CustomEvent(CHANNEL_RESPONSE, { detail: { id: channelId, login: route.login } }),
    );
  });
  const loader = new EmoteCatalogLoader(() => {});
  const has = (code: string) => loader.current.catalog.byCode.has(code);
  const removed = { id: removedId, code: 'RemoveMe' };
  const existing = { id: existingId, code: 'Existing', animated: true };

  try {
    loader.mount(root, route);
    expect(
      sevenTVRequests[0] && betterTTVRequests[0] && ffzRequests[0],
      'Start all channel requests independently',
    );
    sevenTVRequests[0].respond(sevenTVSet(firstSet, 'InitialSeven'));
    betterTTVRequests[0].respond(betterTTVSet(removed, existing));
    await waitFor(() => has('Existing'), 'The initial BetterTTV response should arrive');
    const animated = loader.current.catalog.byCode.get('Existing');
    const image = 'https://cdn.betterttv.net/emote/' + existingId + '/2x';
    expect(
      animated?.image === image && animated.stillImage === image + '.png',
      'Keep the default and still BetterTTV URLs from the channel response',
    );

    const betterTTV = latestSocket('sockets.betterttv.net');
    expect(betterTTV, 'BetterTTV should start connecting before the first snapshot');
    expect(betterTTV.url === 'wss://sockets.betterttv.net/ws', 'Use the BetterTTV event endpoint');
    betterTTV.open();
    expect(
      betterTTV.sent[0] === JSON.stringify({ name: 'join_channel', data: { name: bttvChannel } }),
      'BetterTTV should join the mounted Twitch channel',
    );

    const sevenTV = await waitFor(
      () => latestSocket('events.7tv.io'),
      '7TV should watch the channel set',
    );
    expect(sevenTV.url === 'wss://events.7tv.io/v3', 'Use the 7TV event endpoint');
    sevenTV.open();
    sevenTV.receive({ op: 1, d: {} });
    expect(sevenTV.sent.length === 2, '7TV should subscribe to the set and the user');
    for (const [index, type, id] of [
      [0, 'emote_set.*', firstSet],
      [1, 'user.update', userId],
    ] as const) {
      const expected = { op: 35, d: { type, condition: { object_id: id } } };
      expect(
        sevenTV.sent[index] === JSON.stringify(expected),
        'Send only the 7TV subscription for ' + type,
      );
    }
    const subscribedAt = Date.now();
    sevenTV.receive({ op: 5, d: { command: 'SUBSCRIBE' } });

    const cat = {
      id: 501379,
      name: 'WeirdCat',
      urls: { 1: 'https://cdn.frankerfacez.com/emote/501379/1' },
    };
    ffzRequests[0].respond({
      room: { twitch_id: Number(channelId), set: 12 },
      sets: { 12: { id: 12, emoticons: [cat] } },
    });
    await waitFor(() => has('WeirdCat'), 'Publish the independent FFZ response');
    expect(!sevenTV.closed && !betterTTV.closed, 'An FFZ response keeps live subscriptions open');
    loader.updateSettings({ ...defaults, ffz: false });
    expect(!has('WeirdCat') && has('Existing') && has('InitialSeven'), 'Disable only FFZ');
    loader.updateSettings(defaults);
    expect(has('WeirdCat') && ffzRequests.length === 1, 'Reuse the cached FFZ channel set');

    const betterTTVJoin = await waitFor(
      () => betterTTVRequests[1],
      'BetterTTV should recheck the set after the first join',
    );
    betterTTV.receive({
      name: 'emote_create',
      data: { channel: 'twitch:1', emote: { id: addedId, code: 'Foreign' } },
    });
    expect(!has('Foreign'), 'An event for another channel should be ignored');
    betterTTV.receive({
      name: 'emote_create',
      data: { channel: bttvChannel, emote: { id: addedId, code: 'Added', animated: true } },
    });
    expect(has('Added'), 'A BetterTTV addition should appear before the REST reply');
    betterTTV.receive({
      name: 'emote_update',
      data: { channel: bttvChannel, emote: { id: addedId, code: 'Renamed' } },
    });
    betterTTVJoin.respond(betterTTVSet(removed, existing, { id: caughtUpId, code: 'CaughtUp' }));
    await waitFor(() => has('CaughtUp'), 'The first join should recover changes made before it');
    expect(
      has('Renamed') && !has('Added'),
      'A stale response must preserve BetterTTV additions and aliases',
    );
    betterTTV.receive({ name: 'emote_delete', data: { channel: bttvChannel, emoteId: removedId } });
    expect(!has('RemoveMe'), 'BetterTTV should remove an emote immediately');
    betterTTV.receive({
      name: 'emote_update',
      data: { channel: bttvChannel, emote: { id: existingId, code: 'RenamedExisting' } },
    });
    expect(has('RenamedExisting') && !has('Existing'), 'BetterTTV should rename an existing emote');
    betterTTV.close();

    const catchUp = await waitFor(
      () => sevenTVRequests[1],
      'The 7TV subscription should bypass the worker cache',
    );
    expect(catchUp.init?.cache === 'no-store', 'Live 7TV reads should bypass the HTTP cache');
    expect(
      loader.current.status.sevenTV.channel === 'ready',
      '7TV should keep its ready state during a refresh',
    );
    const sharedCatchUp = refreshSevenTV(subscribedAt);
    const changedAt = Date.now();
    sevenTV.receive({ op: 0, d: { type: 'emote_set.update', body: { id: firstSet } } });
    const sharedRefreshes = [refreshSevenTV(changedAt), refreshSevenTV(changedAt)];
    await new Promise((resolve) => setTimeout(resolve, 550));
    expect(sevenTVRequests.length === 2, 'The same channel set should not be fetched concurrently');
    catchUp.respond(sevenTVSet(firstSet, 'CaughtUpSeven'));
    const catchUpReply = await sharedCatchUp;
    expect(
      catchUpReply.value?.emotes[0]?.code === 'CaughtUpSeven',
      'Tabs should share the in-flight catch-up',
    );
    const refresh = await waitFor(
      () => sevenTVRequests[2],
      'A 7TV event during a fetch should queue another read',
    );
    refresh.respond(sevenTVSet(firstSet, 'NewSeven'));
    await waitFor(
      () => has('NewSeven'),
      '7TV should publish the changed emotes without navigation',
    );
    expect(!has('CaughtUpSeven'), 'The old 7TV emote should be removed');
    const replies = await Promise.all([...sharedRefreshes, refreshSevenTV(changedAt)]);
    expect(
      replies.every((reply) => reply.value?.emotes[0]?.code === 'NewSeven'),
      'Tabs should share a new read for later events, including after the response arrives',
    );

    const reconnected = await waitFor(
      () => latestSocket('sockets.betterttv.net'),
      'BetterTTV should reconnect',
    );
    reconnected.open();
    expect(reconnected.sent[0] === betterTTV.sent[0], 'BetterTTV should rejoin the channel');

    sevenTV.receive({ op: 0, d: { type: 'user.update', body: { id: userId } } });
    const switched = await waitFor(() => sevenTVRequests[3], '7TV should read the new active set');
    switched.respond(sevenTVSet(secondSet, 'SwitchedSeven'));
    const newSubscription = await waitFor(() => {
      if (sevenTV.closed) {
        return latestSocket('events.7tv.io');
      }
    }, '7TV should replace the old subscription');
    newSubscription.receive({ op: 1, d: {} });
    expect(
      newSubscription.sent[0].includes(secondSet) && has('SwitchedSeven') && !has('NewSeven'),
      '7TV should display and subscribe to the replacement set',
    );

    const betterTTVRefresh = await waitFor(
      () => betterTTVRequests[2],
      'BetterTTV should recheck the set after reconnecting',
    );
    betterTTVRefresh.respond(
      betterTTVSet(
        removed,
        { id: addedId, code: 'Added' },
        { id: caughtUpId, code: 'Reconnected' },
      ),
    );
    await waitFor(() => has('Reconnected'), 'The refreshed BetterTTV response should arrive');
    expect(
      has('Renamed') && !has('RemoveMe'),
      'Reconnection must preserve changes the cached API has yet to reflect',
    );
    expect(!has('RenamedExisting'), 'Renaming an existing emote must not undo a later removal');

    loader.updateSettings({ ...defaults, betterTTV: false });
    expect(
      reconnected.closed && !has('Renamed'),
      'Disabling BetterTTV should close its subscription',
    );
    loader.updateSettings(defaults);
    const reenabled = latestSocket('sockets.betterttv.net');
    expect(reenabled, 'Enabling BetterTTV should restart its subscription');
    reenabled.open();
    const reenabledRefresh = await waitFor(
      () => betterTTVRequests[3],
      'BetterTTV should recheck the set when the provider is reenabled',
    );
    reenabledRefresh.respond(betterTTVSet({ id: caughtUpId, code: 'Latest' }));
    await waitFor(() => has('Latest'), 'The BetterTTV refresh after reenabling should arrive');
    expect(
      !has('Renamed'),
      'An alias must not restore an emote whose addition the API already confirmed',
    );

    loader.mount(undefined, route);
    expect(
      newSubscription.closed && reenabled.closed,
      'Unmounting chat should close subscriptions',
    );
    await checkRefreshRetries(loader, root, route);
  } finally {
    loader.mount(undefined, route);
    root.remove();
  }
}

const result = document.querySelector<HTMLOutputElement>('#result');
expect(result, 'Missing result element');
void runFixture(result, exercise);
