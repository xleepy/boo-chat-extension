import { flushSync } from 'react-dom';
import { createRoot } from 'react-dom/client';
import { SettingsForm } from '../ui/settings-form';
import { inputValue } from './form';
import type { SettingsNotice, SettingsTab } from './form';
import { createSettingsPanelStore } from './settings-panel-store';
import { changePreviewSite, watchPreviewSites } from '@/entities/preview-site';
import { defaults, normalizeSettings, saveSettings, watchSettings } from '@/entities/settings';
import type { SettingKey, Settings } from '@/entities/settings';

type Control = HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement;

interface PanelOptions {
  signal?: AbortSignal;
  dismiss?: () => void;
  languageRoot?: HTMLElement;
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
  { signal, dismiss, languageRoot = container }: PanelOptions = {},
): void {
  if (signal?.aborted) return;

  const root = createRoot(container);
  const store = createSettingsPanelStore(signal);
  const { setSettings, loadSettings, locale } = store.getState();
  languageRoot.lang = locale.language;
  const unsubscribeLocale = store.subscribe(({ locale: next }, previous) => {
    if (next.language !== previous.locale.language) languageRoot.lang = next.language;
  });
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

  function forgetSite(site: string): void {
    void changePreviewSite('forget', site).then(
      () => showStatus('saved'),
      () => showStatus('forgetFailed'),
    );
  }

  const { initial, stop } = watchSettings((patch) => {
    setSettings({ ...(store.getState().settings ?? defaults), ...patch });
  });
  const initialSettings = loadSettings(initial);
  const unwatchSites = watchPreviewSites((sites) => {
    const tree = container.getRootNode();
    let focused = document.activeElement;
    if (tree instanceof ShadowRoot) focused = tree.activeElement;
    const listHadFocus = focused?.closest('.tcl-preview-sites');
    const updateSites = () => store.setState({ previewSites: [...sites].sort() });
    if (listHadFocus) flushSync(updateSites);
    else updateSites();
    if (listHadFocus && !focused?.isConnected) {
      (
        container.querySelector<HTMLElement>('.tcl-preview-sites button') ??
        container.querySelector<HTMLElement>('#media select:not(:disabled)') ??
        container.querySelector<HTMLElement>('#tab-media')
      )?.focus();
    }
  });
  window.addEventListener(
    'languagechange',
    () => {
      if ((store.getState().settings?.language ?? defaults.language) === 'auto') setSettings();
    },
    { signal },
  );
  container.addEventListener('change', onChange, { signal });
  signal?.addEventListener(
    'abort',
    () => {
      stop();
      unwatchSites();
      unsubscribeLocale();
      window.clearTimeout(noticeTimeout);
      root.unmount();
    },
    { once: true },
  );

  flushSync(() =>
    root.render(
      <SettingsForm
        store={store}
        initialSettings={initialSettings}
        selectTab={selectTab}
        forgetSite={forgetSite}
        dismiss={dismiss}
      />,
    ),
  );
}
