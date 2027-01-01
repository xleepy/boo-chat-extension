import type { Emote, EmoteProvider } from '@/entities/emote';
import { defaults } from '@/entities/settings';
import { EmoteCatalogLoader } from '@/pages/twitch-chat/model/emote-catalog-loader';
import {
  CHANNEL_REQUEST,
  CHANNEL_RESPONSE,
  chatRoute,
  installTwitchEmoteReader,
  loadChannelAvatar,
  loadTwitchEmoteSets,
} from '@/shared/lib/twitch';
import { createWaitFor, expect, rejectionOf, runFixture } from './browser-fixture';

interface SetRequest {
  provider: EmoteProvider;
  channelId?: string;
  resolve: (reply: unknown) => void;
}

const cdn = 'https://static-cdn.jtvnw.net/jtv_user_pictures/';

const waitFor = createWaitFor(800);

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

  const updates: string[] = [];
  const loader = new EmoteCatalogLoader((change) => updates.push(change));
  const settings = { ...defaults, betterTTV: false, ffz: false };
  loader.updateSettings(settings);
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

    const expiresAt = Date.now() + 60_000;
    oldChannel.resolve({ ok: true, value: { emotes: [emote('OldChannel')], expiresAt } });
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

    const failed = loader.current.status;
    loader.retryFailed();
    loader.retryFailed();
    expect(channelStatus() === 'loading', 'Retry should publish loading');
    expect(failed.sevenTV.channel === 'failed', 'Keep the previous channel status');
    expect(loader.current.status.ffz === failed.ffz, 'Keep unrelated provider statuses on retry');
    expect(forChannel('2').length === 2, 'Retry should start only one channel request');
    expect(forChannel().length === 1, 'Retry should keep the pending global request');
    for (const value of [
      { emotes: [null] },
      { emotes: [{ ...emote('WrongProvider'), provider: 'ffz' }] },
      { emotes: [emote('InvalidChannel')], sevenTVChannel: { setId: 123 } },
      { emotes: [], expiresAt: 'tomorrow' },
      { emotes: [], expiresAt: Number.MAX_SAFE_INTEGER },
    ]) {
      forChannel('2')
        .at(-1)
        ?.resolve({ ok: true, value: { expiresAt, ...value } });
      await waitFor(() => channelStatus() === 'failed', 'Reject a malformed worker response');
      loader.retryFailed();
    }
    forChannel('2')
      .at(-1)
      ?.resolve({ ok: true, value: { emotes: [], expiresAt } });
    await waitFor(
      () => channelStatus() === 'ready',
      'An empty response should be a successful load',
    );

    const shared = { ...emote('Global'), listed: false };
    updates.length = 0;
    global.resolve({ ok: true, value: { emotes: [shared], expiresAt: Date.now() + 100 } });
    await waitFor(
      () => loader.current.catalog.byCode.has('Global'),
      'The global set should survive navigation',
    );
    expect(updates[0] === 'messages', 'Refresh chat when a new code is available');
    await waitFor(() => forChannel().length === 2, 'Use the remaining life of a cached set');
    expect(updates.at(-1) === 'status', 'Keep messages intact while refreshing the set');
    forChannel()[1].resolve({
      ok: true,
      value: { emotes: [{ ...shared, hidden: true }], expiresAt },
    });
    await waitFor(
      () => loader.current.catalog.byCode.get('Global')?.hidden,
      'Publish the new visibility of an existing code',
    );
    expect(updates.at(-1) === 'selection', 'Update only selection when a code becomes hidden');

    updates.length = 0;
    const listedOnly = { ...settings, unlistedEmotes: false };
    const status = loader.current.status;
    loader.updateSettings(listedOnly);
    expect(loader.current.status === status, 'Keep all statuses when only visibility changes');
    expect(!loader.current.catalog.byCode.has('Global'), 'Apply the listing filter to chat');
    loader.updateSettings({ ...listedOnly });
    expect(updates.join() === 'messages', 'Notify once when reapplying the same listing filter');
    expect(forChannel().length === 2, 'Reuse the loaded set for listing changes');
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

async function exercisePickerCancellation(): Promise<void> {
  installTwitchEmoteReader();
  const root = document.body.appendChild(document.createElement('div'));
  const opener = root.appendChild(document.createElement('button'));
  opener.dataset.aTarget = 'emote-picker-button';
  const picker = document.createElement('div');
  picker.dataset.aTarget = 'chat-emote-picker';
  const close = picker.appendChild(document.createElement('button'));
  close.dataset.aTarget = 'emote-picker-close';
  close.onclick = () => {
    window.setTimeout(() => picker.remove(), 16);
  };
  async function cancelRead(): Promise<void> {
    const menu = new AbortController();
    const read = loadTwitchEmoteSets(root, opener, menu.signal);
    menu.abort();
    const failure = await rejectionOf(read);
    expect(failure?.reason === menu.signal.reason, 'Reject the cancelled read with its reason');
  }

  function publishCatalog(): void {
    Object.assign(picker, {
      __reactFiber$fixture: {
        memoizedProps: {
          channelLogin: chatRoute(location.pathname).login,
          frequentlyUsedEmotes: [],
          globalEmotes: [{ id: '1', token: 'Ready' }],
          sortedChannelEmotes: [],
        },
      },
    });
  }

  let opens = 0;
  opener.onclick = () => {
    opens++;
    root.append(picker);
    if (opens === 2) {
      publishCatalog();
    }
  };

  try {
    const cancelled = cancelRead();
    const reopened = loadTwitchEmoteSets(root, opener, new AbortController().signal);
    await waitFor(() => opens === 2, 'Reopening should not wait for the cancelled catalog timeout');
    const [, sets] = await Promise.all([cancelled, reopened]);
    expect(
      sets.global[0]?.code === 'Ready',
      'Read the new catalog after the previous picker closes',
    );
    expect(!picker.isConnected, 'Close the native picker after reading the catalog');
    expect(
      !root.classList.contains('tcl-reading-twitch-emotes'),
      'Restore native picker visibility',
    );

    // Twitch can mount the dialog after the first poll, even if Boo has already closed.
    let lateReads = 0;
    picker.addEventListener('twitch-7tv-lite:twitch-emotes', () => lateReads++);
    for (const replaceButton of [false, true]) {
      const mounted = Promise.withResolvers<void>();
      opener.onclick = () => {
        window.setTimeout(() => {
          root.append(picker);
          mounted.resolve();
        }, 100);
      };
      const read = cancelRead();
      const replacement = document.createElement('button');
      if (replaceButton) {
        opener.replaceWith(replacement);
      }
      await Promise.all([read, mounted.promise]);
      expect(!picker.isConnected, 'Close a late Twitch dialog even after replacing the opener');
      expect(lateReads === 0, 'Do not read a delayed catalog after cancellation');
      if (replaceButton) {
        replacement.replaceWith(opener);
      }
    }

    // Keep the dialog but withhold its catalog, so the first poll can see it before abort.
    Object.assign(picker, { __reactFiber$fixture: {} });
    const url = location.href;
    for (const alreadyMounted of [false, true]) {
      try {
        opener.onclick = alreadyMounted ? () => root.append(picker) : null;
        const previousChannel = cancelRead();
        history.replaceState(null, '', '/nextchannel');
        if (!alreadyMounted) {
          root.append(picker);
        }
        await previousChannel;
        expect(picker.isConnected, 'Leave the new channel’s native picker open');
        expect(!root.classList.contains('tcl-reading-twitch-emotes'), 'Reveal the new picker');
      } finally {
        picker.remove();
        history.replaceState(null, '', url);
      }
    }

    const other = root.appendChild(document.createElement('div'));
    other.className = 'chat-input';
    const foreign = other.appendChild(document.createElement('button'));
    foreign.dataset.aTarget = 'emote-picker-button';
    let foreignClicks = 0;
    foreign.onclick = () => {
      foreignClicks++;
    };
    const owner = root.appendChild(document.createElement('div'));
    owner.className = 'chat-input';
    owner.append(opener);
    opener.onclick = () => owner.append(picker);
    for (const cancel of [true, false]) {
      const menu = new AbortController();
      const before: number = lateReads;
      const read = loadTwitchEmoteSets(root, opener, menu.signal);
      expect(lateReads === before + 1, 'Poll the original input before Twitch moves the picker');
      other.append(picker);
      publishCatalog();
      if (cancel) {
        menu.abort();
      }
      const failure = await rejectionOf(read);
      expect(failure, 'Reject a catalog that now belongs to another input');
      if (cancel) {
        expect(failure.reason === menu.signal.reason, 'Keep the original cancellation reason');
      }
      expect(lateReads === before + 1, 'Stop polling a picker moved to another input');
      expect(picker.parentElement === other, 'Leave the other input’s close button alone');
      expect(!root.classList.contains('tcl-reading-twitch-emotes'), 'Reveal the moved picker');
      picker.remove();
      Object.assign(picker, { __reactFiber$fixture: {} });
    }

    // Some Twitch dialogs only have a toggle in the input toolbar.
    close.remove();
    const toggle = document.createElement('button');
    toggle.dataset.aTarget = 'emote-picker-button';
    let toggles = 0;
    toggle.onclick = () => {
      toggles++;
      picker.hidden = !picker.hidden;
    };
    opener.onclick = null;
    const lateDialog = cancelRead();
    opener.replaceWith(toggle);
    root.append(picker);
    await lateDialog;
    expect(foreignClicks === 0, 'Leave the earlier picker button of another input alone');
    expect(toggles === 1 && picker.hidden, 'Dismiss a late dialog with the replacement toggle');

    picker.remove();
    picker.hidden = false;
    toggle.replaceWith(opener);
    const ambiguous = cancelRead();
    opener.replaceWith(toggle);
    owner.append(foreign);
    root.append(picker);
    await ambiguous;
    expect(toggles === 1 && foreignClicks === 0, 'Do not guess between two replacement buttons');
    foreign.remove();

    picker.remove();
    picker.hidden = false;
    toggle.replaceWith(opener);
    opener.onclick = () => root.append(picker);
    const closedDialog = cancelRead();
    opener.replaceWith(toggle);
    picker.hidden = true;
    await closedDialog;
    expect(toggles === 1 && picker.hidden, 'Do not reopen a dialog Twitch already dismissed');
    picker.remove();
    toggle.replaceWith(opener);
    opener.onclick = null;
    const missingRead = cancelRead();
    await waitFor(
      () => !root.classList.contains('tcl-reading-twitch-emotes'),
      'A missing dialog should not hold the next read until the catalog timeout',
    );
    await missingRead;
  } finally {
    root.remove();
  }
}

const result = document.querySelector<HTMLOutputElement>('#result');
expect(result, 'Missing result element');
void runFixture(result, async () => {
  await exerciseCatalog();
  await exerciseAvatar();
  await exercisePickerCancellation();
});
