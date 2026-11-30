import { approveLegacyImport, readLegacyImport } from '@/entities/settings';

const extensionId = 'fixture-extension';
const optionsPage = 'chrome-extension://' + extensionId + '/options.html';
const twitch: chrome.runtime.MessageSender = {
  id: extensionId,
  origin: 'https://www.twitch.tv',
  frameId: 0,
};
const options: chrome.runtime.MessageSender = { id: extensionId, url: optionsPage };

type Listener = (
  message: unknown,
  sender: chrome.runtime.MessageSender,
  respond: (reply: unknown) => void,
) => boolean;

function storage(initial: Record<string, unknown> = {}) {
  const data = { ...initial };
  return {
    data,
    async get(keys: string | string[]) {
      return structuredClone(
        Object.fromEntries(
          [keys]
            .flat()
            .filter((key) => Object.hasOwn(data, key))
            .map((key) => [key, data[key]]),
        ),
      );
    },
    async set(changes: Record<string, unknown>) {
      Object.assign(data, structuredClone(changes));
    },
    async remove(key: string) {
      delete data[key];
    },
  };
}

function expect(condition: unknown, message: string): asserts condition {
  if (!condition) {
    throw new Error(message);
  }
}

async function exerciseImport(): Promise<void> {
  let receive: Listener | undefined;
  const local = storage({ blurPreviews: true });
  const session = storage();
  function send(message: unknown, sender: chrome.runtime.MessageSender): Promise<unknown> {
    return new Promise((resolve) => {
      expect(receive, 'The extension worker should have registered a message listener');
      if (!receive(message, sender, resolve)) {
        resolve(undefined);
      }
    });
  }
  Object.assign(globalThis, {
    chrome: {
      storage: { local, session },
      runtime: {
        id: extensionId,
        getURL: () => optionsPage,
        onMessage: {
          addListener(listener: Listener) {
            receive = listener;
          },
        },
        sendMessage: (message: unknown) => send(message, options),
      },
    },
  });
  await import('../src/app/entrypoints/worker');

  const proposed = { reverseChat: true, copyMessages: true, blurPreviews: false };
  await send({ type: 'stage-legacy-settings', settings: proposed }, twitch);
  expect(Object.keys(local.data).length === 1, 'Staging should leave saved settings unchanged');
  const reviewed = await readLegacyImport();
  expect(reviewed?.reverseChat === true, 'Show the proposed value for review');
  expect(reviewed.blurPreviews === undefined, 'Leave saved preferences out of the proposal');
  expect(
    (await send({ type: 'import-settings', settings: reviewed }, twitch)) === undefined,
    'Only the options page may confirm an import',
  );

  await send({ type: 'stage-legacy-settings', settings: { reverseChat: false } }, twitch);
  await send({ type: 'save-settings', settings: { copyMessages: false } }, options);
  await approveLegacyImport(reviewed);
  expect(local.data.reverseChat === true, 'Import the value the user reviewed');
  expect(local.data.copyMessages === false, 'Preserve a preference saved during review');
  expect(local.data.blurPreviews === true, 'Preserve preferences saved before staging');
  expect(local.data.rteSettingsImported === true, 'Persist the one-time import marker');
  expect((await readLegacyImport()) === undefined, 'Clear the reviewed proposal after import');

  await send({ type: 'stage-legacy-settings', settings: { sevenTV: false } }, twitch);
  expect((await readLegacyImport()) === undefined, 'Respect the marker on a later Twitch load');
}

const result = document.querySelector<HTMLOutputElement>('#result')!;
void exerciseImport().then(
  () => {
    result.dataset.status = 'passed';
  },
  (error: unknown) => {
    result.dataset.status = 'failed';
    result.textContent = String(error);
  },
);
