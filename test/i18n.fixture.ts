import { MessagePreviews } from '@/features/link-previews';
import { createLocaleStore } from '@/shared/i18n';
import english from '@/shared/i18n/locales/en.json';
import russian from '@/shared/i18n/locales/ru.json';
import ukrainian from '@/shared/i18n/locales/uk.json';

function expect(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(message);
}

async function waitFor(check: () => unknown, message: string): Promise<void> {
  const deadline = performance.now() + 800;
  while (!check() && performance.now() < deadline) {
    await new Promise((resolve) => setTimeout(resolve, 16));
  }
  expect(check(), message);
}

async function exerciseLocale(): Promise<void> {
  type StorageListener = (changes: Record<string, chrome.storage.StorageChange>) => void;
  const listeners = new Set<StorageListener>();
  const reads: ((settings: Record<string, unknown>) => void)[] = [];
  let browserLanguage = 'en-US';
  Object.defineProperty(navigator, 'language', { get: () => browserLanguage });
  Object.assign(globalThis, {
    chrome: {
      i18n: { getMessage: () => 'en' },
      runtime: { getManifest: () => ({ name: 'Boo Chat Extension', version: '0.2.1' }) },
      storage: {
        local: {
          get(keys: unknown) {
            if (!Array.isArray(keys) || !keys.includes('language')) {
              return Promise.resolve({});
            }
            return new Promise((resolve) => reads.push(resolve));
          },
          onChanged: {
            addListener: (listener: StorageListener) => listeners.add(listener),
            removeListener: (listener: StorageListener) => listeners.delete(listener),
          },
        },
      },
    },
  });
  const { mountSettingsPanel } = await import('@/widgets/settings-panel');

  const options = document.createElement('section');
  const dialog = document.createElement('section');
  const anchor = document.createElement('a');
  document.body.append(options, dialog, anchor);
  const locale = createLocaleStore('en');
  const lifetime = new AbortController();
  const originalFetch = window.fetch;
  window.fetch = async () => new Response(null, { headers: { 'Content-Type': 'image/jpeg' } });
  let permissionChecks = 0;
  const previews = new MessagePreviews((purpose) => {
    permissionChecks++;
    return purpose === 'headers';
  }, locale);

  try {
    mountSettingsPanel(options, {
      languageRoot: document.documentElement,
      signal: lifetime.signal,
    });
    mountSettingsPanel(dialog, { locale, signal: lifetime.signal });

    const image = new URL('https://example.com/image.jpg');
    anchor.href = image.href;
    anchor.textContent = 'Image';
    previews.add(
      { target: image, image },
      {
        anchor,
        mode: 'preview',
        changes: {
          insertAfter(source, preview) {
            source.parentNode?.insertBefore(preview, source.nextSibling);
          },
          setHidden(source, hidden) {
            source.toggleAttribute('hidden', hidden);
          },
        },
      },
    );
    previews.finish();

    const tabName = (pane: HTMLElement) => pane.querySelector('#tab-general')?.textContent;
    const action = () => document.querySelector('.tcl-preview-action[data-tcl-action="once"]');
    await waitFor(
      () => action()?.textContent === english.previewShowOnce.message,
      'Expected the English preview consent action',
    );
    expect(reads.length === 2, 'Each panel should read its settings once');
    const initialChecks = permissionChecks;
    const filterHelp = locale
      .getState()
      .locale.message('settingsFilterHelp', ['User', 'Badge', 'Text', 'Channel']);
    expect(
      ['User', 'Badge', 'Text', 'Channel'].every((value) => filterHelp.includes(value)),
      'Expected Chrome positional substitutions in the translation',
    );

    locale.getState().setLanguage('uk');
    await waitFor(
      () =>
        tabName(dialog) === ukrainian.settingsTabGeneral.message &&
        action()?.textContent === ukrainian.previewShowOnce.message,
      'A locale update should reach the settings dialog and the separate preview root',
    );
    expect(dialog.lang === 'uk', 'Expected the dialog language attribute to follow the labels');
    expect(
      action()?.closest('.tcl-preview')?.getAttribute('lang') === 'uk',
      'Expected preview lang',
    );
    expect(tabName(options) === english.settingsTabGeneral.message, 'Expected isolated options');
    expect(
      permissionChecks === initialChecks,
      'Changing language should leave preview loading alone',
    );
    const current = locale.getState().locale;
    locale.getState().setLanguage('uk');
    expect(locale.getState().locale === current, 'The same language should keep its snapshot');

    for (const read of reads) read({ language: 'ru' });
    await waitFor(
      () =>
        tabName(options) === russian.settingsTabGeneral.message &&
        dialog.querySelector<HTMLSelectElement>('[name="language"]')?.value === 'ru',
      'Expected both settings reads to resolve',
    );
    expect(
      tabName(dialog) === ukrainian.settingsTabGeneral.message,
      'A dialog read must respect the chat locale',
    );

    for (const listener of listeners) listener({ language: { newValue: 'auto' } });
    await waitFor(() => document.documentElement.lang === 'en', 'Expected the auto locale');
    browserLanguage = 'be-BY';
    window.dispatchEvent(new Event('languagechange'));
    await waitFor(
      () => document.documentElement.lang === 'be',
      'Expected the Belarusian browser locale',
    );
    expect(dialog.lang === 'uk', 'Expected the chat preference to stay scoped to the chat');
  } finally {
    previews.clear();
    window.fetch = originalFetch;
    lifetime.abort();
    options.remove();
    dialog.remove();
    anchor.remove();
  }
}

const result = document.querySelector<HTMLOutputElement>('#result')!;
void exerciseLocale().then(
  () => {
    result.dataset.status = 'passed';
  },
  (error: unknown) => {
    result.dataset.status = 'failed';
    result.textContent = String(error);
  },
);
