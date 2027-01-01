import panelStyles from '../../../../extension/options.css';
import uiStyles from '../../../../extension/ui.css';
import type { LocaleStore } from '@/shared/i18n';
import type { ChatPauseControl } from '../model/chat-pause';
import { mountSettingsPanel } from '../model/settings-panel';

let activeDialog: { dialog: HTMLDialogElement; cleanup: () => void } | undefined;
let sheet: CSSStyleSheet | undefined;

function settingsStyles(): CSSStyleSheet {
  if (!sheet) {
    sheet = new CSSStyleSheet();
    sheet.replaceSync(uiStyles + '\n' + panelStyles);
  }
  return sheet;
}

export function openSettingsDialog(
  opener: HTMLElement,
  locale: LocaleStore,
  pause: ChatPauseControl,
): void {
  if (activeDialog?.dialog.open && activeDialog.dialog.isConnected) {
    return;
  }
  activeDialog?.cleanup();

  const lifetime = new AbortController();
  const host = document.createElement('div');
  // Twitch can detach the shadow host without dispatching the dialog's close event.
  const observer = new MutationObserver(() => {
    if (!host.isConnected) {
      cleanup();
    }
  });
  host.className = 'tcl-settings-host tcl-owned';
  if (document.documentElement.classList.contains('tw-root--theme-dark')) {
    host.dataset.theme = 'dark';
  }
  if (document.documentElement.classList.contains('tw-root--theme-light')) {
    host.dataset.theme = 'light';
  }
  const shadow = host.attachShadow({ mode: 'closed' });
  shadow.adoptedStyleSheets = [settingsStyles()];

  // Twitch sees the closed shadow host as the target of composed keyboard events.
  for (const type of ['keydown', 'keypress', 'keyup']) {
    shadow.addEventListener(type, (event) => event.stopPropagation(), { signal: lifetime.signal });
  }

  const dialog = document.createElement('dialog');
  dialog.setAttribute('aria-labelledby', 'settings-title');
  dialog.addEventListener('cancel', onCancel, { signal: lifetime.signal });
  // Chrome 148 can close a light-dismiss dialog before dispatching a tap's click.
  dialog.addEventListener('click', onBackdropClick, { signal: lifetime.signal });
  dialog.addEventListener('close', onClose, { signal: lifetime.signal });
  shadow.append(dialog);

  function dismiss(): void {
    if (shadow.activeElement instanceof HTMLElement) {
      shadow.activeElement.blur();
    }
    dialog.close();
  }

  function onCancel(event: Event): void {
    event.preventDefault();
    dismiss();
  }

  function onBackdropClick(event: MouseEvent): void {
    if (event.target !== dialog) {
      return;
    }
    const bounds = dialog.getBoundingClientRect();
    const isOutsideDialog =
      event.clientX < bounds.left ||
      event.clientX > bounds.right ||
      event.clientY < bounds.top ||
      event.clientY > bounds.bottom;
    if (isOutsideDialog) {
      dismiss();
    }
  }

  function cleanup(): void {
    if (lifetime.signal.aborted) {
      return;
    }
    observer.disconnect();
    lifetime.abort();
    host.remove();
    if (activeDialog?.dialog === dialog) {
      activeDialog = undefined;
    }
  }

  function onClose(): void {
    cleanup();
    if (opener.isConnected) {
      opener.focus({ preventScroll: true });
    }
  }

  try {
    mountSettingsPanel(dialog, {
      locale,
      signal: lifetime.signal,
      dismiss,
      pause,
    });
    document.body.append(host);
    observer.observe(document.body, { childList: true });
    dialog.showModal();
    dialog.querySelector<HTMLElement>('.settings-close')?.focus();
    activeDialog = { dialog, cleanup };
  } catch (error) {
    pause.restoreMenu();
    cleanup();
    throw error;
  }
}
