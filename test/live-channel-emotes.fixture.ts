import { defaults } from '@/entities/settings';
import { EmoteCatalogLoader } from '@/pages/twitch-chat/model/emote-catalog-loader';
import { CHANNEL_REQUEST, CHANNEL_RESPONSE, chatRoute } from '@/shared/lib/twitch';

const channelId = '89057996';
const userId = '01H215QB2G0000RZ6N0QXF6Z2H';
const firstSet = '01H215QZJR000CVRT9DGWRABE5';
const secondSet = '01H215QZJR000CVRT9DGWRABE6';
const addedId = '5f1b0186cf6d2144653d2970';
const removedId = '5f1b0186cf6d2144653d2971';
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

function expect(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(message);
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

async function exercise(): Promise<void> {
  let onMessage: WorkerMessageHandler | undefined;
  const extensionId = 'boo-chat-fixture';
  Object.assign(globalThis, {
    WebSocket: FixtureSocket,
    async fetch(input: string, init?: RequestInit): Promise<Response> {
      const { hostname, pathname } = new URL(input);
      if (pathname.endsWith('/global')) {
        if (hostname === 'api.7tv.app') return response({ emotes: [] });
        return response([]);
      }
      expect(pathname.endsWith(`/users/twitch/${channelId}`), 'Unexpected emote API request');
      const requests = hostname === 'api.7tv.app' ? sevenTVRequests : betterTTVRequests;
      return new Promise((resolve) => {
        requests.push({ init, respond: (body) => resolve(response(body)) });
      });
    },
    chrome: {
      runtime: {
        id: extensionId,
        getURL: (path: string) => `chrome-extension://${extensionId}/${path}`,
        onMessage: {
          addListener(listener: WorkerMessageHandler) {
            onMessage = listener;
          },
        },
        sendMessage(request: unknown): Promise<unknown> {
          return new Promise((resolve, reject) => {
            const sender = { id: extensionId, origin: 'https://www.twitch.tv' };
            if (!onMessage?.(request, sender, resolve))
              reject(new Error('Worker rejected request'));
          });
        },
      },
    },
  });
  await import('@/app/entrypoints/worker');

  const route = chatRoute('/tomatosyell');
  const root = document.body.appendChild(document.createElement('div'));
  root.addEventListener(CHANNEL_REQUEST, () => {
    root.dispatchEvent(
      new CustomEvent(CHANNEL_RESPONSE, { detail: { id: channelId, login: route.login } }),
    );
  });
  const loader = new EmoteCatalogLoader(() => {});
  const has = (code: string) => loader.current.catalog.byCode.has(code);
  const staleBetterTTV = { channelEmotes: [{ id: removedId, code: 'RemoveMe' }], sharedEmotes: [] };

  try {
    loader.mount(root, route);
    expect(
      sevenTVRequests[0] && betterTTVRequests[0],
      'Both initial channel requests should start',
    );
    sevenTVRequests[0].respond(sevenTVSet(firstSet, 'InitialSeven'));

    const betterTTV = latestSocket('sockets.betterttv.net');
    expect(betterTTV, 'BetterTTV should connect during the initial request');
    betterTTV.open();
    expect(
      betterTTV.sent[0] === JSON.stringify({ name: 'join_channel', data: { name: bttvChannel } }),
      'BetterTTV should join the mounted Twitch channel',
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
    betterTTVRequests[0].respond(staleBetterTTV);
    await waitFor(() => has('RemoveMe'), 'The initial BetterTTV response should arrive');
    expect(
      has('Renamed') && !has('Added'),
      'A stale response must preserve BetterTTV additions and aliases',
    );
    betterTTV.receive({ name: 'emote_delete', data: { channel: bttvChannel, emoteId: removedId } });
    expect(!has('RemoveMe'), 'BetterTTV should remove an emote immediately');
    betterTTV.close();

    const sevenTV = await waitFor(
      () => latestSocket('events.7tv.io'),
      '7TV should watch the channel set',
    );
    sevenTV.open();
    sevenTV.receive({ op: 1, d: {} });
    expect(sevenTV.sent.length === 2, '7TV should subscribe to the set and the user');
    expect(
      sevenTV.sent[0].includes(firstSet) && sevenTV.sent[1].includes(userId),
      '7TV should subscribe by the REST IDs',
    );
    sevenTV.receive({ op: 5, d: { command: 'SUBSCRIBE' } });
    const catchUp = await waitFor(
      () => sevenTVRequests[1],
      'The 7TV subscription should bypass the worker cache',
    );
    expect(catchUp.init?.cache === 'no-store', 'Live 7TV reads should bypass the HTTP cache');
    expect(
      loader.current.status.sevenTV.channel === 'ready',
      '7TV should keep its ready state during a refresh',
    );
    sevenTV.receive({ op: 0, d: { type: 'emote_set.update', body: { id: firstSet } } });
    await new Promise((resolve) => setTimeout(resolve, 550));
    expect(sevenTVRequests.length === 2, 'The same channel set should not be fetched concurrently');
    catchUp.respond(sevenTVSet(firstSet, 'InitialSeven'));
    const refresh = await waitFor(
      () => sevenTVRequests[2],
      'A 7TV event during a fetch should queue another read',
    );
    refresh.respond(sevenTVSet(firstSet, 'NewSeven'));
    await waitFor(
      () => has('NewSeven'),
      '7TV should publish the changed emotes without navigation',
    );
    expect(!has('InitialSeven'), 'The old 7TV emote should be removed');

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
      if (sevenTV.closed) return latestSocket('events.7tv.io');
    }, '7TV should replace the old subscription');
    newSubscription.receive({ op: 1, d: {} });
    expect(
      newSubscription.sent[0].includes(secondSet) && has('SwitchedSeven') && !has('NewSeven'),
      '7TV should display and subscribe to the replacement set',
    );

    const betterTTVRefresh = await waitFor(
      () => betterTTVRequests[1],
      'BetterTTV should recheck the set after reconnecting',
    );
    betterTTVRefresh.respond(staleBetterTTV);
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(
      has('Renamed') && !has('RemoveMe'),
      'Reconnection must preserve changes the cached API has yet to reflect',
    );

    loader.updateSettings({ ...defaults, betterTTV: false });
    expect(
      reconnected.closed && !has('Renamed'),
      'Disabling BetterTTV should close its subscription',
    );
    loader.mount(undefined, route);
    expect(newSubscription.closed, 'Unmounting chat should close the 7TV subscription');
  } finally {
    loader.mount(undefined, route);
    root.remove();
  }
}

const result = document.querySelector<HTMLOutputElement>('#result');
expect(result, 'Missing result element');
void exercise().then(
  () => {
    result.dataset.status = 'passed';
  },
  (error: unknown) => {
    result.dataset.status = 'failed';
    result.textContent = String(error);
  },
);
