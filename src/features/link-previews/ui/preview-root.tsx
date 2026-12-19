import { flushSync } from 'react-dom';
import { createRoot } from 'react-dom/client';
import type { Settings } from '@/entities/settings';
import type { LocaleStore } from '@/shared/i18n';
import { I18nProvider } from '@/shared/ui/i18n';
import type { PreviewSource } from '../model/preview-source';
import { LinkPreviewView } from './link-preview-view';
import type { ChoosePreview, PreviewDisplay } from './link-preview-view';

export interface PreviewPlacement {
  readonly anchor: HTMLAnchorElement;
  readonly mode: Settings['mediaMode'];
  readonly changes: {
    insertAfter(source: Node, preview: HTMLElement): void;
    setHidden(source: Element, hidden: boolean): void;
  };
}

export class PreviewRoot {
  readonly element = document.createElement('span');
  private readonly root = createRoot(this.element);

  constructor(
    private readonly source: PreviewSource,
    private readonly locale: LocaleStore,
    private readonly onChoose: ChoosePreview,
  ) {
    this.element.className = 'tcl-preview';
  }

  render({ anchor, changes, mode }: PreviewPlacement, display: PreviewDisplay): void {
    const { element, root } = this;
    if (element.previousSibling !== anchor) {
      changes.insertAfter(anchor, element);
    }
    const replacesSource = mode === 'preview' && display.phase === 'ready';
    const content = (
      <I18nProvider store={this.locale} languageRoot={element}>
        <LinkPreviewView
          source={this.source}
          display={display}
          showDestination={replacesSource}
          onChoose={this.onChoose}
        />
      </I18nProvider>
    );

    const hasImage = display.phase === 'ready' && display.imageUrl !== undefined;
    const shouldMoveFocus =
      hasImage &&
      (element.contains(document.activeElement) ||
        (replacesSource && document.activeElement === anchor));
    if (shouldMoveFocus) {
      flushSync(() => root.render(content));
      element.querySelector<HTMLElement>('.tcl-preview-link')?.focus({ preventScroll: true });
    } else {
      root.render(content);
    }
    changes.setHidden(anchor, replacesSource);
  }

  hide({ anchor, changes }: PreviewPlacement): void {
    const hadFocus = this.element.contains(document.activeElement);
    this.root.render(null);
    this.element.remove();
    changes.setHidden(anchor, false);
    if (hadFocus) {
      anchor.focus({ preventScroll: true });
    }
  }

  dispose(): void {
    this.root.unmount();
    this.element.remove();
  }
}
