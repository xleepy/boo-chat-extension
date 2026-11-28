import { addEmotePreferences } from './emote-preferences';
import { normalizeSettings, ranges, readSettings, saveSettings, watchSettings } from './settings';
import type { SettingKey, Settings } from './settings';

type Control = HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement;

const form = document.querySelector('form')!;
const status = document.querySelector<HTMLOutputElement>('#status')!;
const tabs = [...document.querySelectorAll<HTMLButtonElement>('[role="tab"]')];
addEmotePreferences(document.getElementById('emotes')!);
const controls = [...form.elements].filter((element): element is Control =>
  element instanceof HTMLInputElement || element instanceof HTMLSelectElement || element instanceof HTMLTextAreaElement);

function selectTab(tab: HTMLButtonElement): void {
  for (const item of tabs) {
    const selected = tab === item;
    item.tabIndex = selected ? 0 : -1;
    item.setAttribute('aria-selected', String(selected));
    const section = document.getElementById(item.getAttribute('aria-controls') ?? '');
    if (section) section.hidden = !selected;
  }
}

function renderControls(values: Partial<Settings>): void {
  for (const control of controls) {
    const value = values[control.name as SettingKey];
    if (value === undefined) continue;
    if (control instanceof HTMLInputElement && control.type === 'checkbox') {
      control.checked = Boolean(value);
    } else {
      control.value = String(value || (control.name === 'stripeColor' ? '#352b44' : value));
    }
  }
}

let settings: Settings;
let noticeTimeout = 0;
let writeId = 0;

function showStatus(message: string): void {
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
    if (writeId !== operation) return;
    renderControls(settings);
    showStatus('Не удалось сохранить');
  }
}

async function start(): Promise<void> {
  for (const control of controls) {
    control.disabled = true;
    if (control instanceof HTMLInputElement && control.name in ranges) {
      const [min, max] = ranges[control.name as keyof typeof ranges];
      control.min = String(min);
      control.max = String(max);
    }
  }
  settings = await readSettings();
  renderControls(settings);
  watchSettings(patch => {
    settings = { ...settings, ...patch };
    renderControls(patch);
  });
  for (const control of controls) control.disabled = false;

  form.addEventListener('change', event => {
    if (controls.includes(event.target as Control)) void saveControl(event.target as Control);
  });
  form.addEventListener('submit', event => {
    event.preventDefault();
    if (controls.includes(document.activeElement as Control)) (document.activeElement as Control).blur();
  });

  for (const [index, tab] of tabs.entries()) {
    tab.addEventListener('click', () => selectTab(tab));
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
    });
  }
}

void start().catch(() => showStatus('Настройки недоступны'));
