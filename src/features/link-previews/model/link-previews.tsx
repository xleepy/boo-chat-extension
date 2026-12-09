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
import type { PreviewAction, PreviewContent, PreviewSize } from '../ui/link-preview-view';
import { watchPreviewZone } from './preview-zone';
import type { PreviewZone } from './preview-zone';

const timeoutMs = 8_000;

type PreviewRequest = 'headers' | 'image' | 'background-image';
type PreviewTask = PreviewRequest | 'offer' | 'offer-access';
type LoadTrigger = 'visibility' | 'selection';
type BackgroundAccess = 'idle' | 'needed' | 'requesting' | 'unavailable' | 'confirmed' | 'observed';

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
  private once = false;
  private backgroundAccess: BackgroundAccess = 'idle';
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

  sync(trigger?: 'selection'): void {
    if (!this.placement) {
      return;
    }

    const requestWasPending = this.backgroundAccess === 'requesting';
    this.syncBackgroundAccess();
    const selected =
      trigger === 'selection' || this.once || this.saving === 'pending' || requestWasPending;
    this.updateTask(this.allowedTask(), selected);
    this.refresh();
  }

  private syncBackgroundAccess(): void {
    if (!this.backgroundUrl) {
      return;
    }
    if (this.isAllowed('background', this.requestUrl.origin)) {
      this.backgroundAccess = 'observed';
      return;
    }
    if (this.backgroundAccess !== 'observed') {
      return;
    }
    this.backgroundAccess = 'idle';
    if (this.task === 'background-image') {
      // Revoking access cancels the worker request without retrying it from Twitch.
      this.once = false;
      this.backgroundAccess = 'needed';
    }
  }

  private updateTask(task: PreviewTask | undefined, selected: boolean): void {
    const previousTask = this.task;
    if (task === previousTask) {
      return;
    }
    this.task = task;
    const keepReadyImage =
      previousTask === 'image' && task === 'background-image' && this.state.kind === 'ready';
    if (keepReadyImage) {
      return;
    }
    const showAccess = task === 'offer-access' && this.state.kind === 'loading';
    this.reset();
    if (showAccess) {
      this.state = { kind: 'consent' };
    }
    if (!selected || !shouldDownloadImage(task)) {
      return;
    }
    // The user's choice loads the image at once, even when its link has scrolled away.
    this.saving = undefined;
    void this.load(task, 'selection');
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
    const access = this.backgroundAccess;
    if (access === 'needed' || access === 'requesting' || access === 'unavailable') {
      return 'offer-access';
    }
    const useBackground = access === 'confirmed' || access === 'observed';
    const canShowImage = this.once || this.isAllowed(this.purpose, origin);
    if (canShowImage && useBackground) {
      return 'background-image';
    }
    if (canShowImage) {
      return 'image';
    }
    const hasKnownImage = this.source.image !== undefined;
    // A recognized image URL with Chrome access does not need a separate header check.
    const canSkipHeaders = hasKnownImage && useBackground;
    if (!canSkipHeaders && this.isAllowed('headers', origin)) {
      return 'headers';
    }
    if (hasKnownImage) {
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
    if (task === 'offer' || task === 'offer-access') {
      this.state = { kind: 'consent' };
      this.refresh();
      return;
    }
    void this.load(task, 'visibility');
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

  private previewContent(): PreviewContent | undefined {
    const { state, size } = this;
    if (state.kind === 'ready') {
      return { kind: 'picture', size: state.size, imageUrl: state.objectUrl };
    }
    if (size) {
      return { kind: 'picture', size };
    }
    if (state.kind === 'loading' && state.trigger === 'selection') {
      return { kind: 'controls', label: 'previewLoading' };
    }
    if (state.kind !== 'consent') {
      return;
    }
    if (this.backgroundAccess === 'requesting') {
      return { kind: 'controls', label: 'previewAuthorizing' };
    }
    if (this.saving === 'pending') {
      return { kind: 'controls', label: 'previewSaving' };
    }

    let status: MessageKey | undefined;
    if (this.saving === 'unconfirmed') {
      status = 'previewSaveUnconfirmed';
    }
    if (this.backgroundAccess === 'unavailable') {
      status = 'previewAccessUnavailable';
    }
    if (this.task === 'offer-access') {
      return { kind: 'controls', label: 'previewRequestSiteAccess', action: 'access', status };
    }
    let remember: 'image' | 'link' | undefined;
    if (!this.isAllowed(this.purpose, this.requestUrl.origin)) {
      remember = this.purpose;
    }
    return { kind: 'controls', label: 'previewShowOnce', action: 'once', remember, status };
  }

  private hidePreview({ anchor, changes }: PreviewPlacement): void {
    const view = this.view;
    const hadFocus = view?.element.contains(document.activeElement);
    view?.root.render(null);
    view?.element.remove();
    changes.setHidden(anchor, false);
    if (hadFocus) {
      anchor.focus({ preventScroll: true });
    }
    this.watch(anchor);
  }

  private refresh(): void {
    const { placement } = this;
    if (!placement) {
      return;
    }
    const preview = this.previewContent();
    if (!preview) {
      this.hidePreview(placement);
      return;
    }

    const { anchor, changes, mode } = placement;
    if (!this.view) {
      const element = document.createElement('span');
      element.className = 'tcl-preview';
      this.view = { element, root: createRoot(element) };
    }
    const { element, root } = this.view;
    if (element.previousSibling !== anchor) {
      changes.insertAfter(anchor, element);
    }
    const replacesSource = mode === 'preview' && preview.kind === 'picture';
    const content = (
      <I18nProvider store={this.locale} languageRoot={element}>
        <LinkPreviewView
          preview={preview}
          href={this.source.target.href}
          targetHost={this.source.target.host}
          requestHost={this.requestUrl.host}
          showDestination={replacesSource}
          onChoose={this.choose}
        />
      </I18nProvider>
    );

    const shouldMoveFocus =
      this.state.kind === 'ready' &&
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
    if (!event.isTrusted || !this.placement?.anchor.isConnected) {
      return;
    }
    if (this.allowedTask() !== this.task) {
      return;
    }
    const preview = this.previewContent();
    if (preview?.kind !== 'controls') {
      return;
    }
    if (action === 'remember' && preview.remember) {
      void this.remember();
      return;
    }
    if (action !== preview.action) {
      return;
    }
    if (action === 'access') {
      void this.requestAccess();
      return;
    }
    this.once = true;
    this.sync('selection');
  };

  private async requestAccess(): Promise<void> {
    if (!this.backgroundUrl) {
      return;
    }
    // The access button also renews a one-time choice after Chrome access was revoked.
    if (!this.isAllowed(this.purpose, this.requestUrl.origin)) {
      this.once = true;
    }
    this.backgroundAccess = 'requesting';
    this.refresh();
    const allowed = await requestBackgroundPreviewAccess(this.backgroundUrl).catch(() => false);
    if (this.backgroundAccess !== 'requesting') {
      return;
    }
    if (!this.placement?.anchor.isConnected) {
      this.backgroundAccess = 'needed';
      return;
    }
    if (!allowed) {
      this.backgroundAccess = 'unavailable';
      this.refresh();
      return;
    }
    // The worker can confirm access before the storage change reaches this row.
    this.backgroundAccess = 'confirmed';
    this.sync('selection');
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
      if (this.state !== pending) {
        return;
      }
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
      const isCurrentRequest = this.state === pending;
      const canOfferBackgroundAccess =
        request === 'image' && error instanceof TypeError && this.backgroundUrl !== undefined;
      if (!isCurrentRequest || !canOfferBackgroundAccess) {
        fail();
        return;
      }
      this.backgroundAccess = 'needed';
      this.sync();
    } finally {
      window.clearTimeout(pending.deadline);
    }
  }

  private async readPreview(
    request: PreviewRequest,
    pending: LoadingPreview,
  ): Promise<PreviewResult | undefined> {
    const { signal } = pending.controller;
    if (request === 'headers' && (await hasPreviewHeaders(this.requestUrl, signal))) {
      return { kind: 'consent' };
    }
    if (request === 'headers') {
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
    if (state.kind === 'ready') {
      URL.revokeObjectURL(state.objectUrl);
      return;
    }
    if (state.kind !== 'loading') {
      return;
    }
    window.clearTimeout(state.deadline);
    state.controller.abort();
    if (state.decoding) {
      state.decoding.decoder.removeAttribute('src');
      URL.revokeObjectURL(state.decoding.objectUrl);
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
