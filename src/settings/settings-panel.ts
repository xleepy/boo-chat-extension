import { addEmotePreferences } from './emote-preferences';
import { mountPreviewSiteList } from './preview-site-list';
import { normalizeSettings, ranges, readSettings, saveSettings, watchSettings } from './settings';
import type { SettingKey, Settings } from './settings';

type Control = HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement;

export function mountSettingsPanel(panel: HTMLElement, signal?: AbortSignal): void {
  const form = panel.querySelector('form')!;
  const status = panel.querySelector<HTMLOutputElement>('#status')!;
  const tabs = [...panel.querySelectorAll<HTMLButtonElement>('[role="tab"]')];
  addEmotePreferences(panel.querySelector<HTMLElement>('#emotes')!);
  const controls = [...form.elements].filter((element): element is Control =>
    element instanceof HTMLInputElement || element instanceof HTMLSelectElement || element instanceof HTMLTextAreaElement);

  let settings: Settings;
  let noticeTimeout = 0;
  let writeId = 0;

  function selectTab(tab: HTMLButtonElement): void {
    for (const item of tabs) {
      const selected = tab === item;
      item.tabIndex = selected ? 0 : -1;
      item.setAttribute('aria-selected', String(selected));
      const section = panel.querySelector<HTMLElement>('#' + item.getAttribute('aria-controls'));
      if (section) section.hidden = !selected;
    }
    form.scrollTop = 0;
  }

  function renderControls(values: Partial<Settings>): void {
    for (const control of controls) {
      const value = values[control.name as SettingKey];
      if (value === undefined) continue;
      if (control instanceof HTMLInputElement && control.type === 'checkbox') {
        control.checked = Boolean(value);
      } else {
        control.value = control.name === 'stripeColor' && value === '' ? '#352b44' : String(value);
      }
    }
  }

  function showStatus(message: string): void {
    if (signal?.aborted) return;
    window.clearTimeout(noticeTimeout);
    status.textContent = message;
    if (message === 'Сохранено') noticeTimeout = window.setTimeout(() => status.textContent = '', 1600);
  }

  async function saveControl(control: Control): Promise<void> {
    const input = control instanceof HTMLInputElement
      ? control.type === 'checkbox' ? control.checked : control.type === 'number' ? control.valueAsNumber : control.value
      : control.value;
    const patch = normalizeSettings({ [control.name]: input });
    if (!(control.name in patch)) {
      renderControls({ [control.name]: settings[control.name as SettingKey] });
      showStatus('Проверь значение');
      return;
    }

    const operation = ++writeId;
    try {
      await saveSettings(patch);
      if (writeId === operation) showStatus('Сохранено');
    } catch {
      if (writeId !== operation || signal?.aborted) return;
      renderControls(settings);
      showStatus('Не удалось сохранить');
    }
  }

  for (const control of controls) {
    control.disabled = true;
    if (control instanceof HTMLInputElement && control.name in ranges) {
      const [min, max] = ranges[control.name as keyof typeof ranges];
      control.min = String(min);
      control.max = String(max);
    }
  }

  for (const [index, tab] of tabs.entries()) {
    tab.addEventListener('click', () => selectTab(tab), { signal });
    tab.addEventListener('keydown', event => {
      const targets: Record<string, number> = {
        ArrowLeft: (index - 1 + tabs.length) % tabs.length,
        ArrowRight: (index + 1) % tabs.length,
        Home: 0,
        End: tabs.length - 1,
      };
      const target = tabs[targets[event.key]];
      if (!target) return;
      event.preventDefault();
      selectTab(target);
      target.focus();
    }, { signal });
  }

  async function start(): Promise<void> {
    settings = await readSettings();
    if (signal?.aborted) return;
    renderControls(settings);
    const unwatch = watchSettings(patch => {
      settings = { ...settings, ...patch };
      renderControls(patch);
    });
    signal?.addEventListener('abort', unwatch, { once: true });
    for (const control of controls) control.disabled = false;

    form.addEventListener('change', event => {
      const control = event.target as Control;
      if (event.isTrusted && controls.includes(control)) void saveControl(control);
    }, { signal });
  }

  form.addEventListener('submit', event => {
    event.preventDefault();
    form.querySelector<Control>(':focus')?.blur();
  }, { signal });
  mountPreviewSiteList(panel.querySelector<HTMLElement>('#media')!, showStatus, signal);
  signal?.addEventListener('abort', () => window.clearTimeout(noticeTimeout), { once: true });
  void start().catch(() => showStatus('Настройки недоступны'));
}
