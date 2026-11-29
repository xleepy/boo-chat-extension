import { createRoot } from 'react-dom/client';
import type { LocaleStore } from '@/shared/i18n';
import { I18nProvider } from '@/shared/ui/i18n';
import { GifToggle } from '../ui/gif-toggle';
import type { MessageChanges } from './message-content';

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
