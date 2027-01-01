import { ROW } from '@/shared/lib/twitch';
import chatStyles from '../extension/chat.css';
import { expect, rejectionOf, runFixture } from './browser-fixture';

type StorageListener = (changes: Record<string, chrome.storage.StorageChange>) => void;
const storageListeners = new Set<StorageListener>();

function changeSetting(key: string, value: boolean | string | number | string[]): void {
  for (const listener of storageListeners) {
    listener({ [key]: { newValue: value } });
  }
}

const gif = 'data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7';
const regularEmote =
  'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAAAXNSR0IArs4c6QAAAARnQU1BAACxjwv8YQUAAAAJcEhZcwAADsMAAA7DAcdvqGQAAAANSURBVBhXY2Bg+P8fAAMCAf/Jsq3uAAAAAElFTkSuQmCC';

function nextFrame(): Promise<void> {
  return new Promise((resolve) => requestAnimationFrame(() => resolve()));
}

async function waitFor<T>(read: () => T, message: string): Promise<NonNullable<T>> {
  const deadline = performance.now() + 2_500;
  let value = read();
  while (!value && performance.now() < deadline) {
    await nextFrame();
    value = read();
  }
  expect(value, message);
  return value;
}

function appendRow(root: HTMLElement, message: string) {
  const row = root.appendChild(document.createElement('div'));
  row.dataset.aTarget = 'chat-line-message';
  const body = row.appendChild(document.createElement('div'));
  body.dataset.aTarget = 'chat-line-message-body';
  const fragment = body.appendChild(document.createElement('span'));
  fragment.className = 'text-fragment';
  const text = fragment.appendChild(document.createTextNode(message));
  return { row, body, text };
}

async function startChat(): Promise<void> {
  const { startTwitchChat } = await import('@/pages/twitch-chat');
  await startTwitchChat();
}

async function exerciseFailedStart(): Promise<void> {
  const { get } = chrome.storage.local;
  const error = new Error('Settings unavailable');
  chrome.storage.local.get = async () => {
    throw error;
  };
  try {
    for (let attempt = 0; attempt < 2; attempt++) {
      const failure = await rejectionOf(startChat());
      expect(failure?.reason === error, 'Preserve the initial storage failure');
    }
    expect(!storageListeners.size, 'Release all subscriptions after failed starts');
  } finally {
    chrome.storage.local.get = get;
  }
  await startChat();
  expect(storageListeners.size === 3, 'Subscribe once each to settings, preview sites and history');
}

async function exerciseReplyHighlights(root: HTMLElement): Promise<void> {
  const { row, body } = appendRow(root, 'PrivetDog');
  const quote = document.createElement('p');
  const author = document.createElement('span');
  author.className = 'reply-line--mentioned';
  author.textContent = '@viewer';
  quote.append('В ответ ', author, ': PrivetDog');
  quote.title = 'PrivetDog';
  body.before(quote);
  const mention = appendRow(root, '@viewer').row;

  await startChat();
  const background = (element: HTMLElement) => getComputedStyle(element).backgroundColor;
  const reference = root.appendChild(document.createElement('span'));
  function highlightColor(color: string, opacity: number): string {
    reference.style.backgroundColor = `color-mix(in srgb, ${color} ${opacity}%, transparent)`;
    return background(reference);
  }

  const plain = background(mention);
  expect(background(row) === plain, 'Leave replies unhighlighted by default');

  changeSetting('highlightRepliesToMe', true);
  const highlighted = background(row);
  expect(highlighted !== plain, 'Highlight the whole existing reply without a text rule');
  expect(background(mention) === plain, 'Ignore ordinary mentions');

  author.classList.remove('reply-line--mentioned');
  expect(background(row) === plain, 'Clear the highlight when Twitch changes the recipient');
  author.classList.add('reply-line--mentioned');
  expect(background(row) === highlighted, 'Highlight the row again when the viewer is marked');

  changeSetting('highlightColor', '#ff0000');
  expect(background(row) === highlightColor('#ff0000', 25), 'Use red at the default opacity');
  changeSetting('highlightOpacity', 30);
  expect(background(row) === highlightColor('#ff0000', 30), 'Update the red highlight to 30%');

  changeSetting('highlightRules', '{#00ff00} !PrivetDog');
  const ruleColor = highlightColor('#00ff00', 30);
  await waitFor(() => background(row) === ruleColor, 'Prefer the green rule color at 30%');
  changeSetting('highlightRepliesToMe', false);
  expect(background(row) === ruleColor, 'Keep the rule color after disabling reply highlights');
  changeSetting('highlightRules', '');
  await waitFor(() => background(row) === plain, 'Clear the last highlight');
}

async function exercisePreviewFocus(root: HTMLElement): Promise<void> {
  const { row, body, text } = appendRow(root, 'https://example.com/picture.png');
  const image = body.appendChild(new Image(28, 28));
  image.className = 'chat-line__message--emote';
  image.alt = 'Kappa';
  image.src = regularEmote;

  await startChat();
  const previewButton = () => row.querySelector<HTMLButtonElement>('.tcl-preview button');
  const button = await waitFor(previewButton, 'The link should have an image preview button');
  button.focus();
  expect(document.activeElement === button, 'Focus the preview button before updating srcset');

  const fragment = text.parentElement;
  const link = row.querySelector('.tcl-chat-link');
  expect(fragment && link, 'Find both copies of the text link');
  fragment.className = 'text-fragment refreshed';
  await waitFor(() => !fragment.checkVisibility(), 'Keep the replaced source hidden');
  expect(fragment.classList.contains('refreshed'), 'Preserve the new Twitch classes');
  expect(link.isConnected && document.activeElement === button, 'Keep the link and preview focus');

  image.srcset = regularEmote + ' 1x';
  // Let both the chat MutationObserver and the row's scheduled render run.
  await nextFrame();
  await nextFrame();

  expect(
    previewButton() === button && document.activeElement === button,
    'Keep focus on the preview button after an ordinary emote updates its srcset',
  );

  image.src = gif;
  await nextFrame();
  await nextFrame();
  expect(
    previewButton() === button && document.activeElement === button,
    'Keep preview focus when Twitch updates the source of a nearby emote',
  );

  const replacement = new Text(text.data);
  text.replaceWith(replacement);
  await nextFrame();
  await nextFrame();
  expect(
    previewButton() === button && document.activeElement === button,
    'Keep preview focus when Twitch renders the same URL again',
  );

  replacement.data = 'https://example.com/other.png';
  const next = await waitFor(() => {
    const current = previewButton();
    if (current !== button) {
      return current;
    }
  }, 'Offer a new preview when a different message reuses the row');
  expect(document.activeElement !== next, 'Do not transfer focus to a different preview');

  row.dataset.aUser = 'another';
  await waitFor(() => {
    const current = previewButton();
    return current && current !== next;
  }, 'Reset the preview when a different author posts the same link');
}

async function exerciseRepeatedLinks(root: HTMLElement): Promise<void> {
  const url = 'https://example.test/x.png';
  const message = url + '\u034f. ' + url + '!\u034f';
  const { row, body, text } = appendRow(root, message);
  const native = body.appendChild(document.createElement('a'));
  native.className = 'link-fragment';
  native.href = 'https://example.test/native.png';
  native.textContent = url + '\u034f';
  root.prepend(row);
  row.scrollIntoView();
  await waitFor(
    () => row.querySelectorAll('.tcl-preview button[data-tcl-action="once"]').length === 3,
    'Offer both repeated links and the native image',
  );
  const links = Array.from(row.querySelectorAll<HTMLAnchorElement>('a.tcl-chat-link'));
  expect(
    links.length === 2 && links.every((link) => link.href === url),
    'Strip repeat markers and punctuation only from the address',
  );
  expect(native.href === 'https://example.test/native.png', 'Keep the original Twitch destination');

  const originalFetch = window.fetch;
  let downloads = 0;
  window.fetch = () => {
    downloads++;
    return originalFetch(gif);
  };
  try {
    changeSetting('previewSites', ['https://example.test']);
    const pictures = await waitFor(() => {
      const images = row.querySelectorAll<HTMLImageElement>('.tcl-preview-picture img');
      if (images.length === 3 && images.values().every((image) => image.naturalWidth)) {
        return images;
      }
    }, 'Load the repeated and native image previews');
    const before = downloads;
    const fragment = text.parentElement;
    expect(fragment, 'Find the source of the loaded previews');
    fragment.className = 'text-fragment updated';
    await waitFor(() => !fragment.checkVisibility(), 'Repair the source of the loaded previews');
    await nextFrame();
    expect(
      pictures.values().every((image) => image.isConnected) && downloads === before,
      'Preserve the loaded previews without new downloads',
    );
  } finally {
    window.fetch = originalFetch;
    changeSetting('previewSites', []);
  }
  changeSetting('mediaMode', 'hide');
  await waitFor(() => !native.checkVisibility(), 'Hide the native image link');
  const hidden = row.querySelectorAll<HTMLAnchorElement>('a.tcl-chat-link');
  expect(
    hidden.length === 2 && hidden.values().every((link) => !link.checkVisibility()),
    'Apply the media setting to repeated image links',
  );
  expect(hidden[0].parentElement?.textContent === message, 'Keep the original display text');
  native.className = 'link-fragment refreshed';
  await waitFor(
    () => !native.checkVisibility(),
    'Restore the hidden native link after a class rewrite',
  );
  expect(
    hidden[0].isConnected && native.classList.contains('refreshed'),
    'Repair only the missing class',
  );
}

async function exerciseControlFocus(root: HTMLElement): Promise<void> {
  const { row, body, text } = appendRow(root, 'https://example.com/first');
  const quote = document.createElement('p');
  quote.className = 'reply-line';
  quote.textContent = '@author: Previous message';
  quote.title = 'Previous message';
  body.before(quote);
  const readLink = () => row.querySelector<HTMLAnchorElement>('.tcl-chat-link');
  const link = await waitFor(readLink, 'Render a link in the reply');
  expect(quote.hasAttribute('data-tcl-reply-hint'), 'Attach the reply tooltip');
  link.focus();
  expect(document.activeElement === link, 'Focus the generated link');
  text.parentElement!.dataset.testSelector = 'other';
  await nextFrame();
  await nextFrame();
  expect(document.activeElement === link, 'Ignore control attributes inside a message');

  changeSetting('copyMessages', true);
  await waitFor(() => row.querySelector('.tcl-copy'), 'Enable copying the visible message');
  expect(document.activeElement === link, 'Keep link focus when enabling copying');
  changeSetting('showReplies', false);
  await waitFor(() => quote.title === 'Previous message', 'Restore the original reply title');
  expect(document.activeElement === link, 'Keep link focus when disabling replies');

  // A control update must not replace a content change queued by the mutation observer.
  text.data = 'https://example.com/second';
  await Promise.resolve();
  changeSetting('copyMessages', false);
  await waitFor(() => readLink()?.href === text.data, 'Render the edited link in the same frame');
  expect(!row.querySelector('.tcl-copy'), 'Remove the copy action from the edited message');

  changeSetting('hideRules', '!' + text.data);
  await waitFor(() => row.classList.contains('tcl-row-hidden'), 'Filter out the edited message');
  changeSetting('copyMessages', true);
  changeSetting('showReplies', true);
  await nextFrame();
  expect(!row.querySelector('.tcl-copy'), 'Keep copying unavailable on a hidden message');
  expect(!quote.hasAttribute('data-tcl-reply-hint'), 'Keep the hidden reply tooltip disabled');
  changeSetting('hideRules', '');
  changeSetting('copyMessages', false);
}

function bonusButton(onClaim: () => void): HTMLButtonElement {
  const button = document.createElement('button');
  button.setAttribute('aria-label', 'Claim Bonus');
  button.addEventListener('click', onClaim);
  return button;
}

async function exerciseBonusDiscovery(root: HTMLElement): Promise<void> {
  const { row, body } = appendRow(root, 'Message');
  const summary = document.createElement('div');
  summary.dataset.testSelector = 'community-points-summary';
  let claimed = false;
  const onClaim = () => {
    claimed = true;
  };
  const button = summary.appendChild(bonusButton(onClaim));
  body.append(summary);
  await nextFrame();
  expect(!claimed, 'Ignore a bonus button inside a chat message');

  const toolbar = document.createElement('div');
  toolbar.append(summary);
  changeSetting('autoClaimBonus', false);
  root.append(toolbar);
  await nextFrame();
  expect(!claimed, 'Respect disabled bonus collection when a toolbar is added');
  toolbar.remove();
  changeSetting('autoClaimBonus', true);
  const stale = summary.cloneNode(false);
  root.append(stale);
  root.replaceChild(toolbar, stale);
  await nextFrame();
  expect(claimed, 'Discover the replacement summary when both arrive in one batch');
  claimed = false;
  button.replaceWith(bonusButton(onClaim));
  await nextFrame();
  expect(claimed, 'Keep observing the replacement summary for later bonuses');
  const nextSummary = root.appendChild(summary.cloneNode(false));
  await nextFrame();
  toolbar.remove();
  await nextFrame();
  let claims = 0;
  const countClaim = () => {
    claims++;
  };
  nextSummary.appendChild(bonusButton(countClaim));
  await nextFrame();
  expect(claims === 1, 'Find a panel mounted one frame before the previous panel disappears');
  root.append(toolbar);
  await nextFrame();
  body.append(nextSummary);
  nextSummary.appendChild(bonusButton(countClaim));
  claimed = false;
  summary.append(bonusButton(onClaim));
  await nextFrame();
  expect(claims === 1, 'Stop claiming from a panel moved into a message');
  expect(claimed, 'Observe the replacement toolbar after a move');
  toolbar.remove();
  row.remove();
  await nextFrame();

  const panel = root.appendChild(document.createElement('div'));
  const claimCount = () => claims;
  panel.append(bonusButton(countClaim));
  await nextFrame();
  panel.dataset.testSelector = 'community-points-summary';
  await nextFrame();
  expect(claimCount() === 2, 'Discover an existing panel when it acquires its role');
  for (const attribute of ['class', 'data-test-selector']) {
    const control = panel.appendChild(document.createElement('button'));
    control.onclick = countClaim;
    const icon = control.appendChild(document.createElement('span'));
    await nextFrame();
    const previous = claimCount();
    icon.setAttribute(attribute, 'claimable-bonus__icon');
    await nextFrame();
    expect(claimCount() === previous + 1, 'Recognize a bonus icon by its new ' + attribute);
    control.className = 'processing';
    await nextFrame();
    expect(claimCount() === previous + 1, 'Do not claim a pending bonus twice');
  }
  panel.remove();
}

async function exerciseControlSearches(root: HTMLElement): Promise<void> {
  const input = root.appendChild(document.createElement('textarea'));
  input.dataset.aTarget = 'chat-input';
  await startChat();
  await nextFrame();
  const original = Element.prototype.querySelector;
  let searches = 0;
  Element.prototype.querySelector = new Proxy(original, {
    apply(target, element: Element, args: [string]) {
      const [selector] = args;
      if (selector.includes('community-points-summary') || selector.includes('chat-input')) {
        searches++;
      }
      return Reflect.apply(target, element, args);
    },
  });
  try {
    const { row, body } = appendRow(root, 'https://example.com/message');
    await waitFor(() => row.querySelector('.tcl-chat-link'), 'Render the incoming message');
    body.appendChild(document.createElement('span')).textContent = 'More text';
    root.appendChild(document.createElement('div')).className = 'tcl-owned';
    await nextFrame();
    expect(
      searches === 0,
      'Skip control searches in chat messages and extension UI, got ' + searches,
    );
  } finally {
    Element.prototype.querySelector = original;
  }
}

async function exerciseRemovedRows(root: HTMLElement): Promise<void> {
  const wrapper = root.appendChild(document.createElement('section'));
  const { row } = appendRow(wrapper, 'https://example.com/row');
  delete row.dataset.aTarget;
  row.className = 'vod-message';
  await startChat();
  const link = await waitFor(() => row.querySelector('.tcl-chat-link'), 'Render a VOD message');

  row.classList.remove('vod-message');
  wrapper.remove();
  await nextFrame();
  expect(!row.contains(link), 'Release a nested row even if it lost its Twitch class');

  changeSetting('copyMessages', true);
  const reused = appendRow(root, 'https://example.com/old');
  reused.row.className = 'chat-line__message';
  delete reused.row.dataset.aTarget;
  const copy = () => reused.row.querySelector('.tcl-copy');
  const rendered = () => reused.row.querySelector<HTMLAnchorElement>('.tcl-chat-link');
  await waitFor(copy, 'Attach controls to a class-only message');
  const oldLink = await waitFor(rendered, 'Render a class-only message');
  reused.row.classList.remove('chat-line__message');
  reused.text.data = 'https://example.com/new';
  await nextFrame();
  expect(!reused.row.contains(oldLink) && !copy(), 'Release a connected former chat row');
  expect(reused.row.innerText === reused.text.data, 'Reveal the new text after removing the role');

  reused.row.classList.add('vod-message');
  await waitFor(() => rendered()?.href === reused.text.data, 'Restore a newly classified row');
  const before = rendered();
  reused.row.dataset.aTarget = 'chat-line-message';
  const retained = await waitFor(() => {
    const current = rendered();
    return current !== before && current;
  }, 'Keep a message identified in two ways');
  reused.row.classList.remove('vod-message');
  reused.row.classList.add('unrelated');
  // Queue a separate message to witness a complete pass after the class changes.
  const witness = appendRow(root, 'https://example.com/witness');
  await waitFor(() => witness.row.querySelector('.tcl-chat-link'), 'Render the next message');
  expect(rendered() === retained && copy(), 'Skip unrelated class changes on a current row');

  const section = root.appendChild(document.createElement('section'));
  const other = appendRow(section, 'https://example.com/other');
  const otherLink = await waitFor(
    () => other.row.querySelector('.tcl-chat-link'),
    'Render the second message',
  );
  const request = window.requestAnimationFrame;
  let scheduled = false;
  try {
    // A hidden tab may not flush the queue until it becomes visible again.
    window.requestAnimationFrame = () => {
      scheduled = true;
      return 1;
    };
    section.remove();
    other.row.remove();
    other.text.data = 'Edited after removal';
    await Promise.resolve();
    expect(!other.row.contains(otherLink), 'Release a row removed from a detached section');
    expect(!scheduled, 'Do not queue a detached row for a late text mutation');
  } finally {
    window.requestAnimationFrame = request;
  }
}

async function exerciseBadgeChanges(root: HTMLElement): Promise<void> {
  const { row } = appendRow(root, 'https://example.com/row');
  const badge = new Image();
  badge.className = 'chat-badge';
  badge.alt = 'Member';
  row.prepend(badge);
  await startChat();
  changeSetting('hideRules', '#subscriber');
  const link = await waitFor(() => row.querySelector('.tcl-chat-link'), 'Render the badge row');

  badge.src = gif;
  badge.setAttribute('aria-label', 'Subscriber');
  await nextFrame();
  await nextFrame();
  expect(link.isConnected, 'Keep the rendered message when only badge presentation changes');
  badge.alt = 'Subscriber';
  await waitFor(
    () => row.classList.contains('tcl-row-hidden'),
    'Reapply filters on badge text changes',
  );
}

async function exercisePopoverCleanup(root: HTMLElement): Promise<void> {
  const opener = root.appendChild(document.createElement('button'));
  opener.dataset.aTarget = 'chat-settings';
  await startChat();
  Object.assign(window, { oldChat: new WeakRef(root) });
  opener.click();
  await nextFrame();
  // No balloon appeared. Keep the document alive beyond the popover timeout.
  await new Promise<void>((resolve) => window.setTimeout(resolve, 1600));
}

async function exerciseChatMount(root: HTMLElement): Promise<void> {
  const message = 'https://example.com/row';
  const { row } = appendRow(root, message);
  const replacement = document.createElement('main');
  replacement.className = root.className;
  const next = appendRow(replacement, message);

  let scans = 0;
  // Only count full row searches on the two fixture roots, not reads inside individual rows.
  root.querySelectorAll = new Proxy(root.querySelectorAll, {
    apply(target, element: Element, args: [string]) {
      if (args[0] === ROW) {
        scans++;
      }
      return Reflect.apply(target, element, args);
    },
  });
  replacement.querySelectorAll = root.querySelectorAll;

  function expectOneScan(step: string): void {
    expect(scans === 1, `Expected one chat scan on ${step}, got ${scans}`);
  }

  try {
    await startChat();
    await waitFor(() => row.querySelector('.tcl-chat-link'), 'Render the initial chat');
    expectOneScan('initial mount');

    changeSetting('hideRules', '[second] !' + message);
    await nextFrame();
    scans = 0;
    history.pushState(null, '', '/second');
    await waitFor(() => row.classList.contains('tcl-row-hidden'), 'Apply the new channel filter');
    expectOneScan('channel switch');

    scans = 0;
    root.replaceWith(replacement);
    await waitFor(
      () => next.row.classList.contains('tcl-row-hidden'),
      'Apply the same filter to the replacement chat',
    );
    expectOneScan('root replacement');
  } finally {
    replacement.remove();
  }
}

async function exerciseDeletedMessages(root: HTMLElement): Promise<void> {
  await import('@/app/entrypoints/twitch-channel');
  await startChat();
  changeSetting('deletedMode', 'show');
  changeSetting('copyMessages', true);
  const original = appendRow(root, 'First message');
  original.row.dataset.aUser = 'sam';
  const props = { message: { id: 'first' } };
  Object.assign(original.row, { __reactFiber$fixture: { memoizedProps: props } });
  const copy = () => original.row.querySelector('.tcl-copy');
  await waitFor(copy, 'Read the first message');

  history.pushState(null, '', '/second');
  expect(!copy(), 'Release the copy control on navigation');
  await waitFor(copy, 'Render the old line while the new channel is mounting');
  props.message = { id: 'second' };
  const notice = document.createElement('span');
  notice.dataset.aTarget = 'chat-message-deleted';
  original.body.replaceChildren(notice);
  const restored = () => original.row.querySelector('.tcl-deleted-copy');
  await waitFor(() => original.row.classList.contains('tcl-row-deleted'), 'Process deletion');
  expect(!restored() && !copy(), 'Never restore or copy another message by the same author');

  original.body.replaceChildren('Second message');
  await waitFor(copy, 'Read the new message before deletion');
  original.body.replaceChildren(notice);
  await waitFor(restored, 'Restore a known message');
  expect(restored()?.textContent === 'Second message', 'Restore the matching text');

  original.body.replaceChildren('Another message from Sam');
  await waitFor(
    () => !original.row.classList.contains('tcl-row-deleted'),
    'Display the next message',
  );
  props.message = { id: 'third' };
  original.body.replaceChildren(notice);
  await waitFor(() => original.row.classList.contains('tcl-row-deleted'), 'Process a reused row');
  expect(!restored(), 'Reject another message in the same channel');

  original.body.replaceChildren('Text before navigation');
  await waitFor(copy, 'Read the last message before changing channels');
  history.pushState(null, '', '/third');
  await waitFor(copy, 'Keep a line visible during navigation');
  original.body.replaceChildren(notice);
  await waitFor(() => original.row.classList.contains('tcl-row-deleted'), 'Process a retained row');
  expect(!restored(), 'The old channel still owns a retained message');

  original.body.replaceChildren('Text before navigation');
  await waitFor(copy, 'Render the retained line again');
  history.pushState(null, '', '/second');
  await waitFor(copy, 'Read the retained line on its original channel');
  original.body.replaceChildren(notice);
  await waitFor(() => original.row.classList.contains('tcl-row-deleted'), 'Delete after returning');
  expect(restored()?.textContent === 'Text before navigation', 'Restore on the original channel');

  props.message = { id: 'fourth' };
  delete original.row.dataset.aUser;
  original.body.replaceChildren('Unknown author');
  await waitFor(
    () => !original.row.classList.contains('tcl-row-deleted'),
    'Render an anonymous row',
  );
  original.body.replaceChildren(notice);
  await waitFor(
    () => original.row.classList.contains('tcl-row-deleted'),
    'Process anonymous deletion',
  );
  expect(!restored(), 'Empty author names cannot identify a deleted message');

  props.message = { id: '' };
  original.row.dataset.aUser = 'sam';
  original.body.replaceChildren('Missing message ID');
  await waitFor(copy, 'Render a row without an ID');
  original.body.replaceChildren(notice);
  await waitFor(() => original.row.classList.contains('tcl-row-deleted'), 'Process a missing ID');
  expect(!restored(), 'An author alone cannot identify a deleted message');
}

async function exerciseCombinedSettings(root: HTMLElement): Promise<void> {
  const input = root.appendChild(document.createElement('textarea'));
  input.dataset.aTarget = 'chat-input';
  // Keep the provider request pending so its reply cannot trigger another refresh.
  Object.assign(chrome.runtime, { sendMessage: () => new Promise(() => {}) });
  await startChat();
  await nextFrame();
  const updates: string[][] = [];
  input.addEventListener('twitch-7tv-lite:refresh-draft-emotes', (event) => {
    const { loadingProviders } = (event as CustomEvent<{ loadingProviders: string[] }>).detail;
    updates.push(loadingProviders);
  });
  for (const listener of storageListeners) {
    listener({ ffz: { newValue: true }, animatedEmotes: { newValue: false } });
  }
  await nextFrame();
  expect(
    updates.length === 1,
    'Refresh the draft once for one settings patch, got ' + updates.length,
  );
  expect(updates[0].includes('ffz'), 'Use the updated provider status in the draft');
  updates.length = 0;
  changeSetting('animatedEmotes', true);
  await nextFrame();
  expect(updates.length === 1, 'Refresh the draft for a standalone animation change');
}

async function exerciseEditorRole(root: HTMLElement): Promise<void> {
  const input = root.appendChild(document.createElement('textarea'));
  await nextFrame();
  input.dataset.aTarget = 'chat-input';
  const dock = await waitFor(
    () => root.querySelector('.tcl-composer'),
    'Connect to an existing element when it becomes the editor',
  );
  const { row } = appendRow(root, 'Temporary message');
  await nextFrame();
  row.remove();
  await nextFrame();
  expect(dock.isConnected, 'Keep the same editor when Twitch removes old messages');

  dock.remove();
  const replacement = await waitFor(
    () => root.querySelector('.tcl-composer'),
    'Reattach suggestions if Twitch replaces the controls around the editor',
  );
  delete input.dataset.aTarget;
  await nextFrame();
  expect(!replacement.isConnected, 'Disconnect when the element loses its editor role');
  input.remove();
}

async function exerciseEditorSwitch(root: HTMLElement): Promise<void> {
  changeSetting('insertOnRightClick', true);
  const { row, body } = appendRow(root, '');
  const emote = body.appendChild(new Image(28, 28));
  emote.className = 'chat-line__message--emote';
  emote.alt = 'Kappa';
  emote.src = regularEmote;
  const native = root.appendChild(document.createElement('div'));
  native.className = 'autocomplete-match-list';
  const option = native.appendChild(document.createElement('button'));
  const preview = option.appendChild(new Image());
  preview.alt = 'Kappa';
  preview.src = 'https://static-cdn.jtvnw.net/emoticons/v2/1/default/dark/1.0';

  function insertKappa(editor: HTMLTextAreaElement, expected: string): void {
    emote.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true }));
    expect(document.activeElement === editor, 'Keep focus on the active editor after insertion');
    expect(editor.value === expected, 'Insert the emote into the active draft');
  }

  const first = root.appendChild(document.createElement('textarea'));
  first.dataset.aTarget = 'chat-input';
  first.value = 'draft';
  await waitFor(
    () => first.previousElementSibling?.matches('.tcl-composer'),
    'Attach the first editor',
  );
  // A new container can include messages and extension UI alongside native controls.
  const container = document.createElement('div');
  const nested = appendRow(container, 'Message');
  const embedded = nested.body.appendChild(document.createElement('textarea'));
  embedded.dataset.aTarget = 'chat-input';
  const owned = container.appendChild(document.createElement('div'));
  owned.className = 'tcl-owned';
  const extensionInput = owned.appendChild(document.createElement('textarea'));
  extensionInput.dataset.aTarget = 'chat-input';
  root.prepend(container);
  await nextFrame();
  expect(
    !container.querySelector('.tcl-composer'),
    'Ignore editors nested inside messages and extension UI',
  );
  embedded.focus();
  extensionInput.focus();
  expect(
    first.previousElementSibling?.matches('.tcl-composer'),
    'Keep the chat editor when nested controls take focus',
  );
  first.hidden = true;
  const second = document.createElement('textarea');
  second.dataset.aTarget = 'chat-input';
  root.prepend(second);
  await waitFor(
    () => second.previousElementSibling?.matches('.tcl-composer'),
    'Attach the new first editor while the previous draft remains in the chat',
  );
  second.focus();
  second.value = ':Kap';
  second.dispatchEvent(new Event('input', { bubbles: true }));
  await waitFor(
    () => second.getAttribute('aria-controls') === 'tcl-emote-suggestions',
    'Offer emotes on the replacement editor',
  );
  second.value = '';
  insertKappa(second, 'Kappa ');
  expect(first.value === 'draft', 'Preserve the previous draft');

  first.hidden = false;
  first.focus();
  first.setSelectionRange(first.value.length, first.value.length);
  insertKappa(first, 'draft Kappa ');
  const previousDraft = first.value;
  expect(second.value === 'Kappa ', 'Leave the replacement draft intact when focus returns');

  // Twitch can mount a replacement before hiding the focused editor.
  second.hidden = true;
  first.select();
  const replacement = document.createElement('textarea');
  replacement.dataset.aTarget = 'chat-input';
  replacement.value = 'next';
  root.prepend(replacement);
  await nextFrame();
  expect(document.activeElement === first, 'Keep the focused editor while it is still visible');
  first.hidden = true;
  await waitFor(() => document.activeElement !== first, 'Release focus from the hidden editor');
  insertKappa(replacement, 'next Kappa ');
  expect(first.value === previousDraft, 'Leave the hidden selection and draft untouched');
  expect(root.querySelectorAll('.tcl-composer').length === 1, 'Keep only one suggestion list');

  replacement.hidden = true;
  await nextFrame();
  const click = new MouseEvent('contextmenu', { bubbles: true, cancelable: true });
  emote.dispatchEvent(click);
  expect(!click.defaultPrevented, 'Leave right click to Twitch when no editor is visible');
  expect(replacement.value === 'next Kappa ', 'Skip insertion when all editors are hidden');
  expect(!embedded.value && !extensionInput.value, 'Do not fall back to a nested input');
  container.remove();
  replacement.remove();
  first.remove();
  second.remove();
  native.remove();
  row.remove();
  changeSetting('insertOnRightClick', false);
}

async function exercisePinnedUpdates(root: HTMLElement): Promise<void> {
  const pin = document.createElement('div');
  pin.className = 'pinned-chat__message';
  const nested = appendRow(pin, 'https://example.com/first.png');
  root.append(pin);
  const pinnedLink = () => pin.querySelector<HTMLAnchorElement>('.tcl-chat-link');
  await waitFor(pinnedLink, 'Render a nested pin added after mounting the chat');
  nested.text.data = 'https://example.com/second.png';
  await waitFor(() => pinnedLink()?.href === nested.text.data, 'Refresh the link inside a pin');
  expect(pin.querySelectorAll('.tcl-chat-link').length === 1, 'Update the pinned link only once');

  delete nested.row.dataset.aTarget;
  nested.text.data = 'https://example.com/flat.png';
  await waitFor(() => pinnedLink()?.href === nested.text.data, 'Move the link to the flat pin');
  expect(pin.querySelectorAll('.tcl-chat-link').length === 1, 'Retire the previous nested owner');
  nested.row.dataset.aTarget = 'chat-line-message';
  nested.text.data = 'https://example.com/nested.png';
  await waitFor(() => pinnedLink()?.href === nested.text.data, 'Return the link to the inner row');
  expect(pin.querySelectorAll('.tcl-chat-link').length === 1, 'Retire the previous flat owner');
  expect(pin.innerText === nested.text.data, 'Show the nested link only once');

  delete nested.row.dataset.aTarget;
  nested.text.data = 'https://example.com/flat-again.png';
  await waitFor(() => pinnedLink()?.href === nested.text.data, 'Restore a flat pin');
  // Both mutation records see the final DOM, even when the text changed first.
  nested.text.data = 'https://example.com/text-first.png';
  nested.row.dataset.aTarget = 'chat-line-message';
  await waitFor(() => pinnedLink()?.href === nested.text.data, 'Update the text before the role');
  await nextFrame();
  expect(pin.innerText === nested.text.data, 'Do not reveal the original text below the link');

  delete nested.row.dataset.aTarget;
  nested.text.data = 'https://example.com/outer.png';
  await waitFor(() => pinnedLink()?.href === nested.text.data, 'Move the link back to its wrapper');
  nested.text.data = 'https://example.com/inner.png';
  nested.row.classList.add('vod-message');
  await waitFor(() => pinnedLink()?.href === nested.text.data, 'Claim a queued class-only row');
  expect(pin.querySelectorAll('.tcl-chat-link').length === 1, 'Release the wrapper on class gain');
  const innerLink = pinnedLink();
  nested.row.classList.remove('vod-message');
  await waitFor(
    () => pinnedLink() !== innerLink && pinnedLink()?.href === nested.text.data,
    'Return ownership on class loss',
  );
  expect(pin.innerText === nested.text.data, 'Display the restored wrapper text once');
}

async function exerciseGifDescription(root: HTMLElement): Promise<void> {
  await import('@/app/entrypoints/twitch-channel');
  const { row, body, text } = appendRow(root, 'Original message ');
  const props: { message?: { id: string } } = { message: { id: 'first' } };
  Object.assign(row, { __reactFiber$fixture: { memoizedProps: props } });
  let image = body.appendChild(new Image(28, 28));
  image.className = 'gifImage';
  image.alt = 'Original description';
  image.src = gif;

  await startChat();
  function gifToggle(expanded: boolean, label: string) {
    return waitFor(() => {
      const button = row.querySelector<HTMLButtonElement>('.tcl-native-gif-toggle');
      if (
        button?.textContent === label &&
        button.getAttribute('aria-expanded') === String(expanded)
      ) {
        return button;
      }
    }, `The GIF should show "${label}" with aria-expanded=${expanded}`);
  }

  const button = await gifToggle(false, image.alt);
  button.focus();
  button.click();
  await gifToggle(true, image.alt);
  expect(!image.classList.contains('tcl-source-hidden'), 'Show the expanded GIF');

  image.alt = 'Updated description';
  const updated = await waitFor(() => {
    const current = row.querySelector<HTMLButtonElement>('.tcl-native-gif-toggle');
    if (current?.textContent === image.alt) {
      return current;
    }
  }, 'Update the GIF button label after alt changes');
  expect(updated === button, 'Keep the same button when the GIF description changes');
  expect(document.activeElement === button, 'Keep focus when the GIF description changes');
  expect(
    updated.getAttribute('aria-expanded') === 'true',
    'Keep the GIF expanded after relabelling',
  );
  expect(!image.classList.contains('tcl-source-hidden'), 'Keep the GIF visible after relabelling');

  props.message = { id: 'second' };
  image.alt = 'Second message';
  const second = await gifToggle(false, image.alt);
  expect(image.classList.contains('tcl-source-hidden'), 'A new ID must collapse the same image');
  second.click();
  await gifToggle(true, image.alt);

  delete props.message;
  image.alt = 'Temporary description';
  await gifToggle(true, image.alt);
  props.message = { id: 'third' };
  image.alt = 'Third message';
  const third = await gifToggle(false, image.alt);
  expect(image.classList.contains('tcl-source-hidden'), 'Remember the last known ID across a gap');
  third.click();
  await gifToggle(true, image.alt);

  text.data = 'Recycled message ';
  const recycled = await gifToggle(false, image.alt);
  expect(image.classList.contains('tcl-source-hidden'), 'Collapse the same GIF in a recycled row');
  recycled.click();
  await gifToggle(true, image.alt);

  image.srcset = gif + ' 1x';
  const changedSource = await gifToggle(false, image.alt);
  expect(
    image.classList.contains('tcl-source-hidden'),
    'Collapse the GIF after its srcset changes',
  );
  changedSource.click();
  await gifToggle(true, image.alt);

  const replacement = new Image(28, 28);
  text.data = 'https://example.com/neighbor';
  replacement.className = image.className;
  replacement.alt = image.alt;
  replacement.src = image.src;
  replacement.srcset = image.srcset;
  image.replaceWith(replacement);
  image = replacement;
  const replaced = await gifToggle(false, image.alt);
  expect(replaced !== changedSource, 'Create a GIF control for the replacement image');
  expect(image.classList.contains('tcl-source-hidden'), 'Collapse a replacement GIF node');

  const neighbor = row.querySelector<HTMLAnchorElement>('.tcl-chat-link');
  expect(neighbor, 'Render a link next to the GIF');
  neighbor.focus();
  image.classList.remove('gifImage');
  await waitFor(() => !replaced.isConnected, 'Remove the button when the GIF loses its class');
  expect(!image.classList.contains('tcl-source-hidden'), 'Reveal the ordinary image');
  expect(
    document.activeElement === neighbor,
    'Keep focus on the neighboring link after class loss',
  );
  image.classList.add('gifImage');
  const restored = await gifToggle(false, image.alt);
  expect(image.classList.contains('tcl-source-hidden'), 'Collapse the newly classified GIF');
  expect(
    document.activeElement === neighbor,
    'Keep focus on the neighboring link after class gain',
  );
  image.className = 'gifImage resized';
  await waitFor(
    () => image.classList.contains('tcl-source-hidden'),
    'Keep the collapsed GIF hidden after Twitch replaces its classes',
  );
  expect(
    restored.isConnected && neighbor.isConnected,
    'Preserve the controls after a class rewrite',
  );

  // The local srcset supplies the pixels. The src alone also identifies a Twitch GIF.
  image.src = 'https://media.giphy.com/fixture.gif';
  text.data = 'https://example.com/message';
  const link = await waitFor(() => {
    const current = row.querySelector<HTMLAnchorElement>('.tcl-chat-link');
    return current?.href === text.data ? current : undefined;
  }, 'Render the new message link');
  const giphy = await gifToggle(false, image.alt);
  expect(!restored.isConnected, 'Reset the GIF control on a new message');
  image.classList.remove('gifImage');
  image.classList.add('unrelated');
  giphy.click();
  await gifToggle(true, image.alt);
  const witness = appendRow(root, 'https://example.com/witness');
  await waitFor(() => witness.row.querySelector('.tcl-chat-link'), 'Process the next message');
  expect(
    giphy.isConnected && !image.classList.contains('tcl-source-hidden'),
    'Keep the Giphy toggle',
  );
  expect(link.isConnected, 'Skip class changes that leave GIF membership intact');

  row.dataset.aUser = 'another';
  const authorToggle = await gifToggle(false, image.alt);
  expect(image.classList.contains('tcl-source-hidden'), 'Collapse the same GIF for a new author');

  const extra = body.appendChild(new Image(28, 28));
  extra.src = gif;
  extra.alt = 'Another image';
  await waitFor(() => !authorToggle.isConnected, 'Render the changed row');
  const first = await gifToggle(false, image.alt);
  first.focus();
  first.click();
  await gifToggle(true, image.alt);
  delete props.message;
  image.alt = 'Temporary label with another image';
  await gifToggle(true, image.alt);
  extra.classList.add('gifImage');
  await waitFor(
    () => row.querySelectorAll('.tcl-native-gif-toggle').length === 2,
    'Attach a second GIF control',
  );
  expect(
    document.activeElement === first && first.getAttribute('aria-expanded') === 'true',
    'Keep the focused GIF expanded when another image becomes a GIF',
  );
  props.message = { id: 'fourth' };
  image.alt = 'Another message with two GIFs';
  await gifToggle(false, image.alt);
  expect(!first.isConnected, 'Keep the last known ID across GIF class changes');
}

async function exerciseMovedEditor(root: HTMLElement): Promise<void> {
  const first = root.appendChild(document.createElement('div'));
  const second = root.appendChild(document.createElement('div'));
  first.className = 'chat-input';
  second.className = 'chat-input';
  const editor = first.appendChild(document.createElement('textarea'));
  editor.dataset.aTarget = 'chat-input';
  const id = '100000000000000000000001';
  const emote = {
    provider: 'sevenTV',
    id,
    code: 'KappaSmile',
    page: 'https://7tv.app/emotes/' + id,
    image: 'https://cdn.7tv.app/emote/' + id + '/2x.webp',
    width: 28,
    height: 28,
    listed: true,
    overlay: false,
  };
  Object.assign(chrome.runtime, {
    sendMessage: async () => ({
      ok: true,
      value: { emotes: [emote], expiresAt: Date.now() + 60_000 },
    }),
  });
  changeSetting('sevenTV', true);
  editor.focus();
  editor.value = ':Kap';
  editor.dispatchEvent(new Event('input', { bubbles: true }));
  const selected = '.tcl-composer [aria-selected="true"]';
  await waitFor(() => first.querySelector(selected), 'Offer the external emote before moving');

  const box = second.appendChild(document.createElement('div'));
  box.className = 'chat-wysiwyg-input-box';
  box.append(editor);
  first.hidden = true;
  editor.focus();
  editor.dispatchEvent(new Event('input', { bubbles: true }));
  await nextFrame();
  const suggestion = root.querySelector(selected);
  expect(suggestion?.checkVisibility(), 'Show the suggestion beside the moved editor');
  expect(box.previousElementSibling?.contains(suggestion), 'Anchor suggestions to the new box');
  expect(!first.querySelector('.tcl-composer'), 'Remove the old suggestion list');
  const enter = new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true });
  editor.dispatchEvent(enter);
  expect(enter.defaultPrevented && editor.value === 'KappaSmile ', 'Accept the visible emote');

  editor.value = ':Kap';
  editor.dispatchEvent(new Event('input', { bubbles: true }));
  const native = second.appendChild(document.createElement('div'));
  native.className = 'autocomplete-match-list';
  const preview = native.appendChild(document.createElement('button')).appendChild(new Image());
  preview.alt = 'Kappa';
  preview.src = 'https://static-cdn.jtvnw.net/emoticons/v2/1/default/dark/1.0';
  await waitFor(
    () => second.querySelector(selected)?.getAttribute('aria-label') === 'Kappa',
    'Observe Twitch suggestions in the new panel',
  );
  expect(getComputedStyle(native).visibility === 'hidden', 'Suppress the new native list');
}

async function exerciseEditorChanges(root: HTMLElement): Promise<void> {
  await waitFor(() => document.hasFocus(), 'Focus the chat before switching inputs');
  await startChat();
  await exerciseEditorRole(root);
  await exerciseEditorSwitch(root);
  await exerciseMovedEditor(root);
}

async function exerciseChatUpdates(root: HTMLElement): Promise<void> {
  await exercisePreviewFocus(root);
  await exerciseControlFocus(root);
  await exerciseBonusDiscovery(root);
  await exercisePinnedUpdates(root);
  await exerciseRepeatedLinks(root);
}

function runScenario(root: HTMLElement): Promise<void> {
  switch (location.pathname) {
    case '/failed-start':
      return exerciseFailedStart();
    case '/reply-highlights':
      return exerciseReplyHighlights(root);
    case '/editor-switch':
      return exerciseEditorChanges(root);
    case '/removed-rows':
      return exerciseRemovedRows(root);
    case '/badge-changes':
      return exerciseBadgeChanges(root);
    case '/popover-cleanup':
      return exercisePopoverCleanup(root);
    case '/control-search':
      return exerciseControlSearches(root);
    case '/first':
      return exerciseChatMount(root);
    case '/original':
      return exerciseDeletedMessages(root);
    case '/combined-settings':
      return exerciseCombinedSettings(root);
    case '/emote-srcset-focus':
      return exerciseChatUpdates(root);
    case '/gif-description':
      return exerciseGifDescription(root);
    default:
      throw new Error('Unknown chat mutation scenario: ' + location.pathname);
  }
}

async function exercise(): Promise<void> {
  const settings = {
    language: 'en',
    sevenTV: false,
    betterTTV: false,
    ffz: false,
    hideNativeGifs: true,
  };
  Object.assign(globalThis, {
    chrome: {
      i18n: { getMessage: () => 'en' },
      runtime: { getManifest: () => ({ name: 'Boo Chat Extension' }) },
      storage: {
        local: {
          get: async (keys: unknown) => {
            if (Array.isArray(keys)) {
              return settings;
            }
            return {};
          },
          onChanged: {
            addListener(listener: StorageListener) {
              storageListeners.add(listener);
            },
            removeListener(listener: StorageListener) {
              storageListeners.delete(listener);
            },
          },
        },
      },
    },
  });

  document.head.appendChild(document.createElement('style')).textContent = chatStyles;
  const root = document.body.appendChild(document.createElement('main'));
  root.className = 'chat-room';
  try {
    await runScenario(root);
  } finally {
    root.remove();
  }
}

const result = document.querySelector<HTMLOutputElement>('#result')!;
void runFixture(result, exercise);
