import { createRoot } from 'react-dom/client';
import type { LocaleStore } from '@/shared/i18n';
import { I18nProvider } from '@/shared/ui/i18n';
import { CopyButton } from '../ui/copy-button';
import { GifToggle } from '../ui/gif-toggle';
import type { MessageChanges } from './message-content';

export function addCopyButton(
  row: HTMLElement,
  text: string,
  changes: MessageChanges,
  locale: LocaleStore,
): void {
  const action = changes.mark(document.createElement('span'));
  action.classList.add('tcl-copy-action');
  const root = createRoot(action);
  changes.onClear(() => root.unmount());
  root.render(
    <I18nProvider store={locale} languageRoot={action}>
      <CopyButton text={text} />
    </I18nProvider>,
  );

  const nativeActions = row.querySelector(
    ':scope > * > .chat-line__message-container + .chat-line__icons',
  );
  if (nativeActions) nativeActions.prepend(action);
  else row.append(action);
}

export function addGifToggle(
  image: HTMLImageElement,
  changes: MessageChanges,
  locale: LocaleStore,
): void {
  const host = document.createElement('span');
  const root = createRoot(host);
  const onToggle = (expanded: boolean) => changes.setHidden(image, !expanded);
  changes.onClear(() => root.unmount());
  root.render(
    <I18nProvider store={locale}>
      <GifToggle description={image.alt} onToggle={onToggle} />
    </I18nProvider>,
  );
  changes.setHidden(image, true);
  changes.insertAfter(image.closest('a, button') ?? image, host);
}
