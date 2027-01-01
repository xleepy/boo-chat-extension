import '@/app/entrypoints/twitch-channel';
import chatStyles from '../extension/chat.css';
import { emoteImageSelection, sevenTVImageUrl, sevenTVLargeImageUrl } from '@/entities/emote';
import type { Emote } from '@/entities/emote';
import { defaults } from '@/entities/settings';
import { createLocaleStore } from '@/shared/i18n';
import { chatRoute, watchTwitchChatRewards } from '@/shared/lib/twitch';
import { ChatRows } from '@/widgets/chat-messages';
import { createWaitFor, expect, runFixture } from './browser-fixture';

const waitFor = createWaitFor(1_000);
const pixel = 'data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7';
const id = '01FAK3YXRR00093YGWG35GBM88';

function emote(code: string, options: Partial<Emote> = {}): Emote {
  return {
    id,
    code,
    provider: 'sevenTV',
    page: `https://7tv.app/emotes/${id}`,
    image: pixel,
    width: 32,
    height: 32,
    overlay: false,
    listed: true,
    ...options,
  };
}

function rewardRow(root: HTMLElement, messageId: string, ...fragments: string[]) {
  const notice = root.appendChild(document.createElement('div'));
  notice.dataset.testSelector = 'user-notice-line';
  notice.append('Redeemed ГигаЭмоут 700');
  const row = notice.appendChild(document.createElement('div'));
  row.dataset.aTarget = 'chat-line-message';
  const body = row.appendChild(document.createElement('span'));
  body.dataset.aTarget = 'chat-line-message-body';
  for (const text of fragments) {
    const fragment = body.appendChild(document.createElement('span'));
    fragment.dataset.aTarget = 'chat-message-text';
    fragment.textContent = text;
  }
  Object.assign(row, {
    __reactFiber$fixture: { return: { memoizedProps: { message: { id: messageId } } } },
  });
  return { body, notice, row };
}

function channelService(channelLogin: string) {
  const listeners = new Set<(event: unknown) => void>();
  const reward = { __typename: 'CommunityPointsCustomReward', title: 'ГигаЭмоут', cost: 700 };
  const service = {
    props: {
      channelLogin,
      rewardMap: { giant: { ...reward, prompt: 'Enter an emote (FFZ:GE)' }, regular: reward },
    },
    client: {
      events: {
        subscribe(event: string, listener: (value: unknown) => void) {
          expect(event === 'channelpointsreward', 'Subscribe to the raw channel-points event');
          listeners.add(listener);
          return () => listeners.delete(listener);
        },
      },
    },
    onChannelPointsRewardEvent() {},
  };
  return {
    appendRoot() {
      const root = document.body.appendChild(document.createElement('main'));
      root.dataset.testSelector = 'chat-room-component-layout';
      Object.assign(root, {
        __reactFiber$fixture: {
          return: {
            memoizedProps: { channelLogin, setChatConnectionAPI() {} },
            child: { stateNode: service },
          },
        },
      });
      return root;
    },
    deliver(messageId: string, { rewardID = 'giant', channel = channelLogin } = {}) {
      for (const receive of listeners) {
        receive({ channel: `#${channel}`, rewardID, message: { id: messageId } });
      }
    },
    subscriberCount: () => listeners.size,
  };
}

function addNativeEmote(body: HTMLElement): HTMLButtonElement {
  const control = document.createElement('button');
  control.dataset.testSelector = 'emote-button';
  const name = control.appendChild(document.createElement('span'));
  name.dataset.aTarget = 'emote-name';
  const image = name.appendChild(document.createElement('img'));
  image.className = 'chat-line__message--emote';
  image.alt = 'Kappa';
  image.src = pixel;
  image.width = 28;
  image.height = 28;
  body.prepend(control);
  return control;
}

function visibleEmotes(row: HTMLElement, code: string): HTMLImageElement[] {
  return Array.from(row.querySelectorAll('img')).filter(
    (image) => image.alt === code && !image.closest('.tcl-source-hidden'),
  );
}

async function expectGiantComposition(row: HTMLElement, code: string, layerCodes: string[]) {
  const images = Array.from(row.querySelectorAll<HTMLImageElement>('.tcl-giant-emote img'));
  const [base, ...layers] = images;
  expect(base?.alt === code, `Enlarge the composition with ${code} as its base`);
  expect(
    layers.map((layer) => layer.alt).join(' ') === layerCodes.join(' '),
    'Preserve layer order',
  );
  await Promise.all(images.map((image) => image.decode()));
  const inlineHeight = Number(base.getAttribute('height'));
  expect(base.getBoundingClientRect().height === inlineHeight * 4, 'Display the base at 4x');
  for (const layer of layers) {
    const selection = emoteImageSelection(layer);
    expect(
      selection?.provider === 'sevenTV' && selection.code === layer.alt,
      'Keep the original overlay identity on the enlarged layer',
    );
    expect(getComputedStyle(layer).position === 'absolute', 'Keep the layer over the base');
    expect(layer.getBoundingClientRect().height === 128, 'Display the layer at 4x');
    expect(visibleEmotes(row, layer.alt).length === 1, 'Hide the original inline layer');
  }
  expect(visibleEmotes(row, code).length === 1, 'Show only one copy of the base emote');
}

async function checkFfzBase(row: HTMLElement, large: string, fallback: string): Promise<void> {
  await waitFor(() => row.querySelector('.tcl-giant-emote'), 'Enlarge FFZ under a 7TV layer');
  await expectGiantComposition(row, 'FFZ', ['Glow', 'Spark']);
  const image = row.querySelector<HTMLImageElement>('.tcl-giant-emote img');
  expect(image?.src === large, 'Use the advertised FFZ 4x source for the selected animation mode');
  const trigger = image.closest('a');
  expect(trigger, 'Focus the enlarged emote');
  trigger.focus();
  image.dispatchEvent(new Event('error'));
  expect(image.isConnected && image.src === fallback, 'Fall back to the matching FFZ 2x source');
  expect(emoteImageSelection(image)?.provider === 'ffz', 'Keep the base identity after fallback');
  expect(document.activeElement === trigger, 'Keep focus during the fallback download');
  image.dispatchEvent(new Event('error'));
  expect(!row.querySelector('.tcl-giant-emote'), 'Remove the unavailable giant composition');
  const inline = row.querySelector('img[alt="FFZ"]')?.closest('a');
  expect(inline && document.activeElement === inline, 'Restore focus to the inline FFZ link');
  for (const code of ['FFZ', 'Glow', 'Spark']) {
    expect(visibleEmotes(row, code).length === 1, 'Restore the inline image for ' + code);
  }
}

async function exerciseWithSlowFrames(): Promise<void> {
  const request = window.requestAnimationFrame;
  const cancel = window.cancelAnimationFrame;
  let frames = 0;
  window.requestAnimationFrame = (callback) => {
    frames++;
    const delay = frames <= 2 ? 80 : 16;
    return window.setTimeout(() => callback(performance.now()), delay);
  };
  window.cancelAnimationFrame = (id) => window.clearTimeout(id);
  try {
    await exerciseGiantEmotes();
  } finally {
    window.requestAnimationFrame = request;
    window.cancelAnimationFrame = cancel;
  }
}

async function exerciseGiantEmotes(): Promise<void> {
  document.head.appendChild(document.createElement('style')).textContent = chatStyles;

  const channelLogin = chatRoute(location.pathname).login;
  expect(channelLogin === 'praden', 'The fixture should use the fixed HTTP chat route');
  const chat = channelService(channelLogin);
  let root = chat.appendRoot();
  const giant = rewardRow(root, 'giant-message', 'First ', '(yoshiJAM) hello');
  const regular = rewardRow(root, 'regular-message', 'yoshiJAM');
  const wrongChannel = rewardRow(root, 'foreign-message', 'yoshiJAM');
  const untracked = rewardRow(root, 'untracked-message', 'FFZ:GE yoshiJAM');
  const mixed = rewardRow(
    root,
    'mixed-message',
    '  text (First\u034f), Glow https://example.com/a(b).  end  ',
  );
  const suffix = ')]}'.repeat(150);
  const brackets = rewardRow(root, 'brackets', 'First' + suffix + ' https://example.com/a([b])}!');
  const layered = rewardRow(root, 'layered-message', 'First BTTV ', 'Glow Spark');
  const ffz = rewardRow(root, 'ffz-message', 'FFZ Glow Spark');
  const native = rewardRow(root, 'native-message', ' Glow');
  const nativeControl = addNativeEmote(native.body);
  const separated = rewardRow(root, 'link-between-emotes', ' Glow');
  const link = document.createElement('a');
  link.className = 'link-fragment';
  link.href = 'https://example.com/';
  link.textContent = 'First';
  separated.body.prepend(link);
  addNativeEmote(separated.body);
  const assets = rewardRow(root, 'asset-message', 'BTTV StaticLayer');
  const staticSource = sevenTVImageUrl(id, 'static');
  let layerSources: { large: string; fallback: string } | undefined;
  const assetObserver = new MutationObserver(() => {
    const layer = assets.row.querySelector<HTMLImageElement>('.tcl-giant-emote .tcl-emote-layer');
    if (layer) {
      const large = layer.src;
      layer.dispatchEvent(new Event('error'));
      layerSources = { large, fallback: layer.src };
      assetObserver.disconnect();
    }
  });
  assetObserver.observe(assets.row, { childList: true, subtree: true });

  const available = [
    emote('First'),
    emote('yoshiJAM'),
    emote('BTTV', { provider: 'betterTTV' }),
    emote('FFZ', {
      provider: 'ffz',
      image: pixel + '#animated-2x',
      largeImage: pixel + '#animated-4x',
      stillImage: pixel + '#still-2x',
      largeStillImage: pixel + '#still-4x',
    }),
    emote('Glow', { overlay: true }),
    emote('Spark', { overlay: true }),
    emote('StaticLayer', { overlay: true, image: sevenTVImageUrl(id), stillImage: staticSource }),
  ];
  const emotes = new Map(available.map((item) => [item.code, item]));
  let settings = { ...defaults, animatedEmotes: false };
  const rows = new ChatRows(createLocaleStore('en'), () => ({ settings, emotes }));
  watchTwitchChatRewards(root);
  rows.mount(root);
  try {
    expect(chat.subscriberCount() === 1, 'Connect to the current channel service');
    for (const messageId of [
      'giant-message',
      'layered-message',
      'ffz-message',
      'native-message',
      'asset-message',
    ]) {
      chat.deliver(messageId);
    }
    chat.deliver('regular-message', { rewardID: 'regular' });
    chat.deliver('foreign-message', { channel: 'other' });
    rows.invalidate();
    // The last row may run several frames after the first reward.
    await waitFor(
      () => layerSources,
      () => `Missing still layer in ${assets.row.innerHTML}`,
    );
    await expectGiantComposition(giant.row, 'yoshiJAM', []);
    await expectGiantComposition(layered.row, 'BTTV', ['Glow', 'Spark']);
    await checkFfzBase(ffz.row, pixel + '#still-4x', pixel + '#still-2x');
    await expectGiantComposition(native.row, 'Kappa', ['Glow']);
    expect(
      !separated.body.querySelector('.tcl-emote-layer') &&
        separated.body.querySelector('a.tcl-emote img[alt="Glow"]'),
      'A Twitch link between two emotes must break the overlay composition',
    );
    expect(
      separated.body.contains(link) && link.checkVisibility({ visibilityProperty: true }),
      'Keep the original Twitch link visible',
    );
    expect(
      link.textContent === 'First' && !separated.body.querySelector('img[alt="First"]'),
      'Keep the original link label even when it matches an emote code',
    );
    expect(
      giant.body.querySelector('img[alt="First"]') &&
        layered.body.querySelector('img[alt="First"]'),
      'Keep earlier emotes inline',
    );
    expect(
      nativeControl.parentElement === native.body &&
        nativeControl.classList.contains('tcl-source-hidden'),
      'Keep the original Twitch emote control attached and hide it during giant rendering',
    );
    const nativeBase = native.row.querySelector<HTMLImageElement>('.tcl-giant-emote img');
    expect(nativeBase, 'Find the enlarged Twitch emote');
    nativeBase.closest('a')?.focus();
    nativeBase.dispatchEvent(new Event('error'));
    expect(document.activeElement === nativeControl, 'Return focus to the native emote button');
    expect(layerSources?.large.endsWith('/4x_static.webp'), 'Use 4x for the still 7TV layer');
    expect(layerSources?.fallback === staticSource, 'Fall back to the inline still source');
    expect(
      regular.row.querySelector('img')?.getBoundingClientRect().height === 32,
      'Keep an identically titled reward inline',
    );
    expect(
      !wrongChannel.row.querySelector('.tcl-giant-emote'),
      'Ignore redemptions from another channel',
    );
    expect(!untracked.row.querySelector('.tcl-giant-emote'), 'Require a real, tracked redemption');
    const bracketText = brackets.body.querySelector('.tcl-owned');
    expect(bracketText?.querySelector('img[alt="First"]'), 'Match a code before a long suffix');
    expect(
      bracketText?.textContent === suffix + ' https://example.com/a([b])}!' &&
        bracketText.querySelector('a.tcl-chat-link')?.getAttribute('href') ===
          'https://example.com/a([b])',
      'Preserve every unmatched closing bracket and keep balanced pairs inside links',
    );
    const rendered = mixed.body.querySelector('.tcl-owned');
    expect(
      rendered?.textContent === '  text (),  https://example.com/a(b).  end  ',
      'Keep whitespace and punctuation around emotes and links',
    );
    expect(
      rendered.querySelector('a.tcl-chat-link')?.getAttribute('href') ===
        'https://example.com/a(b)',
      'Keep balanced parentheses in the URL',
    );
    expect(
      rendered.querySelectorAll('a.tcl-emote').length === 2 &&
        !rendered.querySelector('.tcl-emote-layer'),
      'Recognize a repeated emote and stop its overlay composition at punctuation',
    );

    const previous = giant.row.querySelector('.tcl-giant-emote');
    expect(previous, 'Find the original giant emote');
    settings = { ...settings, animatedEmotes: true };
    rows.invalidate();
    await waitFor(
      () => !previous.isConnected && giant.row.querySelector('.tcl-giant-emote'),
      () => `Expected a new giant emote in ${giant.row.innerHTML}`,
    );
    expect(
      giant.row.querySelectorAll('.tcl-giant-emote').length === 1,
      'Reuse the reward on rerenders',
    );
    await checkFfzBase(ffz.row, pixel + '#animated-4x', pixel + '#animated-2x');

    watchTwitchChatRewards(undefined);
    rows.mount(undefined);
    expect(chat.subscriberCount() === 0, 'Unsubscribe while the chat root is absent');
    expect(
      !nativeControl.classList.contains('tcl-source-hidden'),
      'Restore the Twitch emote control',
    );
    const replacement = chat.appendRoot();
    replacement.append(giant.notice);
    root.remove();
    root = replacement;
    watchTwitchChatRewards(root);
    rows.mount(root);
    rows.invalidate();
    await waitFor(
      () => giant.row.querySelector('.tcl-giant-emote'),
      () => `Missing giant emote in replacement root: ${giant.row.innerHTML}`,
    );
    expect(chat.subscriberCount() === 1, 'Subscribe once to the replacement root');
    await expectGiantComposition(giant.row, 'yoshiJAM', []);

    history.replaceState(null, '', '/directory');
    watchTwitchChatRewards(undefined);
    history.replaceState(null, '', '/praden');
    watchTwitchChatRewards(root);
    rows.invalidate();
    await waitFor(
      () => visibleEmotes(giant.body, 'yoshiJAM').length === 1,
      () => `Expected an inline reward after navigation: ${giant.row.innerHTML}`,
    );
    expect(
      !giant.row.querySelector('.tcl-giant-emote'),
      'Clear redemptions on leaving the channel route',
    );

    expect(
      sevenTVLargeImageUrl(sevenTVImageUrl(id))?.endsWith('/4x.webp'),
      'Use the 4x animated file',
    );
    expect(
      sevenTVLargeImageUrl(sevenTVImageUrl(id, 'static'))?.endsWith('/4x_static.webp'),
      'Use the 4x still file',
    );
    expect(!sevenTVLargeImageUrl(pixel), 'Preserve unrecognized asset URLs');
  } finally {
    assetObserver.disconnect();
    watchTwitchChatRewards(undefined);
    rows.mount(undefined);
    root.remove();
  }
}

const result = document.querySelector<HTMLOutputElement>('#result');
expect(result, 'Missing result element');
void runFixture(result, exerciseWithSlowFrames);
