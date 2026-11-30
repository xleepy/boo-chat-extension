import '@/app/entrypoints/twitch-channel';
import chatStyles from '../extension/chat.css';
import { sevenTVImageUrl, sevenTVLargeImageUrl } from '@/entities/emote';
import type { Emote } from '@/entities/emote';
import { defaults } from '@/entities/settings';
import { createLocaleStore } from '@/shared/i18n';
import { chatRoute, watchTwitchChatRewards } from '@/shared/lib/twitch';
import { ChatRows } from '@/widgets/chat-messages';

const pixel = 'data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7';
const id = '01FAK3YXRR00093YGWG35GBM88';

function expect(condition: unknown, message: string): asserts condition {
  if (!condition) {
    throw new Error(message);
  }
}

function emote(code: string): Emote {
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
  };
}

function rewardRow(root: HTMLElement, messageId: string, ...fragments: string[]): HTMLElement {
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
  return row;
}

async function exerciseGiantEmotes(): Promise<void> {
  window.requestAnimationFrame = (callback) =>
    window.setTimeout(() => callback(performance.now()), 16);
  window.cancelAnimationFrame = (id) => window.clearTimeout(id);
  const afterRender = () => new Promise<void>((resolve) => window.setTimeout(resolve, 50));
  document.head.appendChild(document.createElement('style')).textContent = chatStyles;

  const channelLogin = chatRoute(location.pathname).login;
  expect(channelLogin, 'The fixture should resolve to a chat route');
  const root = document.body.appendChild(document.createElement('main'));
  root.dataset.testSelector = 'chat-room-component-layout';
  const giant = rewardRow(root, 'giant-message', 'First ', '(yoshiJAM) hello');
  const regular = rewardRow(root, 'regular-message', 'yoshiJAM');
  const wrongChannel = rewardRow(root, 'foreign-message', 'yoshiJAM');
  const untracked = rewardRow(root, 'untracked-message', 'FFZ:GE yoshiJAM');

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
  Object.assign(root, {
    __reactFiber$fixture: {
      return: {
        memoizedProps: { channelLogin, setChatConnectionAPI() {} },
        child: { stateNode: service },
      },
    },
  });

  watchTwitchChatRewards(root);
  expect(listeners.size === 1, 'Connect to the current channel service');
  for (const receive of listeners) {
    receive({ channel: `#${channelLogin}`, rewardID: 'giant', message: { id: 'giant-message' } });
    receive({
      channel: `#${channelLogin}`,
      rewardID: 'regular',
      message: { id: 'regular-message' },
    });
    receive({ channel: '#other', rewardID: 'giant', message: { id: 'foreign-message' } });
  }

  const emotes = new Map(['First', 'yoshiJAM'].map((code) => [code, emote(code)]));
  const rows = new ChatRows(createLocaleStore('en'), () => ({ settings: defaults, emotes }));
  rows.mount(root);
  try {
    rows.invalidate();
    await afterRender();
    const image = giant.querySelector<HTMLImageElement>('.tcl-giant-emote img');
    expect(image?.alt === 'yoshiJAM', 'Enlarge the last 7TV emote across message fragments');
    await image.decode();
    expect(
      image.getBoundingClientRect().height === 128,
      'Display the emote at four times its size',
    );
    expect(
      giant.querySelectorAll('img[alt="yoshiJAM"]').length === 1,
      'Move the emote below the text',
    );
    expect(
      giant.querySelector('[data-a-target="chat-line-message-body"] img[alt="First"]'),
      'Keep earlier emotes inline',
    );
    expect(
      regular.querySelector('img')?.getBoundingClientRect().height === 32,
      'Keep an identically titled reward inline',
    );
    expect(
      !wrongChannel.querySelector('.tcl-giant-emote'),
      'Ignore redemptions from another channel',
    );
    expect(!untracked.querySelector('.tcl-giant-emote'), 'Require a real, tracked redemption');

    rows.invalidate();
    await afterRender();
    expect(
      giant.querySelectorAll('.tcl-giant-emote').length === 1,
      'Reuse the reward on rerenders',
    );

    watchTwitchChatRewards(undefined);
    expect([...listeners].length === 0, 'Unsubscribe when the chat leaves');
    rows.invalidate();
    await afterRender();
    expect(
      !root.querySelector('.tcl-giant-emote'),
      'Forget previous redemptions when the chat leaves',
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
    watchTwitchChatRewards(undefined);
    rows.mount(undefined);
    root.remove();
  }
}

const result = document.querySelector<HTMLOutputElement>('#result');
expect(result, 'Missing result element');
void exerciseGiantEmotes().then(
  () => {
    result.dataset.status = 'passed';
  },
  (error: unknown) => {
    result.dataset.status = 'failed';
    result.textContent = String(error);
  },
);
