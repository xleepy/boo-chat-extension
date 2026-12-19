import chatStyles from '../extension/chat.css';

const gif = 'data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7';
const regularEmote =
  'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAAAXNSR0IArs4c6QAAAARnQU1BAACxjwv8YQUAAAAJcEhZcwAADsMAAA7DAcdvqGQAAAANSURBVBhXY2Bg+P8fAAMCAf/Jsq3uAAAAAElFTkSuQmCC';

function expect(condition: unknown, message: string): asserts condition {
  if (!condition) {
    throw new Error(message);
  }
}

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

async function exercisePreviewFocus(root: HTMLElement): Promise<void> {
  const { row, body } = appendRow(root, 'https://example.com/picture.png');
  const image = body.appendChild(new Image(28, 28));
  image.className = 'chat-line__message--emote';
  image.alt = 'Kappa';
  image.src = regularEmote;

  await startChat();
  const previewButton = () => row.querySelector<HTMLButtonElement>('.tcl-preview button');
  const button = await waitFor(previewButton, 'The link should have an image preview button');
  button.focus();
  expect(document.activeElement === button, 'Focus the preview button before updating srcset');

  image.srcset = regularEmote + ' 1x';
  // Let both the chat MutationObserver and the row's scheduled render run.
  await nextFrame();
  await nextFrame();

  expect(
    previewButton() === button && document.activeElement === button,
    'Keep focus on the preview button after an ordinary emote updates its srcset',
  );
}

async function exerciseGifDescription(root: HTMLElement): Promise<void> {
  const { row, body, text } = appendRow(root, 'Original message ');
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
  replacement.className = image.className;
  replacement.alt = image.alt;
  replacement.src = image.src;
  replacement.srcset = image.srcset;
  image.replaceWith(replacement);
  image = replacement;
  const replaced = await gifToggle(false, image.alt);
  expect(replaced !== changedSource, 'Create a GIF control for the replacement image');
  expect(image.classList.contains('tcl-source-hidden'), 'Collapse a replacement GIF node');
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
          onChanged: { addListener() {} },
        },
      },
    },
  });

  document.head.appendChild(document.createElement('style')).textContent = chatStyles;
  const root = document.body.appendChild(document.createElement('main'));
  root.className = 'chat-room';
  try {
    if (location.pathname === '/emote-srcset-focus') {
      await exercisePreviewFocus(root);
    } else {
      await exerciseGifDescription(root);
    }
  } finally {
    root.remove();
  }
}

const result = document.querySelector<HTMLOutputElement>('#result')!;
void exercise().then(
  () => {
    result.dataset.status = 'passed';
  },
  (error: unknown) => {
    result.dataset.status = 'failed';
    result.textContent = String(error);
  },
);
