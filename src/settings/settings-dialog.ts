import { interfaceLanguage } from '../shared/i18n';
import { html, render } from 'lit';
import styles from '../../extension/options.css';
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
  host.lang = interfaceLanguage;
  if (document.documentElement.classList.contains('tw-root--theme-dark')) host.dataset.theme = 'dark';
  if (document.documentElement.classList.contains('tw-root--theme-light')) host.dataset.theme = 'light';
  const shadow = host.attachShadow({ mode: 'closed' });
  shadow.adoptedStyleSheets = [settingsStyles()];

  render(html`
    <dialog aria-labelledby="settings-title" @cancel=${onCancel} @click=${onClick} @close=${onClose}></dialog>
  `, shadow);
  const dialog = shadow.querySelector('dialog')!;

  function dismiss(): void {
    if (shadow.activeElement instanceof HTMLElement) shadow.activeElement.blur();
    dialog.close();
  }

  function onCancel(event: Event): void {
    event.preventDefault();
    dismiss();
  }

  function onClick(event: MouseEvent): void {
    if (event.target !== dialog) return;
    const bounds = dialog.getBoundingClientRect();
    if (event.clientX < bounds.left || event.clientX > bounds.right
      || event.clientY < bounds.top || event.clientY > bounds.bottom) dismiss();
  }

  function cleanup(): void {
    lifetime.abort();
    host.remove();
    if (activeDialog === dialog) activeDialog = undefined;
  }

  function onClose(): void {
    cleanup();
    if (opener.isConnected) opener.focus({ preventScroll: true });
  }

  try {
    mountSettingsPanel(dialog, { signal: lifetime.signal, dismiss });
    document.body.append(host);
    dialog.showModal();
    activeDialog = dialog;
  } catch (error) {
    cleanup();
    throw error;
  }
}
