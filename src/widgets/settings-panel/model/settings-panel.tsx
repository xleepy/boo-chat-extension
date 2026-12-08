import { flushSync } from 'react-dom';
import { createRoot } from 'react-dom/client';
import { SettingsForm } from '../ui/settings-form';
import { inputValue } from './form';
import type { SettingsNotice, SettingsTab } from './form';
import { createSettingsPanelStore } from './settings-panel-store';
import { changePreviewSite, previewSite, watchPreviewSites } from '@/entities/preview-site';
import type { PreviewSiteChange, PreviewSitePurpose } from '@/entities/preview-site';
import { defaults, normalizeSettings, saveSettings, watchSettings } from '@/entities/settings';
import type { SettingKey, Settings } from '@/entities/settings';
import { createLocaleStore } from '@/shared/i18n';
import type { LocaleStore } from '@/shared/i18n';
import { I18nProvider } from '@/shared/ui/i18n';

type Control = HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement;

interface PanelOptions {
  locale?: LocaleStore;
  signal?: AbortSignal;
  dismiss?: () => void;
  languageRoot?: HTMLElement;
  showLegacyImport?: boolean;
}

function readControl(control: Control): Settings[SettingKey] {
  if (control instanceof HTMLInputElement) {
    if (control.type === 'checkbox') return control.checked;
    if (control.type === 'number') return control.valueAsNumber;
  }
  return control.value;
}

function writeControl(control: Control, key: SettingKey, value: Settings[SettingKey]): void {
  if (control instanceof HTMLInputElement && control.type === 'checkbox') {
    control.checked = Boolean(value);
  } else {
    control.value = inputValue(key, value);
  }
}

export function mountSettingsPanel(
  container: HTMLElement,
  {
    locale: chatLocale,
    signal,
    dismiss,
    languageRoot = container,
    showLegacyImport,
  }: PanelOptions = {},
): void {
  if (signal?.aborted) return;

  const root = createRoot(container);
  const store = createSettingsPanelStore(signal);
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
  let noticeTimeout = 0;
  let writeId = 0;
  const controlWrites = new WeakMap<Control, number>();

  function selectTab(selected: SettingsTab): void {
    flushSync(() => store.setState({ tab: selected }));
    const form = container.querySelector('form');
    if (form) form.scrollTop = 0;
  }

  function showStatus(next: SettingsNotice): void {
    if (signal?.aborted) return;
    window.clearTimeout(noticeTimeout);
    store.setState({ notice: next });
    if (next === 'saved') {
      noticeTimeout = window.setTimeout(() => {
        store.setState({ notice: undefined });
      }, 1600);
    }
  }

  async function onChange(event: Event): Promise<void> {
    const { settings } = store.getState();
    if (!event.isTrusted || !settings || signal?.aborted) return;
    const control = event.target;
    if (!(
      control instanceof HTMLInputElement ||
      control instanceof HTMLSelectElement ||
      control instanceof HTMLTextAreaElement
    ))
      return;
    if (!Object.hasOwn(defaults, control.name)) return;

    const key = control.name as SettingKey;
    const input = readControl(control);
    const patch = normalizeSettings({ [key]: input });
    const value = patch[key];
    if (value === undefined) {
      writeControl(control, key, settings[key]);
      showStatus('invalid');
      return;
    }
    if (value !== input) writeControl(control, key, value);

    const operation = ++writeId;
    controlWrites.set(control, operation);
    try {
      await saveSettings(patch);
      if (writeId === operation) showStatus('saved');
    } catch {
      if (signal?.aborted) return;
      if (controlWrites.get(control) === operation && readControl(control) === value) {
        writeControl(control, key, store.getState().settings?.[key] ?? settings[key]);
      }
      if (writeId === operation) showStatus('saveFailed');
    }
  }

  async function updateSite(change: PreviewSiteChange): Promise<boolean> {
    try {
      await changePreviewSite(change);
      showStatus('saved');
      return true;
    } catch {
      if (change.action === 'forget') {
        showStatus('forgetFailed');
      } else {
        showStatus('saveFailed');
      }
      return false;
    }
  }

  function forgetSite(purpose: PreviewSitePurpose, site: string): void {
    void updateSite({ action: 'forget', purpose, site });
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
      showStatus('invalid');
      return false;
    }
    return updateSite({ action: 'allow', purpose: 'headers', site });
  }

  function updatePreviewSites(purpose: PreviewSitePurpose, sites: ReadonlySet<string>): void {
    const tree = container.getRootNode();
    let focusedElement = document.activeElement;
    if (tree instanceof ShadowRoot) {
      focusedElement = tree.activeElement;
    }
    const focusedSiteList = focusedElement?.closest('.tcl-preview-sites');
    const applySites = () =>
      store.setState(({ previewSites }) => ({
        previewSites: { ...previewSites, [purpose]: [...sites].sort() },
      }));
    if (!focusedSiteList || !container.contains(focusedSiteList)) {
      applySites();
      return;
    }
    flushSync(applySites);
    if (focusedElement?.isConnected) {
      return;
    }
    const nextFocusTarget =
      focusedSiteList.querySelector<HTMLElement>('button') ??
      focusedSiteList.closest('fieldset')?.querySelector('input') ??
      container.querySelector<HTMLElement>('#media select:not(:disabled)') ??
      container.querySelector<HTMLElement>('#tab-media');
    nextFocusTarget?.focus();
  }

  const { initial, stop } = watchSettings((patch) => {
    store.setState(({ settings }) => ({ settings: { ...(settings ?? defaults), ...patch } }));
  });
  const initialSettings = store.getState().loadSettings(initial);
  const unwatchImageSites = watchPreviewSites('image', (sites) =>
    updatePreviewSites('image', sites),
  );
  const unwatchLinkSites = watchPreviewSites('link', (sites) => updatePreviewSites('link', sites));
  const unwatchHeaderSites = watchPreviewSites('headers', (sites) =>
    updatePreviewSites('headers', sites),
  );
  const unwatchBackgroundSites = watchPreviewSites('background', (sites) =>
    updatePreviewSites('background', sites),
  );
  container.addEventListener('change', onChange, { signal });
  signal?.addEventListener(
    'abort',
    () => {
      stop();
      unwatchImageSites();
      unwatchLinkSites();
      unwatchHeaderSites();
      unwatchBackgroundSites();
      unsubscribeLanguage?.();
      window.clearTimeout(noticeTimeout);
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
          forgetSite={forgetSite}
          allowHeaderSite={allowHeaderSite}
          dismiss={dismiss}
          showLegacyImport={showLegacyImport}
        />
      </I18nProvider>,
    ),
  );
}
