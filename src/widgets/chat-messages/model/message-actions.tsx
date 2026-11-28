import { createRoot } from 'react-dom/client';
import { getCurrentLocale } from '@/shared/i18n';
import { CopyButton } from '../ui/copy-button';
import { GifToggle } from '../ui/gif-toggle';
import type { MessageChanges } from './message-content';

export function addCopyButton(row: HTMLElement, text: string, changes: MessageChanges): void {
  const action = changes.mark(document.createElement('span'));
  action.classList.add('tcl-copy-action');
  const root = createRoot(action);
  changes.onClear(() => root.unmount());
  changes.localize(() => {
    const { language, message } = getCurrentLocale();
    action.lang = language;
    root.render(<CopyButton text={text} message={message} />);
  });

  const nativeActions = row.querySelector(
    ':scope > * > .chat-line__message-container + .chat-line__icons',
  );
  if (nativeActions) nativeActions.prepend(action);
  else row.append(action);
}

export function addGifToggle(image: HTMLImageElement, changes: MessageChanges): void {
  const host = document.createElement('span');
  const root = createRoot(host);
  const onToggle = (expanded: boolean) => changes.setHidden(image, !expanded);
  changes.onClear(() => root.unmount());
  changes.localize(() => {
    const { language, message } = getCurrentLocale();
    let lang: string | undefined;
    let label = image.alt;
    if (!label) {
      lang = language;
      label = message('chatShowGif');
    }
    root.render(<GifToggle label={label} lang={lang} onToggle={onToggle} />);
  });
  changes.setHidden(image, true);
  changes.insertAfter(image.closest('a, button') ?? image, host);
}
