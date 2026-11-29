import { createLocaleStore } from '@/shared/i18n';

async function waitFor(check: () => boolean, message: string): Promise<void> {
  const deadline = performance.now() + 600;
  while (!check()) {
    if (performance.now() >= deadline) throw new Error(message);
    await new Promise((resolve) => setTimeout(resolve, 16));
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
    },
  });
  // The headless virtual clock advances timers even when it does not paint a frame.
  window.requestAnimationFrame = (callback) =>
    window.setTimeout(() => callback(performance.now()), 16);
  window.cancelAnimationFrame = window.clearTimeout;
  const { installChatSettingsEntry } = await import('@/widgets/settings-panel');
  installChatSettingsEntry(createLocaleStore('en'));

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
