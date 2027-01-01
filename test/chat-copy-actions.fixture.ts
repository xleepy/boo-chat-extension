import { defaults } from '@/entities/settings';
import { createLocaleStore } from '@/shared/i18n';
import english from '@/shared/i18n/locales/en.json';
import ukrainian from '@/shared/i18n/locales/uk.json';
import { ChatRows } from '@/widgets/chat-messages';
import { expect, runFixture } from './browser-fixture';

function chatRow(message: string) {
  const row = document.createElement('div');
  row.className = 'chat-line__message';
  const wrapper = document.createElement('div');
  const body = document.createElement('span');
  body.className = 'chat-line__message-container';
  body.dataset.aTarget = 'chat-line-message-body';
  const text = document.createTextNode(message);
  body.append(text);
  const icons = document.createElement('span');
  icons.className = 'chat-line__icons';
  wrapper.append(body, icons);
  row.append(wrapper);
  return { row, wrapper, text, icons };
}

async function nextFrame(): Promise<void> {
  await new Promise<void>((resolve) =>
    requestAnimationFrame(() => requestAnimationFrame(() => resolve())),
  );
}

async function exerciseCopyActions(): Promise<void> {
  await import('@/app/entrypoints/twitch-channel');
  // Headless Chrome's virtual time advances timers without scheduling display frames.
  window.requestAnimationFrame = (callback) =>
    window.setTimeout(() => callback(performance.now()), 16);
  window.cancelAnimationFrame = (id) => window.clearTimeout(id);
  const writes: { text: string; resolve: () => void; reject: (error: Error) => void }[] = [];
  Object.defineProperty(navigator, 'clipboard', {
    value: {
      writeText: (text: string) =>
        new Promise<void>((resolve, reject) => {
          writes.push({ text, resolve, reject });
        }),
    },
  });
  const root = document.createElement('main');
  root.className = 'chat-room';
  const first = chatRow('First message');
  const props: { message?: { id: string } } = { message: { id: 'first' } };
  Object.assign(first.row, { __reactFiber$fixture: { memoizedProps: props } });
  const second = chatRow('Second message');
  second.icons.remove();
  const nested = chatRow('Nested message');
  nested.row.className = 'pinned-chat__message';
  nested.wrapper.className = 'chat-line__message';
  root.append(first.row, second.row, nested.row);
  document.body.append(root);
  const locale = createLocaleStore('en');
  let settings = defaults;
  const rows = new ChatRows(locale, () => ({ settings, emotes: new Map() }));
  rows.mount(root);

  try {
    rows.invalidate();
    await nextFrame();
    expect(!root.querySelector('.tcl-copy'), 'The default chat should have no copy buttons');
    settings = { ...settings, copyMessages: true };
    rows.updateSettings({ copyMessages: true });
    await nextFrame();
    const button = first.icons.querySelector<HTMLButtonElement>('.tcl-copy');
    const fallback = second.row.querySelector<HTMLButtonElement>(
      ':scope > .tcl-copy-action button',
    );
    const status = first.icons.querySelector('.tcl-copy-status');
    const icon = button?.querySelector('.tcl-copy-icon');
    expect(button && fallback && status && icon, 'Render both native-slot and fallback buttons');
    expect(status.getAttribute('role') === 'status', 'Announce clipboard feedback');
    expect(button.getAttribute('aria-label') === english.chatCopy.message, 'Label the copy button');

    let rowClicks = 0;
    first.row.addEventListener('click', () => rowClicks++);
    button.focus();
    icon.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    expect(rowClicks === 0, 'Copying must leave Twitch row actions alone');
    expect(writes[0]?.text === 'First message', 'Copy only the selected message');
    writes[0].resolve();
    await Promise.resolve();
    expect(status.textContent === english.chatCopied.message, 'Announce a successful copy');

    locale.getState().setLanguage('uk');
    expect(button.getAttribute('aria-label') === ukrainian.chatCopy.message, 'Translate the label');
    expect(
      fallback.closest('.tcl-copy-action')?.getAttribute('lang') === 'uk',
      'Update fallback language',
    );
    expect(
      String(status.textContent) === ukrainian.chatCopied.message,
      'Translate current feedback',
    );

    button.click();
    first.text.data = 'Edited message';
    rows.enqueue(first.row);
    await nextFrame();
    expect(first.row.querySelector('.tcl-copy') === button, 'Reuse the button after a text edit');
    expect(document.activeElement === button, 'Keep keyboard focus on the reused button');
    writes[1].resolve();
    await Promise.resolve();
    expect(!status.textContent, 'Clear stale feedback after an edit');

    const newIcons = first.icons.cloneNode(false);
    first.icons.replaceWith(newIcons);
    rows.enqueue(first.row);
    await nextFrame();
    expect(
      first.row.querySelector('.tcl-copy') === button,
      'Reuse the button when Twitch replaces the toolbar',
    );
    button.click();
    expect(writes[2]?.text === 'Edited message', 'Copy the current text after an edit');
    writes[2].reject(new Error('Clipboard unavailable'));
    await Promise.resolve();
    expect(status.textContent === ukrainian.chatCopyFailed.message, 'Report clipboard errors');
    button.dispatchEvent(new PointerEvent('pointerover', { bubbles: true }));
    expect(!status.textContent, 'Clear feedback when the pointer returns to the button');

    button.focus();
    button.click();
    first.row.dataset.aUser = 'another';
    rows.enqueue(first.row);
    await nextFrame();
    writes[3].resolve();
    await Promise.resolve();
    expect(!status.textContent, 'Discard a late success for another author with the same text');
    button.click();
    delete props.message;
    rows.enqueue(first.row);
    await nextFrame();
    writes[4].resolve();
    await Promise.resolve();
    expect(
      String(status.textContent) === ukrainian.chatCopied.message,
      'Keep feedback through a missing ID',
    );
    button.click();
    props.message = { id: 'second' };
    rows.enqueue(first.row);
    await nextFrame();
    expect(!status.textContent, 'Clear earlier feedback for a new ID');
    writes[5].reject(new Error('Clipboard unavailable'));
    await Promise.resolve();
    expect(!status.textContent, 'Discard a late failure for the previous ID');
    expect(document.activeElement === button, 'Retain the focused copy button across messages');

    rows.updateSettings({ hideRules: '!edited message' });
    await nextFrame();
    expect(!first.row.querySelector('.tcl-copy'), 'Hide the copy action for a filtered message');
    first.text.data = 'Learn C++ today';
    second.text.data = 'C++17 www.example.test https://user@example.test https://bad.test:bad';
    rows.updateSettings({ hideRules: 'C++' });
    await nextFrame();
    expect(!first.row.querySelector('.tcl-copy'), 'Match punctuation in literal text filters');
    expect(fallback.isConnected, 'Keep a longer word containing the filtered pattern');
    const links = second.row.querySelectorAll<HTMLAnchorElement>('.tcl-chat-link');
    expect(
      links.length === 1 && links[0].href === 'https://www.example.test/',
      'Link bare www addresses while keeping malformed and credentialed URLs as text',
    );
    second.text.data = 'https://example.test/x.png\u034f';
    rows.enqueue(second.row);
    await nextFrame();
    fallback.click();
    const repeated = writes.at(-1);
    expect(
      repeated?.text === 'https://example.test/x.png',
      'Copy the address without the repeat marker',
    );
    expect(
      second.row.querySelector<HTMLAnchorElement>('.tcl-chat-link')?.href === repeated.text,
      'Open the same address that was copied',
    );
    repeated.resolve();

    second.row.remove();
    rows.releaseRemoved(second.row);
    expect(
      !fallback.isConnected && !second.row.querySelector('.tcl-copy'),
      'Release actions with removed rows',
    );
    rows.updateSettings({ hideRules: '' });
    await nextFrame();
    expect(first.row.querySelector('.tcl-copy'), 'Restore the action when a row becomes visible');

    const nestedButton = nested.icons.querySelector<HTMLButtonElement>('.tcl-copy');
    expect(nestedButton, 'Render a copy button in the nested toolbar');
    expect(nested.row.querySelectorAll('.tcl-copy').length === 1, 'One copy button per pin');
    let nestedRowClicks = 0;
    nested.wrapper.addEventListener('click', () => nestedRowClicks++);
    nestedButton.click();
    const nestedWrite = writes.at(-1);
    expect(nestedWrite?.text === 'Nested message', 'Copy from a toolbar inside a nested row');
    expect(nestedRowClicks === 0, 'Keep nested copy clicks out of the row handlers');
    nestedWrite.resolve();

    nested.text.data = 'https://example.test/first.png';
    rows.enqueue(nested.wrapper);
    await nextFrame();
    expect(nested.icons.contains(nestedButton), 'Keep the copy button in the pinned toolbar');
    nestedButton.click();
    const updatedWrite = writes.at(-1);
    expect(updatedWrite?.text === nested.text.data, 'Copy the edited pin from its native toolbar');
    updatedWrite.resolve();

    rows.invalidate();
    await nextFrame();
    expect(
      nested.row.querySelectorAll('.tcl-chat-link').length === 1,
      'Render the pinned link once',
    );
    expect(
      nested.row.querySelectorAll('.tcl-copy').length === 1,
      'Keep a single button on refresh',
    );
    expect(!nested.row.querySelector('.tcl-preview'), 'Keep previews out of a nested pin');

    nested.wrapper.replaceWith(...nested.wrapper.childNodes);
    rows.releaseRemoved(nested.wrapper);
    rows.enqueue(nested.row);
    await nextFrame();
    expect(!nestedButton.isConnected, 'Release the old owner when Twitch unwraps the pin');
    expect(nested.icons.querySelector('.tcl-copy'), 'Reuse the native toolbar in a flat pin');
    expect(
      nested.row.querySelectorAll('.tcl-chat-link').length === 1,
      'Keep one link in a flat pin',
    );

    settings = { ...settings, copyMessages: false };
    rows.updateSettings({ copyMessages: false });
    await nextFrame();
    expect(!root.querySelector('.tcl-copy'), 'Remove the actions when copying is disabled');
  } finally {
    rows.mount(undefined);
    root.remove();
  }
}

async function exerciseNativeGifs(): Promise<void> {
  const root = document.createElement('main');
  const { row, text } = chatRow('GIF');
  const image = new Image();
  image.className = 'gifImage';
  image.src = 'data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7';
  text.after(image);
  root.append(row);
  document.body.append(root);
  let settings = { ...defaults, hideNativeGifs: true };
  const rows = new ChatRows(createLocaleStore('en'), () => ({ settings, emotes: new Map() }));
  rows.mount(root);
  try {
    rows.invalidate();
    await nextFrame();
    const button = row.querySelector<HTMLButtonElement>('.tcl-native-gif-toggle');
    expect(button && image.classList.contains('tcl-source-hidden'), 'Collapse a new GIF');
    button.focus();
    button.click();
    rows.invalidate();
    await nextFrame();
    expect(!image.classList.contains('tcl-source-hidden'), 'Keep an expanded GIF visible');
    expect(button.getAttribute('aria-expanded') === 'true', 'Keep the expanded button state');
    expect(document.activeElement === button, 'Retain focus when refreshing the same GIF');

    image.src += '#other';
    rows.enqueue(row);
    await nextFrame();
    expect(image.classList.contains('tcl-source-hidden'), 'Collapse a new GIF in the same node');
    const replacement = row.querySelector<HTMLButtonElement>('.tcl-native-gif-toggle');
    expect(replacement?.getAttribute('aria-expanded') === 'false', 'Reset the replacement button');

    replacement.click();
    expect(!image.classList.contains('tcl-source-hidden'), 'Allow expanding the replacement GIF');
    image.srcset = image.src + ' 1x';
    rows.enqueue(row);
    await nextFrame();
    expect(image.classList.contains('tcl-source-hidden'), 'Collapse a replacement GIF source set');

    settings = { ...settings, hideNativeGifs: false };
    rows.updateSettings({ hideNativeGifs: false });
    await nextFrame();
    expect(!image.classList.contains('tcl-source-hidden'), 'Restore native GIF visibility');
    expect(!row.querySelector('.tcl-native-gif-toggle'), 'Remove disabled GIF controls');
  } finally {
    rows.mount(undefined);
    root.remove();
  }
}

const result = document.querySelector<HTMLOutputElement>('#result')!;
void runFixture(result, async () => {
  await exerciseCopyActions();
  await exerciseNativeGifs();
});
