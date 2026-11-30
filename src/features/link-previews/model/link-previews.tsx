import { flushSync } from 'react-dom';
import { createRoot } from 'react-dom/client';
import type { Root } from 'react-dom/client';
import type { LocaleStore, MessageKey } from '@/shared/i18n';
import { I18nProvider } from '@/shared/ui/i18n';
import { changePreviewSite } from '@/entities/preview-site';
import type { PreviewSitePurpose } from '@/entities/preview-site';
import { LinkPreviewView } from '../ui/link-preview-view';
import type { PreviewAction, PreviewPhase } from '../ui/link-preview-view';
import { fetchPreviewImage, hasPreviewHeaders } from '../api/preview-image';
import { maxPreviewPixels } from '../api/raster-budget';

const timeoutMs = 8_000;

type PreviewRequest = 'headers' | 'image';
type PreviewTask = PreviewRequest | 'offer';
type LoadTrigger = 'visibility' | 'selection';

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
  readonly trigger: LoadTrigger;
  deadline?: number;
  decoding?: { decoder: HTMLImageElement; objectUrl: string };
}

type PreviewResult = { kind: 'consent' } | { kind: 'ready'; objectUrl: string };
type PreviewState = { kind: 'idle' } | LoadingPreview | PreviewResult | { kind: 'failed' };

class LinkPreview {
  private readonly purpose: 'image' | 'link';
  private placement?: PreviewPlacement;
  private view?: { element: HTMLSpanElement; root: Root };
  private observer?: IntersectionObserver;
  private task?: PreviewTask;
  private state: PreviewState = { kind: 'idle' };
  private once = false;
  private saving?: 'pending' | 'unconfirmed';

  constructor(
    readonly source: PreviewSource,
    private readonly isAllowed: (purpose: PreviewSitePurpose, site: string) => boolean,
    private readonly locale: LocaleStore,
    private readonly offerOnce: (site: string) => boolean,
  ) {
    if (source.image) {
      this.purpose = 'image';
    } else {
      this.purpose = 'link';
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
    if (this.placement?.anchor !== placement.anchor) {
      this.observer?.disconnect();
      this.observer = undefined;
    }
    this.placement = placement;
    this.sync();
  }

  sync(): void {
    const placement = this.placement;
    if (!placement) {
      return;
    }

    const task = this.allowedTask();
    if (task !== this.task) {
      this.reset();
      this.task = task;
    }
    if (task && !this.observer && this.state.kind === 'idle') {
      if (task === 'image' && (this.once || this.saving === 'pending')) {
        this.saving = undefined;
        void this.load(task, 'selection');
      } else {
        this.observeVisibility(placement.anchor, task);
      }
    }
    this.refresh();
  }

  dispose(): void {
    this.placement = undefined;
    this.reset();
    this.view?.root.unmount();
    this.view?.element.remove();
  }

  private get requestUrl(): URL {
    return this.source.image ?? this.source.target;
  }

  private allowedTask(): PreviewTask | undefined {
    const origin = this.requestUrl.origin;
    if (this.once || this.isAllowed(this.purpose, origin)) {
      return 'image';
    }
    if (this.isAllowed('headers', origin)) {
      return 'headers';
    }
    if (this.source.image) {
      return 'offer';
    }
  }

  private observeVisibility(anchor: HTMLAnchorElement, task: PreviewTask): void {
    const observer = new IntersectionObserver((entries) => {
      if (this.observer !== observer || !anchor.isConnected) {
        return;
      }
      const isVisible = entries.some((entry) => entry.isIntersecting);
      if (!isVisible || this.allowedTask() !== task) {
        return;
      }

      observer.disconnect();
      this.observer = undefined;
      if (task === 'offer') {
        if (this.offerOnce(this.requestUrl.origin)) {
          this.state = { kind: 'consent' };
        } else {
          this.state = { kind: 'failed' };
        }
        this.refresh();
      } else {
        void this.load(task, 'visibility');
      }
    });
    this.observer = observer;
    observer.observe(anchor);
  }

  private refresh(): void {
    const { state, placement } = this;
    if (!placement) {
      return;
    }
    const { anchor, changes, mode } = placement;
    const isSelectedLoading = state.kind === 'loading' && state.trigger === 'selection';
    if (state.kind !== 'ready' && state.kind !== 'consent' && !isSelectedLoading) {
      const view = this.view;
      const hadFocus = view?.element.contains(document.activeElement);
      view?.root.render(null);
      view?.element.remove();
      changes.setHidden(anchor, false);
      if (hadFocus) {
        anchor.focus();
      }
      return;
    }

    let phase: PreviewPhase = 'waiting';
    let imageUrl: string | undefined;
    let statusKey: MessageKey | undefined;
    if (state.kind === 'ready') {
      phase = 'ready';
      imageUrl = state.objectUrl;
    } else if (isSelectedLoading) {
      phase = 'loading';
    } else if (this.saving === 'pending') {
      phase = 'saving';
    }
    if (this.saving === 'unconfirmed' && phase === 'waiting') {
      statusKey = 'previewSaveUnconfirmed';
    }

    if (!this.view) {
      const element = document.createElement('span');
      element.className = 'tcl-preview';
      this.view = { element, root: createRoot(element) };
    }
    const { element, root } = this.view;
    if (element.previousSibling !== anchor) {
      changes.insertAfter(anchor, element);
    }
    const replacesSource = mode === 'preview' && state.kind === 'ready';
    const content = (
      <I18nProvider store={this.locale} languageRoot={element}>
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
        />
      </I18nProvider>
    );

    const shouldMoveFocus =
      state.kind === 'ready' &&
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

  private readonly choose = (action: PreviewAction, event: MouseEvent): void => {
    const placement = this.placement;
    if (!event.isTrusted || !placement?.anchor.isConnected) {
      return;
    }
    if (
      this.saving === 'pending' ||
      this.state.kind !== 'consent' ||
      this.allowedTask() === 'image'
    ) {
      return;
    }
    if (action === 'once') {
      this.once = true;
      this.sync();
    } else {
      void this.remember();
    }
  };

  private async remember(): Promise<void> {
    this.saving = 'pending';
    this.sync();
    try {
      await changePreviewSite({
        action: 'allow',
        purpose: this.purpose,
        site: this.requestUrl.origin,
      });
    } catch {
      if (this.saving === 'pending') {
        this.saving = 'unconfirmed';
      }
    }
    this.sync();
  }

  private async load(request: PreviewRequest, trigger: LoadTrigger): Promise<void> {
    const pending: LoadingPreview = { kind: 'loading', controller: new AbortController(), trigger };
    this.state = pending;
    const fail = () => {
      if (this.state !== pending) return;
      this.reset();
      this.state = { kind: 'failed' };
      this.refresh();
    };
    pending.deadline = window.setTimeout(fail, timeoutMs);
    try {
      const result = await this.readPreview(request, pending);
      if (this.state !== pending) {
        return;
      }
      if (!result) {
        fail();
        return;
      }
      const stillAllowed = this.allowedTask() === request;
      if (!stillAllowed || !this.placement?.anchor.isConnected) {
        this.reset();
        return;
      }
      this.state = result;
      this.refresh();
    } catch {
      fail();
    } finally {
      window.clearTimeout(pending.deadline);
    }
  }

  private async readPreview(
    request: PreviewRequest,
    pending: LoadingPreview,
  ): Promise<PreviewResult | undefined> {
    const { signal } = pending.controller;
    if (request === 'headers') {
      if (await hasPreviewHeaders(this.requestUrl, signal)) {
        return { kind: 'consent' };
      }
      return;
    }

    const blob = await fetchPreviewImage(this.requestUrl, signal);
    if (this.state !== pending) {
      return;
    }
    const decoder = new Image();
    const objectUrl = URL.createObjectURL(blob);
    pending.decoding = { decoder, objectUrl };
    decoder.src = objectUrl;
    await decoder.decode();
    const pixels = decoder.naturalWidth * decoder.naturalHeight;
    if (pixels === 0 || pixels > maxPreviewPixels) {
      return;
    }
    decoder.removeAttribute('src');
    return { kind: 'ready', objectUrl };
  }

  private reset(): void {
    this.observer?.disconnect();
    this.observer = undefined;
    const state = this.state;
    this.state = { kind: 'idle' };
    if (state.kind === 'loading') {
      window.clearTimeout(state.deadline);
      state.controller.abort();
      if (state.decoding) {
        state.decoding.decoder.removeAttribute('src');
        URL.revokeObjectURL(state.decoding.objectUrl);
      }
    } else if (state.kind === 'ready') {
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
    private readonly offerOnce: (site: string) => boolean = () => false,
  ) {}

  add(source: PreviewSource, placement: PreviewPlacement): void {
    const existing = this.previous.find(
      (preview) => !this.current.has(preview) && preview.matches(source),
    );
    const preview =
      existing ?? new LinkPreview(source, this.isAllowed, this.locale, this.offerOnce);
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
