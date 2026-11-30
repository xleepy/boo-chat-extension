import { flushSync } from 'react-dom';
import { createRoot } from 'react-dom/client';
import type { LocaleStore, MessageKey } from '@/shared/i18n';
import { I18nProvider } from '@/shared/ui/i18n';
import { changePreviewSite } from '@/entities/preview-site';
import type { PreviewSitePurpose } from '@/entities/preview-site';
import { LinkPreviewView } from '../ui/link-preview-view';
import type { PreviewAction, PreviewPhase } from '../ui/link-preview-view';
import { fetchPreviewImage } from '../api/preview-image';
import { maxPreviewPixels } from '../api/raster-budget';

const timeoutMs = 8_000;

const notices = {
  shownOnce: 'previewShownOnce',
  remembered: 'previewSiteRemembered',
  saveUnconfirmed: 'previewSaveUnconfirmed',
} as const;

type PreviewNotice = keyof typeof notices;

interface PreviewSource {
  readonly node: HTMLElement;
  readonly target: URL;
  // When the image URL is unknown, check the link target itself.
  readonly image?: URL;
}

interface PreviewPlacement {
  readonly anchor: HTMLAnchorElement;
  readonly mode: 'both' | 'preview';
  readonly changes: {
    insertAfter(source: Node, preview: HTMLElement): void;
    setHidden(source: Element, hidden: boolean): void;
  };
}

interface LoadingPreview {
  readonly kind: 'loading';
  readonly controller: AbortController;
  deadline?: number;
  objectUrl?: string;
}

type PreviewState =
  { kind: 'idle' } | LoadingPreview | { kind: 'ready'; objectUrl: string } | { kind: 'failed' };

class LinkPreview {
  private readonly element = document.createElement('span');
  private readonly root = createRoot(this.element);
  private readonly decoder = new Image();
  private readonly purpose: PreviewSitePurpose;
  private placement?: PreviewPlacement;
  private observer?: IntersectionObserver;
  private touchHint?: HTMLButtonElement;
  private state: PreviewState = { kind: 'idle' };
  private once = false;
  private saving = false;
  private notice?: PreviewNotice;

  constructor(
    readonly source: PreviewSource,
    private readonly isAllowed: (purpose: PreviewSitePurpose, site: string) => boolean,
    private readonly locale: LocaleStore,
  ) {
    this.element.className = 'tcl-preview';
    if (source.image) {
      this.purpose = 'image';
    } else {
      this.purpose = 'link';
      this.element.classList.add('tcl-preview-check');
    }
  }

  matches({ node, target, image }: PreviewSource): boolean {
    return (
      this.source.node === node &&
      this.source.target.href === target.href &&
      this.source.image?.href === image?.href
    );
  }

  mount(placement: PreviewPlacement): void {
    const anchorChanged = this.placement?.anchor !== placement.anchor;
    if (this.purpose === 'link' && anchorChanged) {
      this.observer?.disconnect();
      this.observer = undefined;
    }
    this.placement = placement;
    placement.changes.insertAfter(placement.anchor, this.element);
    this.sync();
  }

  sync(): void {
    const placement = this.placement;
    if (!placement) {
      return;
    }

    const hasStartedPreview = this.observer !== undefined || this.state.kind !== 'idle';
    if (!this.canLoad()) {
      if (hasStartedPreview) {
        this.reset();
        this.notice = undefined;
      }
    } else if (!hasStartedPreview) {
      let visibilityTarget: HTMLElement = this.element;
      if (this.purpose === 'link') {
        visibilityTarget = placement.anchor;
      }
      this.observeVisibility(visibilityTarget);
    }

    this.refresh();
  }

  dispose(): void {
    this.placement = undefined;
    this.reset();
    this.root.unmount();
    this.element.remove();
  }

  private get requestUrl(): URL {
    return this.source.image ?? this.source.target;
  }

  private canLoad(): boolean {
    if (!this.placement) {
      return false;
    }
    if (this.once) {
      return true;
    }
    return this.isAllowed(this.purpose, this.requestUrl.origin);
  }

  private observeVisibility(target: HTMLElement): void {
    const observer = new IntersectionObserver((entries) => {
      if (this.observer !== observer || !this.element.isConnected) {
        return;
      }
      const isVisible = entries.some((entry) => entry.isIntersecting);
      if (!isVisible || !this.canLoad()) {
        return;
      }

      observer.disconnect();
      this.observer = undefined;
      void this.load();
    });
    this.observer = observer;
    observer.observe(target);
  }

  private get phase(): PreviewPhase {
    if (this.state.kind !== 'idle') {
      return this.state.kind;
    }
    if (this.observer || this.saving) {
      return 'loading';
    }
    return 'waiting';
  }

  private statusKey(phase: PreviewPhase): MessageKey | undefined {
    if (phase === 'loading') {
      if (this.saving && !this.canLoad()) {
        return 'previewSaving';
      }
      return 'previewLoading';
    }
    if (phase === 'failed') {
      if (this.notice === 'remembered') {
        return 'previewRememberedButUnavailable';
      }
      return 'previewUnavailable';
    }
    if (this.notice) {
      return notices[this.notice];
    }
  }

  private refresh(): void {
    const phase = this.phase;
    const { state, placement } = this;
    const replacesSource = placement?.mode === 'preview' && state.kind === 'ready';
    const checksSilently = this.purpose === 'link' && !this.notice && !this.saving;
    const shouldHidePreview = checksSilently && (phase === 'loading' || phase === 'failed');
    this.element.dataset.tclPhase = phase;
    this.element.hidden = shouldHidePreview;
    if (shouldHidePreview) {
      this.root.render(null);
      if (placement) {
        placement.changes.setHidden(placement.anchor, false);
      }
      return;
    }

    let imageUrl: string | undefined;
    if (state.kind === 'ready') {
      imageUrl = state.objectUrl;
    }
    const statusKey = this.statusKey(phase);
    const view = (
      <I18nProvider store={this.locale} languageRoot={this.element}>
        <LinkPreviewView
          phase={phase}
          purpose={this.purpose}
          statusKey={statusKey}
          href={this.source.target.href}
          targetHost={this.source.target.host}
          requestHost={this.requestUrl.host}
          imageUrl={imageUrl}
          showDestination={replacesSource}
          onChoose={this.choose}
          onClearTouch={this.clearTouchHint}
        />
      </I18nProvider>
    );

    const shouldMoveFocus = replacesSource && document.activeElement === placement.anchor;
    if (shouldMoveFocus) {
      flushSync(() => this.root.render(view));
      this.element
        .querySelector<HTMLElement>('.tcl-preview-destination')
        ?.focus({ preventScroll: true });
    } else {
      this.root.render(view);
    }
    if (placement) {
      const { anchor, changes } = placement;
      changes.setHidden(anchor, replacesSource);
    }
  }

  private readonly clearTouchHint = (button?: HTMLButtonElement): void => {
    if (button && this.touchHint !== button) {
      return;
    }
    this.touchHint?.removeAttribute('data-tcl-touch-hint');
    this.touchHint = undefined;
  };

  private readonly choose = (
    action: PreviewAction,
    button: HTMLButtonElement,
    event: MouseEvent,
  ): void => {
    const placement = this.placement;
    if (!event.isTrusted || !placement || !this.element.isConnected) {
      return;
    }
    if (this.saving || this.canLoad()) {
      return;
    }

    const isTouchClick = event instanceof PointerEvent && event.pointerType === 'touch';
    const shouldShowTouchHint =
      this.purpose === 'image' && isTouchClick && this.touchHint !== button;
    if (shouldShowTouchHint) {
      this.clearTouchHint();
      this.touchHint = button;
      button.setAttribute('data-tcl-touch-hint', '');
      return;
    }
    this.clearTouchHint();
    if (event.detail === 0) {
      placement.anchor.focus({ preventScroll: true });
    }
    if (action === 'once') {
      this.once = true;
      this.notice = 'shownOnce';
      this.sync();
    } else {
      void this.remember();
    }
  };

  private async remember(): Promise<void> {
    this.saving = true;
    this.sync();
    try {
      await changePreviewSite({
        action: 'allow',
        purpose: this.purpose,
        site: this.requestUrl.origin,
      });
      this.notice = 'remembered';
    } catch {
      this.notice = 'saveUnconfirmed';
    } finally {
      this.saving = false;
    }
    this.sync();
  }

  private async load(): Promise<void> {
    const pending: LoadingPreview = { kind: 'loading', controller: new AbortController() };
    this.state = pending;
    const fail = () => {
      if (this.state !== pending) return;
      this.reset();
      this.state = { kind: 'failed' };
      this.refresh();
    };
    pending.deadline = window.setTimeout(fail, timeoutMs);
    try {
      const blob = await fetchPreviewImage(this.requestUrl, pending.controller.signal);
      if (this.state !== pending) return;

      const objectUrl = URL.createObjectURL(blob);
      pending.objectUrl = objectUrl;
      this.decoder.src = objectUrl;
      await this.decoder.decode();
      if (this.state !== pending) return;

      if (!this.canLoad() || !this.element.isConnected) {
        this.reset();
        return;
      }
      const pixels = this.decoder.naturalWidth * this.decoder.naturalHeight;
      if (pixels === 0 || pixels > maxPreviewPixels) {
        fail();
        return;
      }
      this.decoder.removeAttribute('src');
      this.state = { kind: 'ready', objectUrl };
      this.refresh();
    } catch {
      fail();
    } finally {
      window.clearTimeout(pending.deadline);
    }
  }

  private reset(): void {
    this.observer?.disconnect();
    this.observer = undefined;
    this.clearTouchHint();
    const state = this.state;
    this.state = { kind: 'idle' };
    if (state.kind === 'loading') {
      window.clearTimeout(state.deadline);
      state.controller.abort();
    }
    if ((state.kind === 'ready' || state.kind === 'loading') && state.objectUrl) {
      this.decoder.removeAttribute('src');
      URL.revokeObjectURL(state.objectUrl);
    }
  }
}

export class MessagePreviews {
  private previous: LinkPreview[] = [];
  private readonly current = new Set<LinkPreview>();

  constructor(
    private readonly isAllowed: (purpose: PreviewSitePurpose, site: string) => boolean,
    private readonly locale: LocaleStore,
  ) {}

  add(source: PreviewSource, placement: PreviewPlacement): void {
    const existing = this.previous.find(
      (preview) => !this.current.has(preview) && preview.matches(source),
    );
    const preview = existing ?? new LinkPreview(source, this.isAllowed, this.locale);
    this.current.add(preview);
    preview.mount(placement);
  }

  finish(): void {
    for (const preview of this.previous) {
      if (!this.current.has(preview)) {
        preview.dispose();
      }
    }
    this.previous = [...this.current];
    this.current.clear();
  }

  sync(): void {
    for (const preview of this.previous) {
      preview.sync();
    }
  }

  clear(): void {
    this.current.clear();
    this.finish();
  }
}
