import type { Emote, EmoteProvider } from '@/entities/emote';
import { defaults } from '@/entities/settings';
import { EmoteCatalogLoader } from '@/pages/twitch-chat/model/emote-catalog-loader';
import {
  CHANNEL_REQUEST,
  CHANNEL_RESPONSE,
  chatRoute,
  loadChannelAvatar,
} from '@/shared/lib/twitch';

interface SetRequest {
  provider: EmoteProvider;
  channelId?: string;
  resolve: (reply: unknown) => void;
}

const cdn = 'https://static-cdn.jtvnw.net/jtv_user_pictures/';

function expect(condition: unknown, message: string): asserts condition {
  if (!condition) {
    throw new Error(message);
  }
}

async function waitFor(check: () => unknown, message: string): Promise<void> {
  const deadline = performance.now() + 800;
  while (!check() && performance.now() < deadline) {
    await new Promise((resolve) => setTimeout(resolve, 16));
  }
  expect(check(), message);
}

function emote(code: string): Emote {
  const id = '100000000000000000000001';
  return {
    provider: 'sevenTV',
    id,
    code,
    page: 'https://7tv.app/emotes/' + id,
    image: 'https://cdn.7tv.app/emote/' + id + '/2x.webp',
    width: 28,
    height: 28,
    listed: true,
    overlay: false,
  };
}

async function exerciseCatalog(): Promise<void> {
  const requests: SetRequest[] = [];
  Object.assign(globalThis, {
    chrome: {
      runtime: {
        sendMessage({ provider, channelId }: Omit<SetRequest, 'resolve'>): Promise<unknown> {
          return new Promise((resolve) => requests.push({ provider, channelId, resolve }));
        },
      },
    },
  });
  const firstRoute = chatRoute('/first');
  const secondRoute = chatRoute('/second');
  const root = document.body.appendChild(document.createElement('div'));
  let broadcaster = { id: '1', login: 'first' };
  root.addEventListener(CHANNEL_REQUEST, () => {
    root.dispatchEvent(new CustomEvent(CHANNEL_RESPONSE, { detail: broadcaster }));
  });

  const loader = new EmoteCatalogLoader(() => {});
  loader.updateSettings({ ...defaults, betterTTV: false, ffz: false });
  const forChannel = (id?: string) => requests.filter((request) => request.channelId === id);
  const channelStatus = () => loader.current.status.sevenTV.channel;
  try {
    loader.mount(root, firstRoute);
    const [global] = forChannel();
    const [oldChannel] = forChannel('1');
    expect(global && oldChannel, 'The first route should request both sets');

    loader.mount(root, secondRoute);
    expect(channelStatus() === 'loading', 'The new channel should be loading during setup');
    expect(forChannel('1').length === 1, 'The old chat identity should be rejected');
    broadcaster = { id: '2', login: 'second' };
    await waitFor(
      () => forChannel('2').length === 1,
      'The new channel should start loading before the global request completes',
    );

    oldChannel.resolve({ ok: true, value: { emotes: [emote('OldChannel')] } });
    forChannel('2')[0].resolve({ ok: false });
    await waitFor(() => channelStatus() === 'failed', 'A failed request should publish failure');
    expect(
      !loader.current.catalog.byCode.has('OldChannel'),
      'A late old set must stay out of the catalog',
    );
    expect(
      loader.current.status.sevenTV.global === 'loading',
      'The global set should still be pending',
    );

    loader.retryFailed();
    loader.retryFailed();
    expect(channelStatus() === 'loading', 'Retry should publish loading');
    expect(forChannel('2').length === 2, 'Retry should start only one channel request');
    expect(forChannel().length === 1, 'Retry should keep the pending global request');
    for (const value of [
      { emotes: [null] },
      { emotes: [{ ...emote('WrongProvider'), provider: 'ffz' }] },
      { emotes: [emote('InvalidChannel')], sevenTVChannel: { setId: 123 } },
    ]) {
      forChannel('2').at(-1)?.resolve({ ok: true, value });
      await waitFor(() => channelStatus() === 'failed', 'Reject a malformed worker response');
      loader.retryFailed();
    }
    forChannel('2')
      .at(-1)
      ?.resolve({ ok: true, value: { emotes: [] } });
    await waitFor(
      () => channelStatus() === 'ready',
      'An empty response should be a successful load',
    );

    global.resolve({ ok: true, value: { emotes: [emote('Global')] } });
    await waitFor(
      () => loader.current.catalog.byCode.has('Global'),
      'The global set should survive navigation',
    );
  } finally {
    loader.mount(undefined, secondRoute);
    root.remove();
  }
}

async function exerciseAvatar(): Promise<void> {
  const originalFetch = window.fetch;
  let requestSignal: AbortSignal | undefined;
  window.fetch = async (_url, options) => {
    requestSignal = options?.signal ?? undefined;
    return new Response(null, { status: 503 });
  };
  const username = document.head.appendChild(document.createElement('meta'));
  username.setAttribute('property', 'og:profile:username');
  username.content = 'first';
  const avatar = document.head.appendChild(document.createElement('meta'));
  avatar.setAttribute('property', 'og:image');
  avatar.content = cdn + 'first.png';
  const main = document.body.appendChild(document.createElement('main'));
  try {
    const events = new AbortController();
    const avatarRequest = loadChannelAvatar('second', events.signal);
    const profile = main.appendChild(document.createElement('a'));
    profile.href = '/second';
    const image = profile.appendChild(document.createElement('img'));
    image.className = 'tw-image-avatar';
    image.src = cdn + 'second.png';
    const avatarUrl = await avatarRequest;
    expect(
      avatarUrl === image.src,
      'The first menu should pick up the new profile after it renders',
    );

    const dismissed = loadChannelAvatar('third', events.signal);
    expect(requestSignal && !requestSignal.aborted, 'Start loading a new profile');
    events.abort();
    const dismissedAvatar = await dismissed;
    expect(dismissedAvatar === undefined, 'Dismissing the menu should cancel avatar lookup');
    expect(requestSignal.aborted, 'Dismissing the menu aborts the profile request');
  } finally {
    window.fetch = originalFetch;
    username.remove();
    avatar.remove();
    main.remove();
  }
}

const result = document.querySelector<HTMLOutputElement>('#result');
expect(result, 'Missing result element');
void exerciseCatalog()
  .then(exerciseAvatar)
  .then(
    () => {
      result.dataset.status = 'passed';
    },
    (error: unknown) => {
      result.dataset.status = 'failed';
      result.textContent = String(error);
    },
  );
