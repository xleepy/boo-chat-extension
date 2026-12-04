import chatStyles from '../extension/chat.css';
import { largeEmoteImage, sevenTVImageUrl } from '@/entities/emote';
import type { Emote, EmoteProvider } from '@/entities/emote';
import { defaults } from '@/entities/settings';
import { createLocaleStore } from '@/shared/i18n';
import { ChatRows } from '@/widgets/chat-messages';

const pixel = 'data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7';

function expect(condition: unknown, message: string): asserts condition {
  if (!condition) {
    throw new Error(message);
  }
}

function makeEmote(code: string, provider: EmoteProvider): Emote {
  return {
    code,
    provider,
    id: '54fa8f1401e468494b85b537',
    page: 'https://example.com/emote',
    image: pixel,
    width: 28,
    height: 28,
    listed: true,
    overlay: false,
  };
}

const awaitRender = () => new Promise<void>((resolve) => window.setTimeout(resolve, 55));
const tooltip = () => document.querySelector<HTMLElement>('#tcl-chat-tooltip');

async function exercise(): Promise<void> {
  document.head.appendChild(document.createElement('style')).textContent = chatStyles;
  const root = document.body.appendChild(document.createElement('main'));
  root.style.cssText = 'width: 250px; height: 490px; padding-top: 85px; box-sizing: border-box';
  document.body.style.margin = '16px';

  const row = root.appendChild(document.createElement('div'));
  row.className = 'chat-line__message';
  const reply = row.appendChild(document.createElement('button'));
  reply.className = 'reply-line';
  reply.title = 'Open thread';
  reply.setAttribute('aria-describedby', 'native-description');
  const quote = reply.appendChild(document.createElement('p'));
  quote.textContent = 'Replying to @pixeltea: This is a long…';
  quote.title = 'Replying to @pixeltea: This is a long message: keep its complete text.';
  // The thread control has its own title, separate from the quoted message.
  const fullQuote = quote.title;
  const message = row.appendChild(document.createElement('span'));
  message.dataset.aTarget = 'chat-line-message-body';
  message.textContent = '7TVSample BttvSample';

  const sevenTV = makeEmote('7TVSample', 'sevenTV');
  const betterTTV = makeEmote('BttvSample', 'betterTTV');
  const emotes = new Map([sevenTV, betterTTV].map((item) => [item.code, item]));
  const locale = createLocaleStore('en');
  let settings = { ...defaults, copyMessages: true };
  const chat = new ChatRows(locale, () => ({ settings, emotes }));
  Object.defineProperty(navigator, 'clipboard', {
    value: { writeText: () => Promise.resolve() },
  });
  chat.mount(root);
  try {
    chat.invalidate();
    await awaitRender();
    expect(quote.getAttribute('title') === '', 'Replace the browser title on the quoted message');
    expect(reply.title === 'Open thread', 'Preserve the separate thread control title');
    quote.dispatchEvent(new PointerEvent('pointerover', { bubbles: true, pointerType: 'mouse' }));
    expect(
      tooltip()?.querySelector('.tcl-chat-tooltip-author')?.textContent === '@pixeltea' &&
        tooltip()?.textContent?.endsWith('This is a long message: keep its complete text.'),
      'Read the original author and full message from the reply title',
    );
    expect(
      reply.getAttribute('aria-describedby') === 'native-description tcl-chat-tooltip',
      'Keep the original accessible description while the custom hint is open',
    );
    quote.title = 'Replying to @pixeltea: The reply preview changed.';
    chat.updateReplyTooltip(row);
    expect(quote.getAttribute('title') === '', 'Suppress a title rewritten by Twitch');
    expect(tooltip()?.textContent?.endsWith('The reply preview changed.'), 'Refresh the open hint');
    reply.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    expect(!tooltip(), 'Escape dismisses the reply tooltip');
    expect(
      reply.getAttribute('aria-describedby') === 'native-description',
      'Restore the original accessible description on dismissal',
    );

    const copy = row.querySelector<HTMLButtonElement>('.tcl-copy');
    expect(copy && !copy.hasAttribute('title'), 'Replace the browser title on the copy control');
    copy.dispatchEvent(new FocusEvent('focusin', { bubbles: true }));
    expect(tooltip()?.textContent === 'Copy message', 'Focus shows the copy hint');
    copy.click();
    await awaitRender();
    expect(tooltip()?.textContent === 'Copied', 'Clipboard feedback updates the open hint');

    const [first, second] = row.querySelectorAll<HTMLAnchorElement>('.tcl-emote');
    expect(first && second, 'Both third-party emotes are available');
    const rowGeometry = row.getBoundingClientRect();
    first.click();
    expect(
      tooltip()?.querySelector('.tcl-chat-tooltip-provider')?.textContent === '7TV' &&
        tooltip()?.querySelector('.tcl-chat-tooltip-name')?.textContent === sevenTV.code,
      'The first click opens the 7TV preview',
    );
    expect(
      tooltip()?.querySelector('img')?.getBoundingClientRect().width === 76,
      'The preview enlarges the image to 76 pixels',
    );
    const card = tooltip()?.getBoundingClientRect();
    const bounds = root.getBoundingClientRect();
    expect(card && card.left >= bounds.left && card.right <= bounds.right, 'Stay within the chat');
    expect(row.getBoundingClientRect().height === rowGeometry.height, 'Preserve chat row geometry');
    expect(first.getAttribute('aria-expanded') === 'true', 'Expose emote disclosure state');
    second.dispatchEvent(new KeyboardEvent('keydown', { key: ' ', bubbles: true }));
    expect(
      tooltip()?.querySelector('.tcl-chat-tooltip-provider')?.textContent === 'BetterTTV' &&
        first.getAttribute('aria-expanded') === 'false' &&
        second.getAttribute('aria-expanded') === 'true',
      'Space switches to the BetterTTV preview',
    );
    second.click();
    expect(!tooltip(), 'Clicking the same emote dismisses its preview');
    let followsLink = false;
    first.addEventListener(
      'click',
      (event) => {
        followsLink = event.ctrlKey && !event.defaultPrevented;
        event.preventDefault();
      },
      { once: true },
    );
    first.dispatchEvent(
      new MouseEvent('click', { bubbles: true, ctrlKey: true, cancelable: true }),
    );
    expect(followsLink && !tooltip(), 'Modified clicks still follow the provider link');
    first.click();
    root.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, pointerType: 'mouse' }));
    expect(!tooltip(), 'Outside presses dismiss the preview');

    settings = { ...settings, showReplies: false };
    chat.updateSettings({ showReplies: false });
    await awaitRender();
    expect(
      quote.title === 'Replying to @pixeltea: The reply preview changed.',
      'Restore native title when disabled',
    );
    settings = { ...settings, showReplies: true };
    quote.title = fullQuote;
    chat.updateSettings({ showReplies: true });
    await awaitRender();
    expect(quote.getAttribute('title') === '', 'Re-enable the custom reply tooltip');
  } finally {
    chat.mount(undefined);
  }
  expect(
    quote.title === fullQuote && !tooltip(),
    'Restore the native title and remove the popup on unmount',
  );

  const still = 'https://cdn.betterttv.net/emote/' + betterTTV.id + '/2x.png';
  const bttvImage = largeEmoteImage({ ...betterTTV, stillImage: still }, false, () => {});
  expect(bttvImage.src.endsWith('/3x.png'), 'Use the high-resolution still BetterTTV image');
  bttvImage.dispatchEvent(new Event('error'));
  expect(bttvImage.src === still, 'Fall back to the original BetterTTV size');
  const sevenImage = largeEmoteImage(
    { ...sevenTV, image: sevenTVImageUrl(sevenTV.id) },
    true,
    () => {},
  );
  expect(sevenImage.src.endsWith('/4x.webp'), 'Use the high-resolution 7TV image');
}

const result = document.querySelector<HTMLOutputElement>('#result');
if (result) {
  void exercise().then(
    () => {
      result.dataset.status = 'passed';
    },
    (error: unknown) => {
      result.dataset.status = 'failed';
      result.textContent = String(error);
    },
  );
}
