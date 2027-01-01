import chatStyles from '../extension/chat.css';
import { largeEmoteImage, sevenTVImageUrl } from '@/entities/emote';
import type { Emote, EmoteProvider } from '@/entities/emote';
import { defaults } from '@/entities/settings';
import { applyAppearance } from '@/features/chat-appearance';
import { createLocaleStore } from '@/shared/i18n';
import { ChatRows } from '@/widgets/chat-messages';
import { createWaitFor, expect, runFixture } from './browser-fixture';

type Dimensions = Pick<Emote, 'width' | 'height'>;

function makeEmote(code: string, provider: EmoteProvider, { width, height }: Dimensions): Emote {
  let id = '54fa8f1401e468494b85b537';
  if (provider === 'ffz') {
    id = '501379';
  }
  const pages = {
    sevenTV: 'https://7tv.app/emotes/' + id,
    betterTTV: 'https://betterttv.com/emotes/' + id,
    ffz: 'https://www.frankerfacez.com/emoticon/' + id + '-' + code,
  };
  return {
    code,
    provider,
    id,
    page: pages[provider],
    image: `data:image/svg+xml,<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}"/>`,
    width,
    height,
    listed: true,
    overlay: false,
  };
}

const waitFor = createWaitFor(1_000);
const tooltip = () => document.querySelector<HTMLElement>('#tcl-chat-tooltip');

async function checkPreviewImage(emote: Emote, { width, height }: Dimensions): Promise<DOMRect> {
  const popup = tooltip();
  const image = popup?.querySelector('img');
  expect(popup && image, `Show the preview image for ${emote.code}`);
  await new Promise<void>((resolve, reject) => {
    image.addEventListener('load', () => resolve(), { once: true });
    image.addEventListener('error', () => reject(new Error(`Failed to load ${emote.code}`)), {
      once: true,
    });
  });
  expect(
    image.naturalWidth / image.naturalHeight === width / height,
    `Load the expected image proportions for ${emote.code}`,
  );
  const frame = image.getBoundingClientRect();
  expect(
    frame.width === width && frame.height === height,
    `Expected a ${width} × ${height} preview for ${emote.code}, got ${frame.width} × ${frame.height}`,
  );
  return popup.getBoundingClientRect();
}

function checkProviderLink(emote: Emote): void {
  const link = tooltip()?.querySelector<HTMLAnchorElement>('a.tcl-chat-tooltip-provider');
  expect(link?.href === emote.page, 'Link to the displayed emote on its provider website');
  expect(link.target === '_blank', 'Keep Twitch open in its own tab');
  expect(
    link.relList.contains('noopener') && link.relList.contains('noreferrer'),
    'Isolate the new tab',
  );
  expect(
    link.getAttribute('aria-label')?.includes(emote.code),
    'Identify the emote for screen readers',
  );
  link.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, pointerType: 'mouse' }));
  expect(link.isConnected, 'Pressing the source link must keep it available for the click');
}

function failInlineImage(anchor: HTMLAnchorElement, emote: Emote): void {
  const image = anchor.querySelector('img');
  expect(image, 'Find the inline image before simulating a failure');
  image.dispatchEvent(new Event('error'));
  expect(anchor.textContent === emote.code && anchor.href === emote.page, 'Keep the emote link');
  for (const name of ['role', 'aria-expanded', 'aria-controls']) {
    expect(!anchor.hasAttribute(name), 'Remove ' + name + ' from the fallback link');
  }
}

function hover(element: HTMLElement): void {
  element.dispatchEvent(new PointerEvent('pointerover', { bubbles: true, pointerType: 'mouse' }));
}

function replyAuthorColor(): string {
  const author = tooltip()?.querySelector('.tcl-chat-tooltip-author');
  expect(author, 'Show the quoted author');
  return getComputedStyle(author).color;
}

function checkReplyAuthorColor(chat: ChatRows, root: HTMLElement, quote: HTMLElement): void {
  const source = document.createElement('div');
  source.className = 'chat-line__message';
  const name = source.appendChild(document.createElement('span'));
  name.className = 'chat-author__display-name';
  name.dataset.aUser = 'PixelTea';
  name.textContent = 'Localized display name';
  name.style.color = 'rgb(255, 105, 180)';
  document.body.prepend(source);
  hover(quote);
  expect(replyAuthorColor() === 'rgb(191, 148, 255)', 'Ignore names outside the current chat');

  root.append(source);
  hover(quote);
  expect(
    replyAuthorColor() === getComputedStyle(name).color,
    'Match the login regardless of casing',
  );
  applyAppearance({ ...defaults, showNameColors: false });
  chat.updateSettings({ showNameColors: false });
  const popup = tooltip();
  expect(
    popup && replyAuthorColor() === getComputedStyle(popup).color,
    'Turning off name colors also updates the open tooltip',
  );
  applyAppearance(defaults);
  chat.updateSettings({ showNameColors: true });
  expect(replyAuthorColor() === name.style.color, 'Restore the author color when enabled again');

  source.dataset.aUser = 'pixeltea';
  delete name.dataset.aUser;
  source.style.setProperty('--name-color', 'rgb(0, 255, 127)');
  name.style.color = 'var(--name-color)';
  quote.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
  applyAppearance({ ...defaults, showNameColors: false });
  chat.updateSettings({ showNameColors: false });
  hover(quote);
  expect(replyAuthorColor() !== 'rgb(0, 255, 127)', 'Open the hint with name colors disabled');
  applyAppearance(defaults);
  chat.updateSettings({ showNameColors: true });
  expect(
    replyAuthorColor() === 'rgb(0, 255, 127)',
    'Resolve the row color when enabling name colors on an already open hint',
  );
  source.remove();
  hover(quote);
  expect(
    replyAuthorColor() === 'rgb(191, 148, 255)',
    'Use the theme accent after the author leaves the chat history',
  );
  document.documentElement.classList.add('tw-root--theme-light');
  expect(
    replyAuthorColor() === 'rgb(101, 34, 198)',
    'Follow the light theme without a matching author',
  );
  document.documentElement.classList.remove('tw-root--theme-light');
}

async function checkTwitchReply(chat: ChatRows, root: HTMLElement): Promise<void> {
  const row = document.createElement('div');
  row.className = 'chat-line__message';
  row.tabIndex = 0;
  const bodyText = row.appendChild(document.createElement('div'));
  bodyText.dataset.aTarget = 'chat-line-message-body';
  const ordinary = bodyText.appendChild(document.createElement('p'));
  ordinary.textContent = '@reader: an ordinary chat message';
  ordinary.title = 'Keep this title';
  const quote = row.appendChild(document.createElement('p'));
  const author = document.createElement('span');
  author.dir = 'auto';
  author.className = 'reply-line--mentioned';
  author.textContent = '@pixeltea';
  const message = document.createElement('span');
  message.dir = 'auto';
  const fullMessage = 'Is this the original message?';
  message.textContent = 'Is this the original…';
  quote.append('Replying to ', author, ': ', message);
  quote.title = fullMessage;
  root.prepend(row);
  chat.enqueue(row);
  await waitFor(
    () => quote.tabIndex === 0,
    () => `Missing focusable reply: ${quote.outerHTML}`,
  );
  expect(
    ordinary.title === 'Keep this title' && !ordinary.hasAttribute('tabindex'),
    'Ignore mentions inside the message body',
  );
  expect(
    quote.getAttribute('title') === '' && quote.tabIndex === 0,
    'Replace the native Twitch hint',
  );
  expect(
    quote.querySelector('.reply-line--mentioned') === author && !author.hasAttribute('tabindex'),
    'Keep the viewer highlight without adding a separate focus target',
  );
  for (const target of [author, message]) {
    hover(target);
    expect(
      tooltip()?.querySelector('.tcl-chat-tooltip-author')?.textContent === '@pixeltea' &&
        tooltip()?.textContent === '@pixeltea' + fullMessage,
      'Show the full quote over both the highlighted viewer name and the message',
    );
    quote.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
  }
  checkReplyAuthorColor(chat, root, quote);
  author.classList.remove('reply-line--mentioned');
  message.textContent = '@reader: is this the original message?';
  quote.title = message.textContent;
  chat.updateReplyTooltip(row);
  expect(
    tooltip()?.textContent === '@pixeltea' + message.textContent,
    'Read the author from the paragraph and keep mentions in the message',
  );

  const updated = '@pixeltea: the new full message';
  quote.title = updated;
  chat.updateReplyTooltip(row);
  await waitFor(
    () => tooltip()?.textContent?.endsWith(updated),
    () => `Expected the new title before the excerpt: ${tooltip()?.textContent}`,
  );
  message.textContent = '@pixeltea: the new…';
  // Require a new render of this row before trusting the unchanged title.
  const sample = bodyText.appendChild(document.createElement('span'));
  sample.dataset.aTarget = 'chat-message-text';
  sample.textContent = '7TVSample';
  chat.enqueue(row);
  await waitFor(
    () => bodyText.querySelector('img[alt="7TVSample"]'),
    () => `Expected an emote after changing the excerpt: ${bodyText.innerHTML}`,
  );
  expect(
    tooltip()?.querySelector('.tcl-chat-tooltip-body')?.lastChild?.textContent === updated,
    'Keep the full title and the repeated author mention when Twitch updates the text later',
  );
  chat.updateReplyTooltip(row, false);
  expect(quote.title === updated, 'Restore the complete title after separate updates');
  document.documentElement.classList.add('tcl-no-replies');
  try {
    expect(!quote.getClientRects().length, 'Hide a reply without a Twitch reply wrapper');
    expect(!quote.hasAttribute('tabindex'), 'Remove keyboard focus from the hidden quote');
    expect(ordinary.getClientRects().length, 'Preserve an ordinary mention in the message body');
    const standalone = document.createElement('p');
    standalone.className = 'text-fragment';
    standalone.title = 'Original text';
    standalone.textContent = '@reader: ordinary message';
    row.prepend(standalone);
    const wrapped = document.createElement('p');
    wrapped.title = 'More text';
    const fragment = wrapped.appendChild(document.createElement('span'));
    fragment.dataset.aTarget = 'chat-message-text';
    fragment.textContent = '@reader: another message';
    standalone.after(wrapped);
    const replacement = document.createElement('p');
    replacement.textContent = '@author: New reply';
    replacement.title = 'New reply';
    quote.replaceWith(replacement);
    chat.updateReplyTooltip(row, false);
    expect(standalone.getClientRects().length, 'Keep a message fragment outside the body');
    expect(wrapped.getClientRects().length, 'Keep a paragraph wrapping a message fragment');
    expect(!replacement.getClientRects().length, 'Hide a replacement quote while disabled');
    standalone.remove();
    wrapped.remove();
    bodyText.append(quote);
    expect(quote.getClientRects().length, 'Release a paragraph reused in the message body');
    replacement.replaceWith(quote);
    chat.updateReplyTooltip(row);
    expect(!replacement.hasAttribute('data-tcl-reply-label'), 'Release the detached quote');
  } finally {
    document.documentElement.classList.remove('tcl-no-replies');
  }
  chat.updateReplyTooltip(row);
  expect(quote.getClientRects().length && quote.tabIndex === 0, 'Show the reply on re-enable');
  hover(message);
  author.textContent = '@other';
  chat.updateReplyTooltip(row);
  expect(
    tooltip()?.textContent === '@other' + message.textContent,
    'Do not reuse an earlier author’s full message when the abbreviated text happens to match',
  );
  quote.title = 'A different complete message';
  chat.updateReplyTooltip(row);
  author.textContent = '@pixeltea';
  message.textContent = 'A different...';
  chat.updateReplyTooltip(row);
  expect(
    tooltip()?.textContent === '@pixelteaA different complete message',
    'Accept a new message-only title written before both the author and the excerpt change',
  );
  message.textContent = 'A different message';
  chat.updateReplyTooltip(row);
  expect(
    tooltip()?.textContent === '@pixelteaA different message',
    'Discard an unrelated saved title',
  );

  const longMessage = 'A long quoted message. '.repeat(160).trimEnd();
  quote.title = longMessage;
  chat.updateReplyTooltip(row);
  const body = tooltip()?.querySelector<HTMLElement>('.tcl-chat-tooltip-body');
  expect(body && body.scrollHeight > body.clientHeight + 60, 'Constrain a long reply to the chat');
  let scrolled = false;
  body.addEventListener(
    'scroll',
    () => {
      scrolled = true;
    },
    { once: true },
  );
  body.scrollTop = 60;
  await waitFor(() => scrolled, 'Receive a tooltip scroll event');
  expect(body.scrollTop === 60, 'Keep the reading position after scrolling inside the tooltip');
  const popup = tooltip();
  expect(popup, 'Keep the tooltip open during resize');
  // Height can stay unchanged when the tooltip opens above the quote.
  const oldWidth = popup.style.maxWidth;
  root.style.width = '240px';
  root.style.height = '460px';
  window.dispatchEvent(new Event('resize'));
  await waitFor(
    () => popup.style.maxWidth !== oldWidth,
    () => `Resize did not change max-width from ${oldWidth}`,
  );
  expect(body.scrollTop === 60, 'Measuring the tooltip again must preserve its scroll position');
  chat.updateReplyTooltip(row);
  expect(body.scrollTop === 60, 'Refreshing an unchanged row must preserve its scroll position');
  root.style.width = '250px';
  root.style.height = '490px';

  quote.dispatchEvent(new PointerEvent('pointerout', { bubbles: true }));
  quote.title = 'Updated after leaving';
  chat.updateReplyTooltip(row);
  await new Promise((resolve) => window.setTimeout(resolve, 220));
  expect(!tooltip(), 'Refreshing a quote after pointerout must not cancel dismissal');
  quote.title = longMessage;
  chat.updateReplyTooltip(row);
  hover(message);

  const button = document.createElement('button');
  button.setAttribute('aria-describedby', 'native-description');
  row.append(button);
  button.append(quote);
  chat.updateReplyTooltip(row);
  expect(!quote.hasAttribute('tabindex') && !tooltip(), 'Release the standalone paragraph');
  button.dispatchEvent(new FocusEvent('focusin', { bubbles: true }));
  expect(
    tooltip()?.textContent?.endsWith(longMessage),
    'Use the new button and keep the full quote',
  );

  const replacement = document.createElement('button');
  button.replaceWith(replacement);
  replacement.append(quote);
  chat.updateReplyTooltip(row);
  expect(
    !tooltip() &&
      !button.hasAttribute('data-tcl-reply-hint') &&
      button.getAttribute('aria-describedby') === 'native-description',
    'Detach the old button and preserve its native description',
  );
  hover(quote);
  expect(
    tooltip()?.textContent?.endsWith(longMessage),
    'Keep the full quote across button replacement',
  );
  replacement.replaceWith(quote);
  chat.updateReplyTooltip(row);
  quote.dispatchEvent(new FocusEvent('focusin', { bubbles: true }));
  expect(
    quote.tabIndex === 0 && tooltip()?.textContent?.endsWith(longMessage),
    'Restore keyboard access after unwrapping',
  );
  chat.updateReplyTooltip(row, false);
  expect(quote.title === longMessage, 'Restore the original title after reparenting');

  chat.updateReplyTooltip(row);
  hover(quote);
  quote.removeAttribute('title');
  quote.textContent = 'An ordinary paragraph';
  chat.updateReplyTooltip(row);
  hover(quote);
  expect(
    !tooltip() &&
      !quote.hasAttribute('title') &&
      !quote.hasAttribute('tabindex') &&
      !quote.hasAttribute('data-tcl-reply-hint'),
    'Release a reused paragraph without restoring the old quote',
  );
  row.remove();
  chat.releaseRemoved(row);
}

async function checkMovedReply(chat: ChatRows, root: HTMLElement): Promise<void> {
  const first = document.createElement('div');
  const second = document.createElement('div');
  first.className = 'chat-line__message';
  second.className = 'chat-line__message';
  const quote = first.appendChild(document.createElement('p'));
  quote.className = 'reply-line';
  quote.textContent = '@author: hello';
  root.prepend(first, second);
  chat.enqueue(second);
  chat.enqueue(first);
  await waitFor(() => quote.tabIndex === 0, 'Bind the original quote');
  for (const [from, to] of [
    [first, second],
    [second, first],
    [first, second],
  ]) {
    to.append(quote);
    // Both orders occur when the destination already has an update queued.
    chat.updateReplyTooltip(second);
    chat.updateReplyTooltip(first);
    chat.updateReplyTooltip(to);
    expect(
      quote.tabIndex === 0 && quote.hasAttribute('data-tcl-reply-hint'),
      'Preserve keyboard access after moving a quote',
    );
    expect(!quote.title, 'Keep the native title suppressed while the quote is active');
    hover(quote);
    expect(tooltip()?.textContent?.endsWith('hello'), 'Show the moved quote on hover');
    quote.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    quote.focus();
    expect(tooltip()?.textContent?.endsWith('hello'), 'Show the moved quote on focus');
    chat.updateReplyTooltip(from);
    expect(tooltip(), 'Refreshing the old row cannot release the current quote');
    chat.updateReplyTooltip(to, false);
    expect(!quote.hasAttribute('tabindex') && !tooltip(), 'Release the transferred tab stop');
    quote.title = 'hello';
    chat.updateReplyTooltip(to);
    expect(quote.getAttribute('title') === '', 'Suppress the original title');
  }
  for (const row of [first, second]) {
    row.remove();
    chat.releaseRemoved(row);
  }
  expect(quote.title === 'hello' && !quote.hasAttribute('tabindex'), 'Restore the moved quote');
}

async function exercise(): Promise<void> {
  document.head.appendChild(document.createElement('style')).textContent = chatStyles;
  const root = document.body.appendChild(document.createElement('main'));
  root.className = 'chat-room';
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
  message.textContent = '7TVSample BttvSample WeirdCat';

  const sevenTV = makeEmote('7TVSample', 'sevenTV', { width: 56, height: 28 });
  const betterTTV = makeEmote('BttvSample', 'betterTTV', { width: 28, height: 28 });
  // The catalog can report a square placeholder for a portrait image.
  const ffz = { ...makeEmote('WeirdCat', 'ffz', { width: 14, height: 28 }), width: 28 };
  const emotes = new Map([sevenTV, betterTTV, ffz].map((item) => [item.code, item]));
  const locale = createLocaleStore('en');
  let settings = { ...defaults, copyMessages: true };
  const chat = new ChatRows(locale, () => ({ settings, emotes }));
  let finishCopy: () => void = () => {
    throw new Error('Expected a pending clipboard write');
  };
  Object.defineProperty(navigator, 'clipboard', {
    value: {
      writeText: () =>
        new Promise<void>((resolve) => {
          finishCopy = resolve;
        }),
    },
  });
  chat.mount(root);
  try {
    await checkMovedReply(chat, root);
    await checkTwitchReply(chat, root);
    const cat = () => row.querySelector('img[alt="WeirdCat"]');
    const previous = cat();
    chat.invalidate();
    await waitFor(
      () => !previous?.isConnected && cat(),
      () => `Missing new emote after invalidation, previous attached: ${previous?.isConnected}`,
    );
    expect(quote.getAttribute('title') === '', 'Replace the browser title on the quoted message');
    expect(reply.title === 'Open thread', 'Preserve the separate thread control title');
    hover(quote);
    expect(
      tooltip()?.querySelector('.tcl-chat-tooltip-author')?.textContent === '@pixeltea' &&
        tooltip()?.textContent?.endsWith('This is a long message: keep its complete text.'),
      'Read the original author and full message from the reply title',
    );
    expect(
      reply.getAttribute('aria-describedby') === 'native-description tcl-chat-tooltip',
      'Keep the original accessible description while the custom hint is open',
    );
    quote.title = '@pixeltea: a message starting with a mention';
    chat.updateReplyTooltip(row);
    quote.textContent = 'Replying to @pixeltea: @pixeltea: a message…';
    chat.updateReplyTooltip(row);
    expect(
      tooltip()?.textContent === '@pixeltea@pixeltea: a message starting with a mention',
      'Keep a leading mention even when the quote has no separate author span',
    );
    quote.title = 'Replying to @other: The reply preview changed.';
    chat.updateReplyTooltip(row);
    expect(
      tooltip()?.textContent === '@otherThe reply preview changed.',
      'A full reply header can update the author before the visible text changes',
    );
    quote.textContent = 'Replying to @pixeltea: The reply preview…';
    chat.updateReplyTooltip(row);
    expect(tooltip()?.textContent === '@pixelteaThe reply preview…', 'Discard the stale header');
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
    copy.dispatchEvent(new PointerEvent('pointerout', { bubbles: true }));
    finishCopy();
    await new Promise((resolve) => window.setTimeout(resolve, 0));
    expect(tooltip()?.textContent === 'Copied', 'Clipboard feedback updates the open hint');
    await new Promise((resolve) => window.setTimeout(resolve, 220));
    expect(!tooltip(), 'Late clipboard feedback must not keep the tooltip open after pointerout');

    const [first, second, third] = row.querySelectorAll<HTMLAnchorElement>('.tcl-emote');
    expect(first && second && third, 'All three third-party emotes are available');
    const rowGeometry = row.getBoundingClientRect();
    first.click();
    expect(
      tooltip()?.querySelector('.tcl-chat-tooltip-provider')?.textContent === '7TV' &&
        tooltip()?.querySelector('.tcl-chat-tooltip-name')?.textContent === sevenTV.code,
      'The first click opens the 7TV preview',
    );
    checkProviderLink(sevenTV);
    const wideCard = await checkPreviewImage(sevenTV, { width: 140, height: 70 });
    const bounds = root.getBoundingClientRect();
    expect(wideCard.left >= bounds.left && wideCard.right <= bounds.right, 'Stay within the chat');
    expect(row.getBoundingClientRect().height === rowGeometry.height, 'Preserve chat row geometry');
    expect(first.getAttribute('aria-expanded') === 'true', 'Expose emote disclosure state');
    second.dispatchEvent(new KeyboardEvent('keydown', { key: ' ', bubbles: true }));
    expect(
      tooltip()?.querySelector('.tcl-chat-tooltip-provider')?.textContent === 'BetterTTV' &&
        first.getAttribute('aria-expanded') === 'false' &&
        second.getAttribute('aria-expanded') === 'true',
      'Space switches to the BetterTTV preview',
    );
    checkProviderLink(betterTTV);
    await checkPreviewImage(betterTTV, { width: 140, height: 140 });
    third.click();
    expect(
      tooltip()?.querySelector('.tcl-chat-tooltip-provider')?.textContent === 'FrankerFaceZ' &&
        tooltip()?.querySelector('.tcl-chat-tooltip-name')?.textContent === ffz.code,
      'Clicking a channel emote opens the FrankerFaceZ preview',
    );
    checkProviderLink(ffz);
    const tallCard = await checkPreviewImage(ffz, { width: 70, height: 140 });
    expect(tallCard.width < wideCard.width, 'Narrow the card for a portrait emote');
    third.click();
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
    root.style.width = '146px';
    first.click();
    const narrowCard = await checkPreviewImage(sevenTV, { width: 120, height: 60 });
    const narrowBounds = root.getBoundingClientRect();
    expect(
      narrowCard.left >= narrowBounds.left && narrowCard.right <= narrowBounds.right,
      'Fit the card inside narrow chats',
    );
    root.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, pointerType: 'mouse' }));
    expect(!tooltip(), 'Outside presses dismiss the preview');

    root.style.width = '250px';
    first.click();
    second.setAttribute('aria-describedby', 'native-description');
    second.click();
    const providerLink = tooltip()?.querySelector<HTMLAnchorElement>('a.tcl-chat-tooltip-provider');
    expect(providerLink, 'Find the open emote source link');
    providerLink.focus();
    failInlineImage(first, sevenTV);
    expect(document.activeElement === providerLink, 'Leave the other preview focused');
    expect(!first.hasAttribute('aria-describedby'), 'Release the previous emote description');
    checkProviderLink(betterTTV);
    failInlineImage(second, betterTTV);
    expect(!tooltip(), 'Dismiss the active preview when its inline image fails');
    expect(document.activeElement === second, 'Return focus from the preview to the fallback link');
    expect(
      second.getAttribute('aria-describedby') === 'native-description',
      'Preserve unrelated descriptions on the fallback link',
    );
    second.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    expect(
      !second.hasAttribute('aria-expanded'),
      'Keep the fallback link free of disclosure state',
    );
    let ordinaryClick = false;
    second.addEventListener(
      'click',
      (event) => {
        ordinaryClick = !event.defaultPrevented;
        event.preventDefault();
      },
      { once: true },
    );
    second.click();
    expect(ordinaryClick && !tooltip(), 'Allow following the fallback link without a modifier');

    settings = { ...settings, showReplies: false };
    chat.updateSettings({ showReplies: false });
    await waitFor(
      () => quote.title === 'Replying to @pixeltea: The reply preview changed.',
      'Restore native title when disabled',
    );
    settings = { ...settings, showReplies: true };
    quote.title = fullQuote;
    chat.updateSettings({ showReplies: true });
    await waitFor(() => quote.getAttribute('title') === '', 'Re-enable the custom reply tooltip');
  } finally {
    chat.mount(undefined);
  }
  expect(
    quote.title === fullQuote && !tooltip(),
    'Restore the native title and remove the popup on unmount',
  );

  const still = 'https://cdn.betterttv.net/emote/' + betterTTV.id + '/2x.png';
  const animated = 'https://cdn.betterttv.net/emote/' + betterTTV.id + '/2x';
  const animatedImage = largeEmoteImage(
    { ...betterTTV, image: animated, stillImage: still },
    true,
    () => {},
  );
  expect(
    animatedImage.src === 'https://cdn.betterttv.net/emote/' + betterTTV.id + '/3x',
    'Enlarge animated BetterTTV images without forcing a still frame',
  );
  for (const image of [
    animated.replace(betterTTV.id, 'invalid'),
    animated + '?v=1',
    animated.replace('cdn.betterttv.net', 'example.com'),
  ]) {
    expect(
      largeEmoteImage({ ...betterTTV, image }, true, () => {}).src === image,
      'Leave unrecognized image URLs unchanged',
    );
  }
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
  void runFixture(result, exercise);
}
