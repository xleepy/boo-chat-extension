import { createLocaleStore } from '@/shared/i18n';

async function waitFor(check: () => boolean, message: string): Promise<void> {
  const deadline = performance.now() + 600;
  while (!check()) {
    if (performance.now() >= deadline) throw new Error(message);
    await new Promise((resolve) => setTimeout(resolve, 16));
  }
}

function openDialogAndGetShadow(openDialog: () => void): ShadowRoot {
  const attachShadow = Element.prototype.attachShadow;
  let shadow: ShadowRoot | undefined;
  Element.prototype.attachShadow = function (options) {
    shadow = attachShadow.call(this, options);
    return shadow;
  };
  try {
    openDialog();
  } finally {
    Element.prototype.attachShadow = attachShadow;
  }
  if (shadow?.mode !== 'closed') {
    throw new Error('Expected the settings dialog to use a closed shadow root');
  }
  return shadow;
}

async function exerciseDialogKeyboard(
  opener: HTMLButtonElement,
  openDialog: () => void,
): Promise<void> {
  const keyEvents = ['keydown', 'keypress', 'keyup'];
  const keyEvent = (type: string, key: string) =>
    new KeyboardEvent(type, { key, bubbles: true, composed: true, cancelable: true });
  const shadow = openDialogAndGetShadow(openDialog);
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
    if (dialog.closedBy !== 'any') {
      throw new Error('Expected native backdrop dismissal to be enabled');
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
    dialog.requestClose();
    if (!blurredBeforeClose) {
      throw new Error('Expected the active field to commit before the dialog closes');
    }
    const closed = await closeEvent;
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

async function exerciseChatSettings(): Promise<void> {
  Object.assign(globalThis, {
    chrome: {
      runtime: {
        getManifest: () => ({ name: 'Boo Chat Extension' }),
        getURL: () =>
          'data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7',
      },
      storage: {
        local: {
          get: async () => ({}),
          onChanged: { addListener() {}, removeListener() {} },
        },
      },
    },
  });
  const { installChatSettingsEntry } = await import('@/widgets/settings-panel');
  const { openSettingsDialog } = await import('../src/widgets/settings-panel/lib/settings-dialog');
  const locale = createLocaleStore('en');
  installChatSettingsEntry(locale);

  const opener = document.createElement('button');
  opener.dataset.aTarget = 'chat-settings';
  const popup = document.createElement('div');
  popup.dataset.aTarget = 'chat-settings-balloon';
  const content = document.createElement('div');
  content.className = 'chat-settings__content';
  popup.append(content);
  document.body.append(opener, popup);

  try {
    const hasButton = () => content.querySelector('.tcl-chat-options') !== null;
    opener.click();
    await waitFor(hasButton, 'Expected the Boo settings button on first open');

    popup.remove();
    await waitFor(() => !hasButton(), 'Expected the button to unmount after closing the menu');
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
    // Chrome restores focus to the element that was focused before showModal().
    booButton.focus();
    if (document.activeElement !== booButton) {
      throw new Error(
        'Expected the Boo settings button to receive focus before opening the dialog',
      );
    }
    await exerciseDialogKeyboard(opener, () => openSettingsDialog(opener, locale));
  } finally {
    opener.remove();
    popup.remove();
  }
}

const result = document.querySelector<HTMLOutputElement>('#result')!;
void exerciseChatSettings().then(
  () => {
    result.dataset.status = 'passed';
  },
  (error: unknown) => {
    result.dataset.status = 'failed';
    result.textContent = String(error);
  },
);
