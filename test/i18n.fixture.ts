import { MessagePreviews } from '@/features/link-previews';
import { createLocaleStore } from '@/shared/i18n';
import belarusian from '@/shared/i18n/locales/be.json';
import english from '@/shared/i18n/locales/en.json';
import russian from '@/shared/i18n/locales/ru.json';
import ukrainian from '@/shared/i18n/locales/uk.json';
import panelStyles from '../extension/options.css';
import uiStyles from '../extension/ui.css';
import { expect, runFixture } from './browser-fixture';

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

  const styles = document.createElement('style');
  const options = document.createElement('section');
  const dialog = document.createElement('dialog');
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
    mountSettingsPanel(dialog, { locale, signal: lifetime.signal, dismiss: () => dialog.close() });

    const image = new URL('https://example.com/image.jpg');
    anchor.href = image.href;
    anchor.textContent = 'Image';
    previews.add(image, {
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
    });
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

    for (const read of reads) {
      read({ language: 'ru', mediaMode: 'hide' });
    }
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
    expect(
      options.querySelector('#chat .settings-chat-pause-hint')?.textContent ===
        russian.settingsPauseHint.message && !options.querySelector('[name="chatPauseSetting"]'),
      'Direct users to Twitch chat when the options page has no live chat',
    );
    const ffz = (pane: HTMLElement) =>
      pane.querySelector<HTMLInputElement>('#emotes input[name="ffz"]');
    const replyHighlight = (pane: HTMLElement) =>
      pane.querySelector<HTMLInputElement>('#filters input[name="highlightRepliesToMe"]');
    await waitFor(
      () => ffz(options)?.checked && ffz(dialog)?.checked,
      'Enable FrankerFaceZ by default in both settings panels for existing profiles',
    );
    expect(
      replyHighlight(options)?.checked === false && replyHighlight(dialog)?.checked === false,
      'Keep reply highlights off by default in both settings panels',
    );
    for (const listener of listeners) {
      listener({ ffz: { newValue: false }, highlightRepliesToMe: { newValue: true } });
    }
    await waitFor(
      () => ffz(options)?.checked === false && ffz(dialog)?.checked === false,
      'Sync a disabled FrankerFaceZ setting across both panels',
    );
    await waitFor(
      () => replyHighlight(options)?.checked && replyHighlight(dialog)?.checked,
      'Sync reply highlighting across both settings panels',
    );

    for (const listener of listeners) {
      listener({ language: { newValue: 'auto' } });
    }
    await waitFor(() => document.documentElement.lang === 'en', 'Expected the auto locale');
    browserLanguage = 'be-BY';
    window.dispatchEvent(new Event('languagechange'));
    await waitFor(
      () => document.documentElement.lang === 'be',
      'Expected the Belarusian browser locale',
    );
    expect(dialog.lang === 'uk', 'Expected the chat preference to stay scoped to the chat');

    styles.textContent = uiStyles + '\n' + panelStyles;
    document.head.append(styles);
    dialog.show();
    for (const listener of listeners) {
      listener({ previewHeaderSites: { newValue: ['https://images.example.test'] } });
    }
    dialog.querySelector<HTMLButtonElement>('#tab-media')?.click();
    await waitFor(() => dialog.querySelector('.tcl-site-toggle'), 'Show the saved site');
    const list = dialog.querySelector('.tcl-preview-sites');
    const addSite = dialog.querySelector('.tcl-add-preview-site');
    expect(list && addSite, 'Show preview sites and the add action');
    expect(list.clientHeight === list.scrollHeight, 'Keep a short list free of scrollbars');
    expect(
      getComputedStyle(list).overscrollBehaviorY === 'auto',
      'Pass wheel scrolling over a short site list to the settings panel',
    );
    dialog.querySelector<HTMLButtonElement>('.tcl-site-toggle')?.click();
    const catalogs = { en: english, ru: russian, uk: ukrainian, be: belarusian };
    for (const language of ['en', 'ru', 'uk', 'be'] as const) {
      locale.getState().setLanguage(language);
      const catalog = catalogs[language];
      await waitFor(() => dialog.lang === language, 'Apply the preview settings language');
      expect(
        dialog.querySelector('#tab-emotes')?.textContent === catalog.emoteMenu.message &&
          ffz(dialog)?.labels?.[0]?.textContent === catalog.settingsFrankerFaceZ.message,
        'Translate the Emotes tab and FrankerFaceZ setting in ' + language,
      );
      expect(
        replyHighlight(dialog)?.labels?.[0]?.textContent ===
          catalog.settingsHighlightRepliesToMe.message,
        'Translate the reply highlight checkbox in ' + language,
      );
      const mode = dialog.querySelector<HTMLSelectElement>('.tcl-preview-sites select');
      expect(
        mode?.checkVisibility() &&
          mode.value === 'ask' &&
          mode.selectedOptions[0].textContent === catalog.settingsLinksAsk.message,
        'Keep the expanded rule and translate its selection in ' + language,
      );
      expect(
        dialog.querySelector('[name="mediaMode"] option:checked')?.textContent ===
          catalog.settingsMediaHide.message &&
          dialog.textContent?.includes(catalog.settingsMediaHideHint.message),
        'Explain which links are hidden in ' + language,
      );
    }

    const sites = Array.from({ length: 20 }, (_, i) => 'https://site' + i + '.example.test');
    for (const listener of listeners) {
      listener({ previewSites: { newValue: sites } });
    }
    await waitFor(() => list.childElementCount === sites.length + 1, 'Display all saved sites');
    const addTop = addSite.getBoundingClientRect().top;
    list.scrollTop = list.scrollHeight;
    expect(list.scrollTop > 0, 'Scroll a long site list independently');
    expect(addSite.getBoundingClientRect().top === addTop, 'Keep the add action outside the list');
    const mode = list.querySelector('select');
    mode?.focus();
    expect(
      mode && mode.getBoundingClientRect().top >= list.getBoundingClientRect().top,
      'Bring the expanded rule back into view on keyboard focus',
    );

    dialog.style.cssText = 'width: 280px; max-height: 260px';
    const status = dialog.querySelector('output');
    const form = dialog.querySelector('form');
    expect(status && form, 'Show the status and form in the dialog');
    status.textContent = sites
      .map((site) => belarusian.settingsSaveFailed.message + ' — ' + site)
      .join(' · ');
    expect(form.clientHeight >= 64, 'Keep the form usable below long localized warnings');
    status.scrollTop = status.scrollHeight;
    expect(status.scrollTop > 0, 'Reach all warnings independently of the form');
  } finally {
    styles.remove();
    previews.clear();
    window.fetch = originalFetch;
    lifetime.abort();
    options.remove();
    dialog.remove();
    anchor.remove();
  }
}

const result = document.querySelector<HTMLOutputElement>('#result')!;
void runFixture(result, exerciseLocale);
