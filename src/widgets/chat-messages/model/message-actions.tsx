import { createRoot } from 'react-dom/client';
import type { Root } from 'react-dom/client';
import type { LocaleStore } from '@/shared/i18n';
import { I18nProvider } from '@/shared/ui/i18n';
import { GifToggle } from '../ui/gif-toggle';
import type { MessageChanges } from './message-content';

interface GifAction {
  host: HTMLElement;
  root: Root;
  src: string;
  srcset: string;
  expanded: boolean;
}

export class GifToggles {
  // Each image keeps one action so toggle callbacks see source changes immediately.
  // React receives the expanded flag by value, and removing the image unmounts its root.
  private readonly actions = new Map<HTMLImageElement, GifAction>();

  constructor(
    private readonly changes: MessageChanges,
    private readonly locale: LocaleStore,
  ) {}

  has(image: HTMLImageElement): boolean {
    return this.actions.has(image);
  }

  update(images: ReadonlySet<HTMLImageElement>): void {
    for (const [image, action] of this.actions) {
      if (!images.has(image)) {
        this.changes.setHidden(image, false);
        action.root.unmount();
        action.host.remove();
        this.actions.delete(image);
      }
    }

    for (const image of images) {
      let action = this.actions.get(image);
      const { src, srcset } = image;
      if (!action) {
        const host = document.createElement('span');
        host.className = 'tcl-owned';
        action = { host, root: createRoot(host), src, srcset, expanded: false };
        this.actions.set(image, action);
      } else if (action.src !== src || action.srcset !== srcset) {
        action.src = src;
        action.srcset = srcset;
        action.expanded = false;
      }
      const anchor = image.closest('a, button') ?? image;
      if (anchor.nextSibling !== action.host) {
        anchor.after(action.host);
      }
      this.render(image, action);
    }
  }

  clear(): void {
    this.update(new Set());
  }

  private render(image: HTMLImageElement, action: GifAction): void {
    const onToggle = () => {
      action.expanded = !action.expanded;
      this.render(image, action);
    };
    this.changes.setHidden(image, !action.expanded);
    action.root.render(
      <I18nProvider store={this.locale}>
        <GifToggle description={image.alt} expanded={action.expanded} onToggle={onToggle} />
      </I18nProvider>,
    );
  }
}
