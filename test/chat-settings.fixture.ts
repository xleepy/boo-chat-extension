import chatStyles from '../extension/chat.css';
import { normalizeSettings } from '@/entities/settings';
import { createLocaleStore } from '@/shared/i18n';
import { installTwitchChatPause } from '@/shared/lib/twitch';
import { chatPauseControl } from '../src/widgets/settings-panel/model/chat-pause';
import { createWaitFor, expect, runFixture } from './browser-fixture';

const waitFor = createWaitFor(600);
type StorageListener = (changes: Record<string, chrome.storage.StorageChange>) => void;
const listeners = new Set<StorageListener>();

function checkFieldLimits(panel: HTMLElement): void {
  for (const name of ['language', 'mediaMode', 'chatSide', 'deletedMode'] as const) {
    const select = panel.querySelector<HTMLSelectElement>(`select[name="${name}"]`);
    expect(select && select.options.length, 'Show the choices for ' + name);
    for (const { value } of select.options) {
      const settings = normalizeSettings({ [name]: value });
      expect(settings[name] === value, `Accept ${name} option ${value}`);
    }
    const invalid = normalizeSettings({ [name]: 'unknown' });
    expect(!Object.hasOwn(invalid, name), 'Reject an unknown option for ' + name);
  }
  for (const name of ['fontFamily', 'hideRules', 'highlightRules'] as const) {
    const field = panel.querySelector<HTMLInputElement | HTMLTextAreaElement>(`[name="${name}"]`);
    const limit = name === 'fontFamily' ? 80 : 12000;
    expect(field?.maxLength === limit, 'Expose the supported length for ' + name);
    const text = 'a'.repeat(limit);
    expect(normalizeSettings({ [name]: text })[name] === text, 'Accept the limit for ' + name);
    const invalid = normalizeSettings({ [name]: text + 'a' });
    expect(!Object.hasOwn(invalid, name), 'Reject a longer value for ' + name);
  }
}

async function checkSiteFocus(panel: HTMLElement): Promise<void> {
  const tree = panel.getRootNode();
  const root = tree instanceof ShadowRoot ? tree : document;
  const sites = ['https://a.example', 'https://b.example', 'https://c.example'];
  function publish() {
    for (const listener of listeners) {
      listener({ previewSites: { newValue: [...sites] } });
    }
  }
  panel.querySelector<HTMLButtonElement>('#tab-media')?.click();
  publish();
  const buttons = () => panel.querySelectorAll<HTMLButtonElement>('.tcl-forget-site');
  await waitFor(() => buttons().length === 3, 'Show all sites before removing a focused row');
  const middle = panel.querySelectorAll('.tcl-site-toggle')[1];
  const add = panel.querySelector('.tcl-add-preview-site summary');
  expect(middle && add, 'Offer both destinations for keyboard focus');
  for (const index of [0, 1, 0]) {
    const button = buttons()[index];
    button.focus();
    expect(root.activeElement === button, 'Focus the site before removal');
    sites.splice(index, 1);
    publish();
    const expected = sites.length ? middle : add;
    expect(root.activeElement === expected, 'Move focus to the adjacent site or add action');
  }
}

async function checkOptionsPanel(): Promise<void> {
  const { mountSettingsPanel } = await import('@/widgets/settings-panel');
  const panel = document.body.appendChild(document.createElement('div'));
  const lifetime = new AbortController();
  try {
    mountSettingsPanel(panel, { signal: lifetime.signal, locale: createLocaleStore('en') });
    await checkSiteFocus(panel);
    await waitFor(() => panel.querySelector('[name="fontFamily"]'), 'Load the settings form');
    checkFieldLimits(panel);
  } finally {
    lifetime.abort();
    panel.remove();
  }
}

async function openDialogAndGetShadow(openDialog: () => void | Promise<void>): Promise<ShadowRoot> {
  const attachShadow = Element.prototype.attachShadow;
  let shadow: ShadowRoot | undefined;
  Element.prototype.attachShadow = function (options) {
    shadow = attachShadow.call(this, options);
    return shadow;
  };
  try {
    await openDialog();
  } finally {
    Element.prototype.attachShadow = attachShadow;
  }
  if (shadow?.mode !== 'closed') {
    throw new Error('Expected the settings dialog to use a closed shadow root');
  }
  expect(
    shadow.activeElement?.matches('button.settings-close'),
    'Open the settings dialog with its close button focused',
  );
  return shadow;
}

async function exerciseDialogRemoval(openDialog: () => void): Promise<void> {
  const shadow = await openDialogAndGetShadow(openDialog);
  const dialog = shadow.querySelector('dialog');
  expect(dialog && listeners.size === 2, 'Subscribe to settings and preview sites');
  dialog.querySelector<HTMLButtonElement>('#tab-chat')?.click();
  await waitFor(() => dialog.querySelector('[name="chatPauseSetting"]'), 'Start polling Twitch');
  shadow.host.remove();
  await waitFor(
    () => !listeners.size && !dialog.childElementCount,
    'Unmount the settings panel when Twitch removes the host without closing the dialog',
  );
}

async function exerciseChatPause(
  openDialog: () => void,
  changes: readonly string[],
  props: { chatPauseSetting: string },
): Promise<void> {
  const shadow = await openDialogAndGetShadow(openDialog);
  const dialog = shadow.querySelector('dialog');
  if (!dialog?.open) {
    throw new Error('Expected the settings dialog to open');
  }
  try {
    expect(listeners.size === 2, 'Reopen with just one pair of storage subscriptions');
    await checkSiteFocus(dialog);
    dialog.querySelector<HTMLButtonElement>('#tab-chat')?.click();
    const pauseField = () =>
      dialog.querySelector<HTMLSelectElement>('#chat select[name="chatPauseSetting"]');
    await waitFor(() => pauseField()?.disabled === false, 'Expected the chat pause selector');
    const field = pauseField()!;
    const modes = Array.from(field.options, (option) => option.value);
    if (modes.join(' ') !== 'SCROLL_ONLY MOUSEOVER ALTKEY MOUSEOVER_ALTKEY') {
      throw new Error('Expected all four Twitch pause modes');
    }
    if (field.value !== 'MOUSEOVER') {
      throw new Error('Expected the current Twitch mode on open');
    }
    field.value = 'SCROLL_ONLY';
    field.dispatchEvent(new Event('change', { bubbles: true }));
    field.value = 'MOUSEOVER';
    if (changes.length) {
      throw new Error('Opening settings or dispatching a synthetic change wrote to Twitch');
    }

    field.focus();
    result.dataset.pause = 'ready';
    await waitFor(() => changes.length > 0, 'Expected ArrowDown to update Twitch');
    if (changes.join(' ') !== 'ALTKEY') {
      throw new Error('Expected a single change to Hold Alt Key');
    }
    props.chatPauseSetting = 'MOUSEOVER';
    await waitFor(() => field.value === 'MOUSEOVER', 'Follow a rollback by Twitch', 1800);
    props.chatPauseSetting = 'UNKNOWN';
    dialog.querySelector<HTMLButtonElement>('#tab-filters')?.click();
    dialog.querySelector<HTMLButtonElement>('#tab-chat')?.click();
    if (pauseField() || changes.join(' ') !== 'ALTKEY') {
      throw new Error('An unknown Twitch mode should leave the choice to the native menu');
    }
  } finally {
    dialog.close();
    await waitFor(() => !dialog.isConnected, 'Expected the pause dialog to unmount');
  }
}

async function exerciseDialogDismissal(
  opener: HTMLButtonElement,
  openDialog: () => void,
  dismiss: 'escape' | 'backdrop' | 'right-click-then-escape' | 'touch',
): Promise<void> {
  const keyEvents = ['keydown', 'keypress', 'keyup'];
  const keyEvent = (type: string, key: string) =>
    new KeyboardEvent(type, { key, bubbles: true, composed: true, cancelable: true });
  const shadow = await openDialogAndGetShadow(openDialog);
  const dialog = shadow.querySelector('dialog');
  const lifetime = new AbortController();
  try {
    for (const type of keyEvents) {
      document.addEventListener(type, (event) => event.preventDefault(), {
        signal: lifetime.signal,
      });
    }
    const chat = dialog?.querySelector<HTMLButtonElement>('#tab-chat');
    if (!dialog?.open || !chat) {
      throw new Error('Expected the settings dialog to open');
    }
    chat.click();
    chat.focus();
    chat.dispatchEvent(keyEvent('keydown', 'ArrowRight'));
    if (shadow.activeElement?.id !== 'tab-filters') {
      throw new Error('Expected ArrowRight to move focus to Filters');
    }
    const highlightRules = () =>
      dialog.querySelector<HTMLTextAreaElement>('textarea[name="highlightRules"]');
    await waitFor(() => highlightRules()?.disabled === false, 'Expected the highlight rules field');
    const field = highlightRules()!;
    field.focus();
    field.select();
    if (shadow.activeElement !== field) {
      throw new Error('Expected the highlight rules field to receive focus');
    }
    for (const type of keyEvents) {
      if (!field.dispatchEvent(keyEvent(type, 'f'))) {
        throw new Error(`Page shortcuts blocked ${type} in the filter field`);
      }
    }

    const closeEvent = new Promise<Event>((resolve) => {
      dialog.addEventListener('close', resolve, { once: true, signal: lifetime.signal });
    });
    let blurredBeforeClose = false;
    field.addEventListener(
      'blur',
      () => {
        blurredBeforeClose = dialog.open;
      },
      { once: true },
    );
    if (dismiss === 'right-click-then-escape') {
      Object.assign(globalThis, {
        chatSettingsFixture: { isDialogOpen: () => dialog.open },
      });
    }
    result.dataset.dismiss = dismiss;
    const closed = await closeEvent;
    if (!blurredBeforeClose) {
      throw new Error('Expected the edited field to lose focus before closing on ' + dismiss);
    }
    if (!closed.isTrusted || dialog.isConnected) {
      throw new Error('Expected Chrome to close and unmount the settings dialog');
    }
    if (document.activeElement !== opener) {
      throw new Error('Expected focus to return to Twitch settings');
    }
    if (opener.dispatchEvent(keyEvent('keydown', 'f'))) {
      throw new Error('Expected page shortcuts to receive keys after the dialog closes');
    }
  } finally {
    dialog?.close();
    lifetime.abort();
  }
}

async function checkRetainedMenu(room: HTMLElement, nativePause: HTMLElement): Promise<void> {
  const replacement = room.cloneNode(true) as HTMLElement;
  const messages = replacement.querySelector('.chat-scrollable-area__message-container');
  const opener = replacement.querySelector('button');
  expect(messages && opener, 'Keep a message list and a new settings button');
  const props = { chatPauseSetting: 'ALTKEY', setChatPauseSetting() {} };
  Object.assign(messages, { __reactFiber$test: { return: { stateNode: { props } } } });
  room.replaceWith(replacement);
  try {
    opener.click();
    await waitFor(() => !nativePause.checkVisibility(), 'Read the new room in the retained menu');
    const booButton = document.querySelector<HTMLButtonElement>('.tcl-chat-options');
    expect(booButton, 'Keep the Boo settings button');
    const shadow = await openDialogAndGetShadow(async () => {
      booButton.focus();
      result.dataset.settings = 'open';
      await waitFor(
        () => !!document.querySelector('.tcl-settings-host'),
        'Open settings with Enter',
      );
    });
    const dialog = shadow.querySelector('dialog');
    expect(dialog?.open, 'Show the settings dialog');
    try {
      dialog.querySelector<HTMLButtonElement>('#tab-chat')?.click();
      await waitFor(
        () =>
          dialog.querySelector<HTMLSelectElement>('[name="chatPauseSetting"]')?.value === 'ALTKEY',
        'Use the pause mode of the replacement chat',
      );
    } finally {
      dialog.close();
      await waitFor(() => !dialog.isConnected, 'Unmount the settings dialog');
    }
    expect(document.activeElement === opener, 'Return focus to the replacement opener');
  } finally {
    replacement.remove();
  }
}

async function exerciseChatSettings(): Promise<void> {
  const saved = { highlightRules: '' };
  Object.assign(globalThis, {
    chrome: {
      runtime: {
        getManifest: () => ({ name: 'Boo Chat Extension' }),
        getURL: () =>
          'data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7',
        sendMessage: async (message: { type: string; settings: typeof saved }) => {
          if (message.type !== 'save-settings') {
            throw new Error('Unexpected message ' + message.type);
          }
          Object.assign(saved, message.settings);
          return { ok: true };
        },
      },
      storage: {
        local: {
          get: async () => ({ ...saved }),
          onChanged: {
            addListener(listener: StorageListener) {
              listeners.add(listener);
            },
            removeListener(listener: StorageListener) {
              listeners.delete(listener);
            },
          },
        },
      },
    },
  });
  const { installChatSettingsEntry } = await import('@/widgets/settings-panel');
  const { openSettingsDialog } = await import('../src/widgets/settings-panel/lib/settings-dialog');
  const locale = createLocaleStore('en');
  document.head.appendChild(document.createElement('style')).textContent = chatStyles;
  installTwitchChatPause();
  installChatSettingsEntry(locale);

  const room = document.createElement('div');
  room.className = 'chat-room';
  const messages = document.createElement('div');
  messages.className = 'chat-scrollable-area__message-container';
  const props = { chatPauseSetting: 'MOUSEOVER' };
  Object.assign(messages, {
    __reactFiber$test: { return: { stateNode: { props } } },
  });
  const opener = document.createElement('button');
  opener.dataset.aTarget = 'chat-settings';
  room.append(messages, opener);
  const popup = document.createElement('div');
  popup.dataset.aTarget = 'chat-settings-balloon';
  const content = document.createElement('div');
  content.className = 'chat-settings__content';
  const pauseRow = content.appendChild(document.createElement('div'));
  const nativePause = pauseRow.appendChild(document.createElement('button'));
  nativePause.dataset.aTarget = 'chat-pause-menu';
  nativePause.textContent = 'Pause Chat';
  popup.append(content);
  const backgroundButton = document.createElement('button');
  backgroundButton.id = 'settings-background-button';
  backgroundButton.textContent = 'Page action';
  Object.assign(backgroundButton.style, {
    position: 'fixed',
    inset: '0 auto auto 0',
    width: '100px',
    height: '80px',
  });
  let backgroundClicks = 0;
  result.dataset.backgroundClicks = '0';
  backgroundButton.addEventListener('click', (event) => {
    if (event.isTrusted) {
      backgroundClicks += 1;
      result.dataset.backgroundClicks = String(backgroundClicks);
    }
  });
  document.body.append(room, popup, backgroundButton);

  try {
    const hasButton = () => content.querySelector('.tcl-chat-options') !== null;
    opener.click();
    await waitFor(hasButton, 'Expected the Boo settings button on first open');
    if (!nativePause.checkVisibility()) {
      throw new Error('Keep the Twitch menu item when the pause setter is missing');
    }
    if (location.pathname === '/retained-settings-menu') {
      return await checkRetainedMenu(room, nativePause);
    }

    await checkOptionsPanel();

    popup.remove();
    await waitFor(() => !hasButton(), 'Expected the button to unmount after closing the menu');
    const changes: string[] = [];
    Object.assign(props, {
      setChatPauseSetting(mode: string) {
        changes.push(mode);
        props.chatPauseSetting = mode;
      },
    });
    document.body.append(popup);
    opener.click();
    await waitFor(hasButton, 'Expected the Boo settings button when Twitch reuses the same menu');
    if (content.querySelectorAll('.tcl-chat-options-host').length !== 1) {
      throw new Error('Expected one settings button container after reopening the menu');
    }
    const booButton = content.querySelector<HTMLButtonElement>('.tcl-chat-options');
    if (!booButton) {
      throw new Error('Expected the Boo settings button');
    }
    await waitFor(() => !nativePause.checkVisibility(), 'Expected the Twitch item to be hidden');
    const pause = chatPauseControl(opener, booButton.parentElement!);
    const openDialog = () => openSettingsDialog(opener, locale, pause);
    let reads = 0;
    await exerciseDialogRemoval(() =>
      openSettingsDialog(opener, locale, {
        ...pause,
        read() {
          reads++;
          return pause.read();
        },
      }),
    );
    const beforeReopen = reads;
    await exerciseChatPause(openDialog, changes, props);
    expect(reads === beforeReopen, 'Only the open panel continues polling Twitch');
    if (!nativePause.checkVisibility()) {
      throw new Error('Restore the original menu item if the Twitch mode is no longer supported');
    }
    if (Object.hasOwn(saved, 'chatPauseSetting')) {
      throw new Error('The Twitch mode must stay out of Boo storage');
    }
    for (const dismiss of ['escape', 'backdrop', 'right-click-then-escape', 'touch'] as const) {
      // Chrome restores focus to the element that was focused before showModal().
      booButton.focus();
      if (document.activeElement !== booButton) {
        throw new Error(
          'Expected the Boo settings button to receive focus before opening the dialog',
        );
      }
      await exerciseDialogDismissal(opener, openDialog, dismiss);
      if (saved.highlightRules !== dismiss) {
        throw new Error('Expected the last filter edit to be saved on ' + dismiss);
      }
    }
  } finally {
    room.remove();
    popup.remove();
  }
}

const result = document.querySelector<HTMLOutputElement>('#result')!;
void runFixture(result, exerciseChatSettings);
