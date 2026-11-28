import styles from '../../extension/options.css';
import { createSettingsPanel } from './settings-form';
import { mountSettingsPanel } from './settings-panel';

let activeDialog: HTMLDialogElement | undefined;
let sheet: CSSStyleSheet | undefined;

function settingsStyles(): CSSStyleSheet {
  if (!sheet) {
    sheet = new CSSStyleSheet();
    sheet.replaceSync(styles);
  }
  return sheet;
}

export function openSettingsDialog(opener: HTMLElement): void {
  if (activeDialog?.open && activeDialog.isConnected) return;

  const lifetime = new AbortController();
  const host = document.createElement('div');
  host.className = 'tcl-settings-host tcl-owned';
  if (document.documentElement.classList.contains('tw-root--theme-dark')) host.dataset.theme = 'dark';
  if (document.documentElement.classList.contains('tw-root--theme-light')) host.dataset.theme = 'light';
  const shadow = host.attachShadow({ mode: 'closed' });
  shadow.adoptedStyleSheets = [settingsStyles()];

  const dialog = document.createElement('dialog');
  dialog.setAttribute('aria-labelledby', 'settings-title');
  const panel = createSettingsPanel();
  const close = document.createElement('button');
  close.type = 'button';
  close.className = 'settings-close';
  close.setAttribute('aria-label', 'Закрыть настройки');
  close.autofocus = true;
  close.textContent = '×';
  panel.querySelector('header')!.append(close);
  dialog.append(panel);
  shadow.append(dialog);

  function dismiss(): void {
    if (shadow.activeElement instanceof HTMLElement) shadow.activeElement.blur();
    dialog.close();
  }

  close.addEventListener('click', dismiss);
  dialog.addEventListener('cancel', event => {
    event.preventDefault();
    dismiss();
  });
  dialog.addEventListener('click', event => {
    if (event.target !== dialog) return;
    const bounds = dialog.getBoundingClientRect();
    if (event.clientX < bounds.left || event.clientX > bounds.right
      || event.clientY < bounds.top || event.clientY > bounds.bottom) dismiss();
  });
  dialog.addEventListener('close', () => {
    lifetime.abort();
    host.remove();
    if (activeDialog === dialog) activeDialog = undefined;
    if (opener.isConnected) opener.focus({ preventScroll: true });
  }, { once: true });

  document.body.append(host);
  try {
    dialog.showModal();
    activeDialog = dialog;
    mountSettingsPanel(panel, lifetime.signal);
  } catch (error) {
    lifetime.abort();
    host.remove();
    if (activeDialog === dialog) activeDialog = undefined;
    throw error;
  }
}
