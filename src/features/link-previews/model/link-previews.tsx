import { flushSync } from 'react-dom';
import { createRoot } from 'react-dom/client';
import type { Root } from 'react-dom/client';
import type { LocaleStore, MessageKey } from '@/shared/i18n';
import { I18nProvider } from '@/shared/ui/i18n';
import {
  backgroundPreviewTarget,
  fetchBackgroundPreview,
  fetchPreviewImage,
  hasPreviewHeaders,
  maxPreviewPixels,
  requestBackgroundPreviewAccess,
  runPreviewTask,
} from '@/entities/preview-image';
import { changePreviewSite } from '@/entities/preview-site';
import type { PreviewSitePurpose } from '@/entities/preview-site';
import { LinkPreviewView } from '../ui/link-preview-view';
import type { PreviewAction, PreviewPhase, PreviewSize } from '../ui/link-preview-view';
import { watchPreviewZone } from './preview-zone';
import type { PreviewZone } from './preview-zone';

const timeoutMs = 8_000;

type PreviewRequest = 'headers' | 'image' | 'background-image';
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
  deadline?: number;
  decoding?: { decoder: HTMLImageElement; objectUrl: string };
}

type PreviewResult = { kind: 'consent' } | { kind: 'ready'; objectUrl: string; size: PreviewSize };
type PreviewState = { kind: 'idle' } | LoadingPreview | PreviewResult | { kind: 'failed' };

function shouldDownloadImage(task: PreviewTask | undefined): task is 'image' | 'background-image' {
  return task === 'image' || task === 'background-image';
}

class LinkPreview {
  private readonly purpose: 'image' | 'link';
  private readonly backgroundUrl?: URL;
  private placement?: PreviewPlacement;
  private view?: { element: HTMLSpanElement; root: Root };
  private watching?: { target: Element; stop: () => void };
  private task?: PreviewTask;
  private state: PreviewState = { kind: 'idle' };
  // The size of the last shown image. A released preview keeps this space until the image returns.
  private size?: PreviewSize;
  private once?: 'image' | 'background-image';
  private observedBackgroundAccess = false;
  private access?: 'needed' | 'pending' | 'unavailable';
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
    this.backgroundUrl = backgroundPreviewTarget(this.requestUrl.href)?.url;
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

    const hasBackgroundAccess = this.isAllowed('background', this.requestUrl.origin);
    if (this.task === 'background-image' && this.observedBackgroundAccess && !hasBackgroundAccess) {
      // Revoking access cancels the worker request without retrying it from Twitch.
      this.once = undefined;
      this.access = 'needed';
    }
    this.observedBackgroundAccess = hasBackgroundAccess;

    const task = this.allowedTask();
    if (task !== this.task) {
      const keepReadyImage =
        this.task === 'image' && task === 'background-image' && this.state.kind === 'ready';
      const showAccess =
        task === 'offer' && this.access !== undefined && this.state.kind === 'loading';
      // The user's choice loads the image at once, even when its link has scrolled away.
      const isChosen =
        shouldDownloadImage(task) &&
        (this.once || this.saving === 'pending' || this.access === 'pending');
      if (!keepReadyImage) {
        this.reset();
        if (showAccess) {
          this.state = { kind: 'consent' };
        }
      }
      this.task = task;
      if (isChosen && !keepReadyImage) {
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

  private get needsSiteAccess(): boolean {
    return this.access !== undefined && !this.observedBackgroundAccess;
  }

  private allowedTask(): PreviewTask | undefined {
    const origin = this.requestUrl.origin;
    const useBackground =
      this.backgroundUrl !== undefined &&
      (this.once === 'background-image' || this.observedBackgroundAccess);
    if (this.access && !useBackground) {
      return 'offer';
    }
    if (this.once || this.isAllowed(this.purpose, origin)) {
      if (useBackground) {
        return 'background-image';
      }
      return 'image';
    }
    if (this.source.image && useBackground) {
      // The URL already identifies a raster image, even if the host omits the MIME header.
      return 'offer';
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
    const { kind } = this.state;
    if (kind !== 'ready' && kind !== 'loading') {
      return;
    }
    const size = this.size;
    this.reset();
    this.size = size;
    this.refresh();
  }

  // Watches `target` while a zone change can load, release, or restore the preview, and stops
  // otherwise. A new target reports its zone again. Pass nothing to stop.
  private watch(target?: Element): void {
    const { kind } = this.state;
    const needsZone =
      kind === 'loading' || kind === 'ready' || (kind === 'idle' && this.task !== undefined);
    let next: Element | undefined;
    if (needsZone) {
      next = target;
    }
    if (this.watching?.target === next) {
      return;
    }
    this.watching?.stop();
    this.watching = undefined;
    if (next) {
      this.watching = { target: next, stop: watchPreviewZone(next, this.changeZone) };
    }
  }

  private refresh(): void {
    const { state, placement } = this;
    if (!placement) {
      return;
    }
    const { anchor, changes, mode } = placement;
    const size = this.size;
    const isSelectedLoading = state.kind === 'loading' && state.trigger === 'selection';
    if (!size && state.kind !== 'consent' && !isSelectedLoading) {
      const view = this.view;
      const hadFocus = view?.element.contains(document.activeElement);
      view?.root.render(null);
      view?.element.remove();
      changes.setHidden(anchor, false);
      if (hadFocus) {
        anchor.focus({ preventScroll: true });
      }
      this.watch(anchor);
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
    } else if (this.access === 'pending') {
      phase = 'authorizing';
    } else if (this.saving === 'pending') {
      phase = 'saving';
    }
    if (phase === 'waiting') {
      if (this.needsSiteAccess && this.access === 'unavailable') {
        statusKey = 'previewAccessUnavailable';
      } else if (this.saving === 'unconfirmed') {
        statusKey = 'previewSaveUnconfirmed';
      }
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
          needsSiteAccess={this.needsSiteAccess}
          canRemember={!this.isAllowed(this.purpose, this.requestUrl.origin)}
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
    this.watch(element);
  }

  private readonly choose = (action: PreviewAction, event: MouseEvent): void => {
    const placement = this.placement;
    if (!event.isTrusted || !placement?.anchor.isConnected) {
      return;
    }
    if (
      this.saving === 'pending' ||
      this.access === 'pending' ||
      this.state.kind !== 'consent' ||
      shouldDownloadImage(this.allowedTask())
    ) {
      return;
    }
    if (this.needsSiteAccess) {
      if (action === 'access') {
        void this.requestAccess();
      }
    } else if (action === 'once') {
      this.once = 'image';
      this.sync();
    } else if (action === 'remember' && !this.isAllowed(this.purpose, this.requestUrl.origin)) {
      void this.remember();
    }
  };

  private async requestAccess(): Promise<void> {
    if (!this.backgroundUrl) {
      return;
    }
    this.access = 'pending';
    this.refresh();
    const allowed = await requestBackgroundPreviewAccess(this.backgroundUrl).catch(() => false);
    if (this.access !== 'pending') {
      return;
    }
    if (!this.placement?.anchor.isConnected) {
      this.access = 'needed';
      return;
    }
    if (!allowed) {
      this.access = 'unavailable';
      this.refresh();
      return;
    }
    this.access = undefined;
    // The worker can confirm access before the storage change reaches this row.
    this.once = 'background-image';
    this.sync();
  }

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
    // Image downloads wait for a free slot. The time limit starts with the request.
    const read = () => {
      pending.deadline = window.setTimeout(fail, timeoutMs);
      return this.readPreview(request, pending);
    };
    try {
      let result: PreviewResult | undefined;
      if (shouldDownloadImage(request)) {
        const isUrgent = trigger === 'selection';
        result = await runPreviewTask(pending.controller.signal, read, isUrgent);
      } else {
        result = await read();
      }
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
      if (result.kind === 'ready') {
        this.size = result.size;
      }
      this.state = result;
      this.refresh();
    } catch (error) {
      if (
        request === 'image' &&
        error instanceof TypeError &&
        this.backgroundUrl &&
        this.state === pending
      ) {
        this.access = 'needed';
        this.sync();
      } else {
        fail();
      }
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

    let blob: Blob;
    if (request === 'background-image') {
      blob = await fetchBackgroundPreview(this.requestUrl, signal);
    } else {
      blob = await fetchPreviewImage(this.requestUrl, signal);
    }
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

  // Cancels the preview and forgets the image size. Stops watching the zone too, so the next
  // watch reports the current zone again.
  private reset(): void {
    this.watch();
    this.size = undefined;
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
