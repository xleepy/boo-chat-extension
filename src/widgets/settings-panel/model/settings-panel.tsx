import { flushSync } from 'react-dom';
import { createRoot } from 'react-dom/client';
import { SettingsForm } from '../ui/settings-form';
import { replacesSave } from './form';
import type { SettingsNotice, SettingsTab } from './form';
import { createSettingsPanelStore } from './settings-panel-store';
import { watchChatPause } from './chat-pause';
import type { ChatPauseControl } from './chat-pause';
import {
  changePreviewSite,
  previewSite,
  refreshPreviewSites,
  watchPreviewSites,
} from '@/entities/preview-site';
import type { PreviewSiteChange, PreviewSites } from '@/entities/preview-site';
import { defaults, normalizeSettings, saveSettings, watchSettings } from '@/entities/settings';
import type { SettingKey, Settings } from '@/entities/settings';
import { createLocaleStore } from '@/shared/i18n';
import type { LocaleStore } from '@/shared/i18n';
import type { WriteResult } from '@/shared/lib/worker-write';
import { I18nProvider } from '@/shared/ui/i18n';

type Control = HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement;

interface PendingWrite {
  readonly value: Settings[SettingKey];
  confirmed: boolean;
}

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

async function getSaveStatus(write: Promise<WriteResult>): Promise<WriteResult | 'saveFailed'> {
  try {
    return await write;
  } catch {
    return 'saveFailed';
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
  let noticeTimeout = 0;
  let writeId = 0;
  const pendingWrites = new Map<SettingKey, PendingWrite>();
  const pendingSiteWrites = new Set<PreviewSiteChange>();

  function selectTab(selected: SettingsTab): void {
    flushSync(() => store.setState({ tab: selected }));
    const form = container.querySelector('form');
    if (form) {
      form.scrollTop = 0;
    }
  }

  function showStatus(operation: number, next?: SettingsNotice): void {
    if (signal?.aborted || operation !== writeId) {
      return;
    }
    window.clearTimeout(noticeTimeout);
    store.setState({ notice: next });
    if (next === 'saved') {
      noticeTimeout = window.setTimeout(() => {
        store.setState({ notice: undefined });
      }, 1600);
    }
  }

  function prepareSettingChange(event: Event) {
    const { settings, unconfirmed } = store.getState();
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
    if (!settings || !Object.hasOwn(defaults, control.name)) {
      return;
    }

    const key = control.name as SettingKey;
    const operation = ++writeId;
    const input = readControl(control);
    const patch = normalizeSettings({ [key]: input });
    const value = patch[key];
    if (value === undefined) {
      pendingWrites.delete(key);
      writeControl(control, unconfirmed[key] ?? settings[key]);
      showStatus(operation, 'invalid');
      return;
    }
    if (value !== input) {
      writeControl(control, value);
    }

    return { key, control, operation, patch, value, settings };
  }

  async function onChange(event: Event): Promise<void> {
    const change = prepareSettingChange(event);
    if (!change) {
      return;
    }
    const { key, control, operation, patch, value, settings } = change;
    const write = { value, confirmed: false };
    pendingWrites.set(key, write);
    const result = await getSaveStatus(saveSettings(patch));
    if (signal?.aborted || pendingWrites.get(key) !== write) {
      return;
    }
    pendingWrites.delete(key);
    const current = store.getState();
    if (result === 'saveFailed') {
      if (readControl(control) === value) {
        writeControl(control, current.unconfirmed[key] ?? current.settings?.[key] ?? settings[key]);
      }
      current.reportSave(operation, key, 'saveFailed');
      showStatus(operation);
      return;
    }
    current.reportSave(operation, key);
    if (write.confirmed) {
      showStatus(operation, 'saved');
      return;
    }
    if (result === 'unconfirmed' && readControl(control) === value) {
      store.setState({ unconfirmed: { ...current.unconfirmed, ...patch } });
      showStatus(operation);
      return;
    }
    // Saving the previous value again can succeed without a storage event.
    if (result === 'saved' && Object.hasOwn(current.unconfirmed, key)) {
      current.applySavedSettings(patch);
    }
    showStatus(operation, result);
  }

  async function saveSite(change: PreviewSiteChange): Promise<boolean> {
    const operation = ++writeId;
    for (const previous of pendingSiteWrites) {
      if (replacesSave(change, previous)) {
        pendingSiteWrites.delete(previous);
      }
    }
    pendingSiteWrites.add(change);
    const result = await getSaveStatus(changePreviewSite(change));
    if (!pendingSiteWrites.delete(change) || signal?.aborted) {
      return false;
    }
    const { reportSave } = store.getState();
    if (result !== 'saved') {
      reportSave(operation, change, change.action === 'forget' ? 'forgetFailed' : result);
      showStatus(operation);
      return false;
    }
    reportSave(operation, change);
    showStatus(operation, 'saved');
    return true;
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
      const operation = ++writeId;
      showStatus(operation, 'invalid');
      return false;
    }
    const saved = await saveSite({ action: 'allow', purpose: 'headers', site });
    if (!saved || signal?.aborted) {
      return false;
    }
    if (store.getState().previewSites.headers.has(site)) {
      return true;
    }
    // A confirmed no-op sends no event. Keep the address until the site is visible.
    await refreshPreviewSites();
    return !signal?.aborted && store.getState().previewSites.headers.has(site);
  }

  function updatePreviewSites(patch: Partial<PreviewSites>): void {
    const tree = container.getRootNode();
    let focusedElement = document.activeElement;
    if (tree instanceof ShadowRoot) {
      focusedElement = tree.activeElement;
    }
    const row = focusedElement?.closest('.tcl-preview-sites > li');
    const applySites = () =>
      store.setState(({ previewSites }) => ({
        previewSites: { ...previewSites, ...patch },
      }));
    if (!row || !container.contains(row)) {
      applySites();
      return;
    }
    const next = row.nextElementSibling;
    const previous = row.previousElementSibling;
    flushSync(applySites);
    if (focusedElement?.isConnected) {
      return;
    }
    const neighbor = [row, next, previous].find((item) => item?.isConnected);
    const nextFocusTarget =
      neighbor?.querySelector('button') ??
      container.querySelector<HTMLElement>('.tcl-preview-sites button') ??
      container.querySelector<HTMLElement>('#media summary');
    nextFocusTarget?.focus();
  }

  const { applySavedSettings, loadSettings } = store.getState();
  const { initial, stop } = watchSettings((patch) => {
    // Storage can confirm a save before the worker replies. Update the same entry
    // that onChange checks by identity so a newer edit still supersedes this one.
    for (const [key, write] of pendingWrites) {
      if (Object.hasOwn(patch, key)) {
        write.confirmed = patch[key] === write.value;
      }
    }
    applySavedSettings(patch);
  });
  const initialSettings = loadSettings(initial);
  const unwatchSites = watchPreviewSites(updatePreviewSites);
  container.addEventListener('change', onChange, { signal });
  signal?.addEventListener(
    'abort',
    () => {
      stop();
      unwatchSites();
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
          saveSite={saveSite}
          allowHeaderSite={allowHeaderSite}
          dismiss={dismiss}
          showLegacyImport={showLegacyImport}
        />
      </I18nProvider>,
    ),
  );
}
