import { flushSync } from 'react-dom';
import { createRoot } from 'react-dom/client';
import { updateSiteList } from '../ui/preview-site-list';
import { SettingsForm } from '../ui/settings-form';
import type { SettingsTab } from './form';
import { createSettingsPanelStore } from './settings-panel-store';
import { createSettingsWrites } from './settings-writes';
import { watchChatPause } from './chat-pause';
import type { ChatPauseControl } from './chat-pause';
import { previewSite, reconcilePreviewSite, watchPreviewSites } from '@/entities/preview-site';
import type { PreviewSites } from '@/entities/preview-site';
import { defaults, watchSettings } from '@/entities/settings';
import type { SettingKey, Settings } from '@/entities/settings';
import { createLocaleStore } from '@/shared/i18n';
import type { LocaleStore } from '@/shared/i18n';
import { I18nProvider } from '@/shared/ui/i18n';

type Control = HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement;

interface PanelOptions {
  pause?: ChatPauseControl;
  locale?: LocaleStore;
  signal?: AbortSignal;
  dismiss?: () => void;
  languageRoot?: HTMLElement;
  showLegacyImport?: boolean;
}

function readControl(control: Control): Settings[SettingKey] {
  if (!(control instanceof HTMLInputElement)) {
    return control.value;
  }
  switch (control.type) {
    case 'number':
      return control.valueAsNumber;
    case 'checkbox':
      if (control.name === 'stripeColor') {
        return control.checked ? '#352b44' : '';
      }
      return control.checked;
    default:
      return control.value;
  }
}

function writeControl(control: Control, value: Settings[SettingKey]): void {
  if (control instanceof HTMLInputElement && control.type === 'checkbox') {
    control.checked = Boolean(value);
  } else {
    control.value = String(value);
  }
}

export function mountSettingsPanel(
  container: HTMLElement,
  {
    locale: chatLocale,
    pause,
    signal,
    dismiss,
    languageRoot = container,
    showLegacyImport,
  }: PanelOptions = {},
): void {
  if (signal?.aborted) {
    return;
  }

  const root = createRoot(container);
  const store = createSettingsPanelStore(signal);
  if (pause && signal) {
    watchChatPause(pause, store, signal);
  }
  const locale = chatLocale ?? createLocaleStore(defaults.language);
  let unsubscribeLanguage: (() => void) | undefined;
  if (!chatLocale) {
    const { setLanguage } = locale.getState();
    unsubscribeLanguage = store.subscribe(({ settings }, previous) => {
      if (settings && settings.language !== previous.settings?.language) {
        setLanguage(settings.language);
      }
    });
    window.addEventListener(
      'languagechange',
      () => {
        if ((store.getState().settings?.language ?? defaults.language) === 'auto') {
          setLanguage('auto');
        }
      },
      { signal },
    );
  }
  const writes = createSettingsWrites(store, signal);

  function selectTab(selected: SettingsTab): void {
    flushSync(() => store.setState({ tab: selected }));
    const form = container.querySelector('form');
    if (form) {
      form.scrollTop = 0;
    }
  }

  function onChange(event: Event): void {
    if (!event.isTrusted || signal?.aborted) {
      return;
    }
    const control = event.target;
    if (!(
      control instanceof HTMLInputElement ||
      control instanceof HTMLSelectElement ||
      control instanceof HTMLTextAreaElement
    )) {
      return;
    }
    if (control instanceof HTMLSelectElement && control.name === 'chatPauseSetting' && pause) {
      const chatPause = pause.change(control.value);
      store.setState({ chatPause });
      return;
    }
    if (!Object.hasOwn(defaults, control.name)) {
      return;
    }
    void writes.saveField(control.name as SettingKey, {
      input: readControl(control),
      show: (value) => writeControl(control, value),
      stillShows: (value) => readControl(control) === value,
    });
  }

  async function allowHeaderSite(input: string): Promise<boolean> {
    if (signal?.aborted) {
      return false;
    }
    const address = input.trim();
    let site = previewSite(address);
    if (!site && !address.includes('://')) {
      site = previewSite('https://' + address);
    }
    if (!site) {
      writes.reportInvalid();
      return false;
    }
    const saved = await writes.saveSite({ action: 'allow', purpose: 'headers', site });
    const isListed = () => store.getState().previewSites.headers.has(site);
    const refresh = reconcilePreviewSite(saved && !signal?.aborted, isListed);
    if (refresh) {
      await refresh;
    }
    return saved && !signal?.aborted && isListed();
  }

  function updatePreviewSites(patch: Partial<PreviewSites>): void {
    updateSiteList(container, () => {
      store.setState(({ previewSites }) => ({
        previewSites: { ...previewSites, ...patch },
      }));
    });
  }

  const { loadSettings } = store.getState();
  const { initial, stop } = watchSettings(writes.applyStorageChange);
  const initialSettings = loadSettings(initial);
  const unwatchSites = watchPreviewSites(updatePreviewSites);
  container.addEventListener('change', onChange, { signal });
  signal?.addEventListener(
    'abort',
    () => {
      stop();
      unwatchSites();
      unsubscribeLanguage?.();
      root.unmount();
    },
    { once: true },
  );

  flushSync(() =>
    root.render(
      <I18nProvider store={locale} languageRoot={languageRoot}>
        <SettingsForm
          store={store}
          initialSettings={initialSettings}
          selectTab={selectTab}
          saveSite={writes.saveSite}
          allowHeaderSite={allowHeaderSite}
          dismiss={dismiss}
          showLegacyImport={showLegacyImport}
        />
      </I18nProvider>,
    ),
  );
}
