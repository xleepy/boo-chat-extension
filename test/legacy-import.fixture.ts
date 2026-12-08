import russian from '@/shared/i18n/locales/ru.json';
import { normalizeSettings } from '@/entities/settings';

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

type Changes = Record<string, chrome.storage.StorageChange>;

function event<Args extends unknown[]>() {
  const listeners = new Set<(...args: Args) => void>();
  return {
    addListener: (listener: (...args: Args) => void) => listeners.add(listener),
    removeListener: (listener: (...args: Args) => void) => listeners.delete(listener),
    dispatch(...args: Args) {
      for (const listener of listeners) {
        listener(...args);
      }
    },
  };
}

function storage(publish: (changes: Changes) => void, initial: Record<string, unknown> = {}) {
  const data = { ...initial };
  const onChanged = event<[Changes]>();
  function notify(changes: Changes) {
    onChanged.dispatch(changes);
    publish(changes);
  }
  return {
    data,
    onChanged,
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
      const patch = structuredClone(changes);
      const events = Object.fromEntries(
        Object.entries(patch).map(([key, newValue]) => [key, { oldValue: data[key], newValue }]),
      );
      Object.assign(data, patch);
      notify(events);
    },
    async remove(key: string) {
      const oldValue = data[key];
      delete data[key];
      notify({ [key]: { oldValue } });
    },
  };
}

function expect(condition: unknown, message: string): asserts condition {
  if (!condition) {
    throw new Error(message);
  }
}

async function waitFor<Value>(
  read: () => Value | null | undefined,
  message: string,
): Promise<Value> {
  const deadline = performance.now() + 800;
  let value = read();
  while (!value && performance.now() < deadline) {
    await new Promise((resolve) => setTimeout(resolve, 16));
    value = read();
  }
  expect(value, message);
  return value;
}

function checkSettingsValidation(): void {
  const input = {
    copyMessages: false,
    emoteMargin: -1,
    fontSize: 0,
    imageWidth: 800,
    language: 'uk',
    stripeColor: '',
    highlightColor: '#aBc123',
    fontFamily: '  Noto Sans  ',
    hideRules: 'x'.repeat(12000),
  };
  const settings = normalizeSettings(input);
  expect(settings.copyMessages === false && settings.fontSize === 0, 'Keep false and zero');
  expect(
    settings.emoteMargin === -1 && settings.imageWidth === 800,
    'Accept both range boundaries',
  );
  expect(
    settings.language === 'uk' &&
      settings.stripeColor === '' &&
      settings.highlightColor === input.highlightColor,
    'Preserve supported choices and colors',
  );
  expect(
    settings.fontFamily === 'Noto Sans' && input.fontFamily === '  Noto Sans  ',
    'Trim the font without modifying the input',
  );
  expect(settings.hideRules === input.hideRules, 'Accept rules at the length limit');
  const invalid = normalizeSettings({
    copyMessages: 1,
    emoteMargin: NaN,
    fontSize: Infinity,
    imageWidth: 801,
    imageHeight: 49,
    language: 'unknown',
    mediaMode: 'all',
    stripeColor: '#abc',
    highlightColor: '',
    fontFamily: 'url(example)',
    hideRules: 'x'.repeat(12001),
    unknown: true,
  });
  expect(Object.keys(invalid).length === 0, 'Reject invalid values and unknown keys');
}

async function exerciseImport(): Promise<void> {
  checkSettingsValidation();
  let receive: Listener | undefined;
  const onChanged = event<[Changes, string]>();
  const local = storage((changes) => onChanged.dispatch(changes, 'local'), {
    blurPreviews: true,
    language: 'ru',
  });
  const session = storage((changes) => onChanged.dispatch(changes, 'session'));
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
      i18n: { getMessage: () => 'en' },
      storage: { local, session, onChanged },
      permissions: {
        onRemoved: { addListener() {} },
        contains: async () => false,
      },
      runtime: {
        id: extensionId,
        getURL: () => optionsPage,
        getManifest: () => ({ name: 'Boo Chat Extension' }),
        onConnect: { addListener() {} },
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
  const { mountSettingsPanel } = await import('@/widgets/settings-panel');
  const container = document.createElement('div');
  document.body.append(container);
  const lifetime = new AbortController();
  mountSettingsPanel(container, { showLegacyImport: true, signal: lifetime.signal });

  const reviewToggle = () =>
    container.querySelector<HTMLButtonElement>('.settings-legacy-import button[aria-expanded]');
  const importStatus = () =>
    container.querySelector<HTMLParagraphElement>('.settings-legacy-import [role="status"]');
  const importMessages = {
    empty: russian.settingsLegacyImportNoChanges.message,
    imported: russian.settingsSaved.message,
  };
  async function confirmImport(outcome: keyof typeof importMessages): Promise<void> {
    const button = container.querySelector<HTMLButtonElement>(
      '.settings-legacy-import div[id] button',
    );
    expect(button, 'The open review should have a confirmation button');
    button.focus();
    result.dataset.confirmImport = outcome;
    await waitFor(
      () => importStatus()?.textContent === importMessages[outcome],
      'Confirmation should display the expected import outcome',
    );
    delete result.dataset.confirmImport;
  }

  function valueFor(label: string): string | null | undefined {
    const term = Array.from(container.querySelectorAll('.settings-legacy-import dt')).find(
      (element) => element.textContent === label,
    );
    return term?.nextElementSibling?.textContent;
  }

  try {
    await waitFor(
      () => container.lang === 'ru',
      'Options should load before Twitch stages a proposal',
    );
    expect(!reviewToggle(), 'There should be no import UI without a proposal');

    const fontSizeProposal = { fontSize: 0 };
    await send({ type: 'stage-legacy-settings', settings: fontSizeProposal }, twitch);
    expect(Object.keys(local.data).length === 2, 'Staging should leave saved settings unchanged');
    const toggle = await waitFor(
      reviewToggle,
      'An open options page should display a new proposal',
    );
    toggle.click();
    await waitFor(
      () => valueFor(russian.settingsFontSize.message) === '0',
      'The preview should include a value of zero',
    );

    await send({ type: 'save-settings', settings: { fontSize: 12 } }, options);
    await send({ type: 'stage-legacy-settings', settings: { chatWidth: 360 } }, twitch);
    await confirmImport('empty');
    expect(
      document.activeElement === toggle && toggle.getAttribute('aria-expanded') === 'false',
      'An empty import should focus the button for the next proposal',
    );
    expect(local.data.fontSize === 12, 'An empty import should preserve the saved value');
    expect(
      !Object.hasOwn(local.data, 'rteSettingsImported'),
      'An empty import should leave the marker unset',
    );
    await send({ type: 'save-settings', settings: { chatWidth: 420 } }, options);
    await waitFor(
      () => !reviewToggle(),
      'Saving a proposed setting should clear the obsolete proposal',
    );
    expect(
      document.activeElement === importStatus(),
      'Focus should move to the result if the next proposal goes away',
    );

    const reviewed = {
      reverseChat: true,
      copyMessages: false,
      mediaMode: 'hide',
      hideNativeGifs: false,
      fontFamily: '',
      hideRules: '=first\n=second',
    } as const;
    await send(
      { type: 'stage-legacy-settings', settings: { ...reviewed, blurPreviews: false } },
      twitch,
    );
    const nextToggle = await waitFor(reviewToggle, 'A new proposal should appear');
    nextToggle.click();
    await waitFor(
      () => valueFor(russian.settingsMediaMode.message) === russian.settingsMediaHide.message,
      'The preview should show the same localized choice as the settings form',
    );
    expect(
      valueFor(russian.settingsHideNativeGifs.message) ===
        russian.settingsLegacyImportDisabled.message,
      'False should have a localized value',
    );
    expect(
      valueFor(russian.settingsFontFamily.message) === russian.settingsTwitchDefault.message,
      'An empty font family should show the default placeholder',
    );
    expect(
      valueFor(russian.settingsHideRules.message) === reviewed.hideRules,
      'Keep filter lines intact',
    );
    expect(
      valueFor(russian.settingsBlurPreviews.message) === undefined,
      'Omit previously saved preferences',
    );
    expect(
      (await send({ type: 'import-settings', settings: reviewed }, twitch)) === undefined,
      'Only the options page may confirm an import',
    );

    await send({ type: 'stage-legacy-settings', settings: { reverseChat: false } }, twitch);
    await send({ type: 'save-settings', settings: { copyMessages: true } }, options);
    await waitFor(
      () => container.querySelector<HTMLInputElement>('input[name="copyMessages"]')?.checked,
      'The regular form should update when a preference is saved during review',
    );
    expect(
      valueFor(russian.settingsReverseChat.message) === russian.settingsLegacyImportEnabled.message,
      'The open preview should retain the value from when the review began',
    );
    await confirmImport('imported');
    expect(
      document.activeElement === importStatus(),
      'A completed import should focus the result when no proposal remains',
    );
    expect(local.data.reverseChat === true, 'Import the value the user reviewed');
    expect(local.data.copyMessages === true, 'Preserve a preference saved during review');
    expect(local.data.blurPreviews === true, 'Preserve preferences saved before staging');
    expect(local.data.rteSettingsImported === true, 'Persist the one-time import marker');
    expect(Object.keys(session.data).length === 0, 'Clear the pending proposal after import');

    await send({ type: 'stage-legacy-settings', settings: { sevenTV: false } }, twitch);
    expect(Object.keys(session.data).length === 0, 'Respect the marker on a later Twitch load');
  } finally {
    lifetime.abort();
    container.remove();
  }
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
