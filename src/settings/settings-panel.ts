import { message } from '../shared/i18n';
import { render } from 'lit';
import { inputValue, settingsPanelTemplate, settingsTabs } from './settings-form';
import type { SettingsTab } from './settings-form';
import { changePreviewSite, watchPreviewSites } from './preview-sites';
import { defaults, normalizeSettings, readSettings, saveSettings, watchSettings } from './settings';
import type { SettingKey, Settings } from './settings';

type Control = HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement;

const notices = {
  saved: message('settingsSaved'),
  invalid: message('settingsInvalidValue'),
  saveFailed: message('settingsSaveFailed'),
  forgetFailed: message('settingsForgetFailed'),
  unavailable: message('settingsUnavailable'),
};

type Notice = keyof typeof notices;

interface PanelOptions {
  signal?: AbortSignal;
  dismiss?: () => void;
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

export function mountSettingsPanel(container: HTMLElement, { signal, dismiss }: PanelOptions = {}): void {
  if (signal?.aborted) return;

  let settings = defaults;
  let ready = false;
  const initialChanges: Partial<Settings> = {};
  let tab: SettingsTab = 'emotes';
  let previewSites: readonly string[] = [];
  let notice: Notice | undefined;
  let noticeTimeout = 0;
  let writeId = 0;
  const controlWrites = new WeakMap<Control, number>();

  function refresh(): void {
    render(settingsPanelTemplate({
      settings, tab, disabled: !ready, status: notice ? notices[notice] : '', previewSites,
      selectTab, onTabKey, onChange, forgetSite, dismiss,
    }), container);
  }

  function selectTab(selected: SettingsTab): void {
    tab = selected;
    refresh();
    const form = container.querySelector('form');
    if (form) form.scrollTop = 0;
  }

  function onTabKey(current: SettingsTab, event: KeyboardEvent): void {
    const index = settingsTabs.indexOf(current);
    const { length } = settingsTabs;
    const targets: Record<string, number> = {
      ArrowLeft: (index - 1 + length) % length,
      ArrowRight: (index + 1) % length,
      Home: 0,
      End: length - 1,
    };
    const target = settingsTabs[targets[event.key]];
    if (!target) return;
    event.preventDefault();
    selectTab(target);
    container.querySelector<HTMLButtonElement>('#tab-' + target)?.focus();
  }

  function showStatus(next: Notice): void {
    if (signal?.aborted) return;
    window.clearTimeout(noticeTimeout);
    notice = next;
    refresh();
    if (next === 'saved') {
      noticeTimeout = window.setTimeout(() => {
        notice = undefined;
        refresh();
      }, 1600);
    }
  }

  async function onChange(event: Event): Promise<void> {
    if (!event.isTrusted || !ready || signal?.aborted) return;
    const control = event.target;
    if (!(control instanceof HTMLInputElement || control instanceof HTMLSelectElement || control instanceof HTMLTextAreaElement)) return;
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
        writeControl(control, key, settings[key]);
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

  refresh();
  const unwatchSettings = watchSettings(patch => {
    if (!ready) {
      Object.assign(initialChanges, patch);
      return;
    }
    settings = { ...settings, ...patch };
    refresh();
  });
  const unwatchSites = watchPreviewSites(sites => {
    const root = container.getRootNode();
    const focused = root instanceof ShadowRoot ? root.activeElement : document.activeElement;
    const listHadFocus = focused?.closest('.tcl-preview-sites');
    previewSites = [...sites].sort();
    refresh();
    if (listHadFocus && !focused?.isConnected) {
      (container.querySelector<HTMLElement>('.tcl-preview-sites button') ?? container.querySelector<HTMLSelectElement>('#media select'))?.focus();
    }
  });
  signal?.addEventListener('abort', () => {
    unwatchSettings();
    unwatchSites();
    window.clearTimeout(noticeTimeout);
  }, { once: true });

  void readSettings().then(saved => {
    if (signal?.aborted) return;
    settings = { ...saved, ...initialChanges };
    ready = true;
    refresh();
  }).catch(() => showStatus('unavailable'));
}
