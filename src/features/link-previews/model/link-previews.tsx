import { flushSync } from 'react-dom';
import { createRoot } from 'react-dom/client';
import type { Root } from 'react-dom/client';
import type { LocaleStore, MessageKey } from '@/shared/i18n';
import { I18nProvider } from '@/shared/ui/i18n';
import { changePreviewSite } from '@/entities/preview-site';
import type { PreviewSitePurpose } from '@/entities/preview-site';
import { LinkPreviewView } from '../ui/link-preview-view';
import type { PreviewAction, PreviewPhase, PreviewSize } from '../ui/link-preview-view';
import { fetchPreviewImage, hasPreviewHeaders } from '../api/preview-image';
import { maxPreviewPixels } from '../api/raster-budget';
import { runPreviewTask } from './preview-queue';
import { watchPreviewZone } from './preview-zone';
import type { PreviewZone } from './preview-zone';

const timeoutMs = 8_000;

type PreviewRequest = 'headers' | 'image';
type PreviewTask = PreviewRequest | 'offer';
type LoadTrigger = 'visibility' | 'selection';

interface PreviewSource {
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
  // The size of an image that was shown before it scrolled away.
  readonly size?: PreviewSize;
  deadline?: number;
  decoding?: { decoder: HTMLImageElement; objectUrl: string };
}

type PreviewResult = { kind: 'consent' } | { kind: 'ready'; objectUrl: string; size: PreviewSize };
// A parked preview released its image after scrolling away and keeps the image's space.
type ParkedPreview = { kind: 'parked'; size: PreviewSize };
type PreviewState =
  { kind: 'idle' } | LoadingPreview | PreviewResult | ParkedPreview | { kind: 'failed' };

function imageSize(state: PreviewState): PreviewSize | undefined {
  if (state.kind === 'ready' || state.kind === 'parked' || state.kind === 'loading') {
    return state.size;
  }
}

class LinkPreview {
  private readonly purpose: 'image' | 'link';
  private placement?: PreviewPlacement;
  private view?: { element: HTMLSpanElement; root: Root };
  private watching?: { target: Element; stop: () => void };
  private task?: PreviewTask;
  private state: PreviewState = { kind: 'idle' };
  private once = false;
  private saving?: 'pending' | 'unconfirmed';

  constructor(
    readonly source: PreviewSource,
    private readonly isAllowed: (purpose: PreviewSitePurpose, site: string) => boolean,
    private readonly locale: LocaleStore,
  ) {
    if (source.image) {
      this.purpose = 'image';
    } else {
      this.purpose = 'link';
    }
  }

  matches({ target, image }: PreviewSource): boolean {
    return this.source.target.href === target.href && this.source.image?.href === image?.href;
  }

  mount(placement: PreviewPlacement): void {
    this.placement = placement;
    this.sync();
  }

  sync(): void {
    if (!this.placement) {
      return;
    }

    const task = this.allowedTask();
    if (task !== this.task) {
      // The user's choice loads the image at once, even when its link has scrolled away.
      const isChosen = task === 'image' && (this.once || this.saving === 'pending');
      this.reset();
      this.task = task;
      if (isChosen) {
        this.saving = undefined;
        void this.load(task, 'selection');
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

  private readonly changeZone = (zone: PreviewZone): void => {
    const { state, task } = this;
    if (!this.placement?.anchor.isConnected || this.allowedTask() !== task) {
      return;
    }

    if (zone === 'away') {
      this.release();
      return;
    }
    if (state.kind === 'parked' && task === 'image') {
      void this.load(task, 'visibility', state.size);
      return;
    }
    if (state.kind !== 'idle' || !task) {
      return;
    }
    if (task === 'offer') {
      this.state = { kind: 'consent' };
      this.refresh();
    } else {
      void this.load(task, 'visibility');
    }
  };

  // Frees the image and cancels a pending request. The image's space stays reserved.
  private release(): void {
    const state = this.state;
    if (state.kind === 'ready') {
      URL.revokeObjectURL(state.objectUrl);
      this.state = { kind: 'parked', size: state.size };
    } else if (state.kind === 'loading') {
      this.reset();
      if (state.size) {
        this.state = { kind: 'parked', size: state.size };
      }
    } else {
      return;
    }
    this.refresh();
  }

  // Watching a new target reports its zone again. Pass nothing to stop.
  private watch(target?: Element): void {
    if (this.watching?.target === target) {
      return;
    }
    this.watching?.stop();
    this.watching = undefined;
    if (target) {
      this.watching = { target, stop: watchPreviewZone(target, this.changeZone) };
    }
  }

  private refresh(): void {
    const { state, placement } = this;
    if (!placement) {
      return;
    }
    const { anchor, changes, mode } = placement;
    const size = imageSize(state);
    const isSelectedLoading = state.kind === 'loading' && state.trigger === 'selection';
    // In these states, a zone change loads, restores, or releases the preview.
    const needsZone =
      state.kind === 'loading' || size !== undefined || (state.kind === 'idle' && !!this.task);
    if (!size && state.kind !== 'consent' && !isSelectedLoading) {
      const view = this.view;
      const hadFocus = view?.element.contains(document.activeElement);
      view?.root.render(null);
      view?.element.remove();
      changes.setHidden(anchor, false);
      if (hadFocus) {
        anchor.focus({ preventScroll: true });
      }
      if (needsZone) {
        this.watch(anchor);
      } else {
        this.watch();
      }
      return;
    }

    let phase: PreviewPhase = 'waiting';
    let imageUrl: string | undefined;
    let statusKey: MessageKey | undefined;
    if (state.kind === 'ready') {
      imageUrl = state.objectUrl;
    }
    if (size) {
      phase = 'ready';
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
    const replacesSource = mode === 'preview' && size !== undefined;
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
          imageSize={size}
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
    if (needsZone) {
      this.watch(element);
    } else {
      this.watch();
    }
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

  private async load(
    request: PreviewRequest,
    trigger: LoadTrigger,
    size?: PreviewSize,
  ): Promise<void> {
    const pending: LoadingPreview = {
      kind: 'loading',
      controller: new AbortController(),
      trigger,
      size,
    };
    this.state = pending;
    const fail = () => {
      if (this.state !== pending) return;
      this.reset();
      this.state = { kind: 'failed' };
      this.refresh();
    };
    // The time limit starts with the request, not with the wait for a free slot.
    const read = () => {
      pending.deadline = window.setTimeout(fail, timeoutMs);
      return this.readPreview(request, pending);
    };
    try {
      const isUrgent = trigger === 'selection';
      const result = await runPreviewTask(pending.controller.signal, read, isUrgent);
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
        this.refresh();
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
    const size = { width: decoder.naturalWidth, height: decoder.naturalHeight };
    const pixels = size.width * size.height;
    if (pixels === 0 || pixels > maxPreviewPixels) {
      return;
    }
    decoder.removeAttribute('src');
    return { kind: 'ready', objectUrl, size };
  }

  // Stops watching the zone too, so the next watch reports the current zone again.
  private reset(): void {
    this.watch();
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
  ) {}

  add(source: PreviewSource, placement: PreviewPlacement): void {
    // Twitch can replace a message's anchors. Match its URLs in message order.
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
