import type { LocaleStore } from '@/shared/i18n';
import {
  failureReason,
  isEligibleBackgroundPreviewUrl,
  PreviewTransferError,
  requestBackgroundPreviewAccess,
} from '@/entities/preview-image';
import { changePreviewSite, reconcilePreviewSite } from '@/entities/preview-site';
import type { PreviewSitePurpose } from '@/entities/preview-site';
import { PreviewRoot } from '../ui/preview-root';
import type { ChoosePreview, PreviewDisplay, PreviewPlacement } from './preview';
import { resolvePreviewSource } from './preview-source';
import type { PreviewSource } from './preview-source';
import { cachePreview, takeCachedPreview } from './preview-cache';
import { readPreview } from './preview-loader';
import type { PreviewResult, PreviewSize, ReadyPreview } from './preview-loader';
import {
  allowedPreviewTask,
  consentOffer,
  downloadOffer,
  failureOffer,
  shouldDownloadImage,
} from './preview-policy';
import type {
  AccessOffer,
  BackgroundAccess,
  PreviewOffer,
  PreviewRequest,
  PreviewTask,
} from './preview-policy';
import { watchPreviewZone } from './preview-zone';
import type { PreviewZone } from './preview-zone';

type LoadTrigger = 'visibility' | 'selection' | 'retry';

// Offscreen images retain their layout while idle and during the next download.
type InactivePreview =
  | { kind: 'idle'; size?: PreviewSize; cacheKey?: symbol }
  | { kind: 'offer'; offer: PreviewOffer }
  | { kind: 'saving' | 'requesting' | 'hidden' };

interface LoadingPreview {
  readonly kind: 'loading';
  readonly controller: AbortController;
  readonly trigger: LoadTrigger;
  readonly size?: PreviewSize;
}

type PreviewState =
  InactivePreview | LoadingPreview | (ReadyPreview & { controller: AbortController });

class LinkPreview {
  private readonly isBackgroundUrlEligible: boolean;
  private placement?: PreviewPlacement;
  private view?: PreviewRoot;
  private watching?: { target: Element; stop: () => void };
  private task?: PreviewTask;
  private state: PreviewState = { kind: 'idle' };
  private once = false;
  private backgroundAccess: BackgroundAccess = 'idle';

  constructor(
    readonly source: PreviewSource,
    private readonly isAllowed: (purpose: PreviewSitePurpose, site: string) => boolean,
    private readonly locale: LocaleStore,
  ) {
    this.isBackgroundUrlEligible = isEligibleBackgroundPreviewUrl(source.requestUrl);
  }

  mount(placement: PreviewPlacement): void {
    this.placement = placement;
    this.sync();
  }

  // Twitch can retarget an existing anchor before the row queue processes its mutation.
  // Compare the original link, since the download can use a separate CDN URL.
  private checkTarget(): boolean {
    const { placement } = this;
    if (!placement) {
      return false;
    }
    if (placement.anchor.href === this.source.target.href) {
      return true;
    }
    this.stop();
    this.view?.hide(placement);
    return false;
  }

  sync(): void {
    if (!this.checkTarget()) {
      return;
    }
    this.syncBackgroundAccess();
    const pending = this.state.kind === 'saving' || this.state.kind === 'requesting';
    this.updateTask(this.allowedTask(), this.once || pending);
    this.refresh();
  }

  private syncBackgroundAccess(): void {
    if (!this.isBackgroundUrlEligible) {
      return;
    }
    if (this.isAllowed('background', this.source.requestUrl.origin)) {
      this.backgroundAccess = 'observed';
      return;
    }
    if (this.backgroundAccess !== 'observed') {
      return;
    }
    this.backgroundAccess = 'idle';
    if (this.task === 'background-image' && !this.hasReadyDirectPreview) {
      // Revoking access cancels the worker request without retrying it from Twitch.
      this.once = false;
      this.backgroundAccess = 'revoked';
    }
  }

  private get hasReadyDirectPreview(): boolean {
    return this.state.kind === 'ready' && this.state.request === 'image';
  }

  private updateTask(task: PreviewTask | undefined, selected: boolean): void {
    if (task === this.task) {
      return;
    }
    // Switching off automatic link downloads retires the previous access prompt.
    if (this.task === 'offer-access' && (task === undefined || task === 'headers')) {
      this.backgroundAccess = 'idle';
    }
    this.task = task;
    const keepReadyImage = this.hasReadyDirectPreview && shouldDownloadImage(task);
    if (keepReadyImage) {
      return;
    }
    if (task === 'offer-access' && this.state.kind === 'loading') {
      this.stop({ kind: 'offer', offer: consentOffer(task) });
      return;
    }
    this.stop();
    if (!selected || !shouldDownloadImage(task)) {
      return;
    }
    // The user's choice loads the image at once, even when its link has scrolled away.
    void this.load(task, 'selection');
  }

  dispose(): void {
    this.placement = undefined;
    this.stop();
    this.view?.dispose();
  }

  private allowedTask(): PreviewTask | undefined {
    const { purpose, requestUrl } = this.source;
    return allowedPreviewTask({
      purpose,
      access: this.backgroundAccess,
      canShowImage: this.once || this.isAllowed(purpose, requestUrl.origin),
      canCheckHeaders: this.isAllowed('headers', requestUrl.origin),
    });
  }

  private readonly changeZone = (zone: PreviewZone): void => {
    const { state, task } = this;
    if (!this.placement?.anchor.isConnected || !this.checkTarget()) {
      return;
    }
    if (this.allowedTask() !== task) {
      return;
    }

    if (zone === 'away') {
      if (state.kind === 'ready' || state.kind === 'loading') {
        const cacheKey =
          state.kind === 'ready' && state.request === task ? cachePreview(state) : undefined;
        this.stop({ kind: 'idle', size: state.size, cacheKey });
        this.refresh();
      }
      return;
    }
    if (state.kind !== 'idle' || !task) {
      return;
    }
    if (task === 'offer' || task === 'offer-access') {
      this.state = { kind: 'offer', offer: consentOffer(task) };
      this.refresh();
      return;
    }
    void this.load(task, 'visibility', state.size);
  };

  // Watches `target` while a zone change can load, release, or restore the preview, and stops
  // otherwise. A new target reports its zone again. Pass nothing to stop.
  private watch(target?: Element): void {
    const { kind } = this.state;
    const needsZone =
      kind === 'loading' || kind === 'ready' || (kind === 'idle' && this.task !== undefined);
    const next = needsZone ? target : undefined;
    if (this.watching?.target === next) {
      return;
    }
    this.watching?.stop();
    this.watching = undefined;
    if (next) {
      this.watching = { target: next, stop: watchPreviewZone(next, this.changeZone) };
    }
  }

  private display(): PreviewDisplay | undefined {
    const { state } = this;
    switch (state.kind) {
      case 'ready':
        return { phase: 'ready', size: state.size, imageUrl: state.objectUrl };
      case 'idle':
      case 'loading':
        if (state.size) {
          return { phase: 'ready', size: state.size };
        }
        if (state.kind === 'loading' && state.trigger !== 'visibility') {
          return { phase: 'loading' };
        }
        return;
      case 'offer':
        return { phase: 'offer', ...state.offer };
      case 'requesting':
      case 'saving':
        return { phase: state.kind };
      case 'hidden':
        return;
    }
  }

  private refresh(): void {
    const { placement } = this;
    if (!placement) {
      return;
    }
    const display = this.display();
    if (!display) {
      this.view?.hide(placement);
      this.watch(placement.anchor);
      return;
    }
    this.view ??= new PreviewRoot(this.source, this.locale, this.choose);
    this.view.render(placement, display);
    this.watch(this.view.element);
  }

  private readonly choose: ChoosePreview = (action, event) => {
    if (!event.isTrusted) {
      return;
    }
    if (!this.placement?.anchor.isConnected || !this.checkTarget()) {
      return;
    }
    const { state, task } = this;
    if (state.kind !== 'offer' || task !== this.allowedTask()) {
      return;
    }
    const { offer } = state;
    if (action !== offer.primary && action !== offer.secondary) {
      return;
    }
    switch (action) {
      case 'once':
        this.once = true;
        this.sync();
        return;
      case 'remember':
        void this.remember();
        return;
      case 'access':
        if (offer.primary === 'access') {
          void this.requestAccess(offer);
        }
        return;
      case 'retry':
        if (shouldDownloadImage(task)) {
          void this.load(task, 'retry');
          this.refresh();
        }
    }
  };

  private async requestAccess(offer: AccessOffer): Promise<void> {
    // The access button also renews a one-time choice after Chrome access was revoked.
    const { purpose, requestUrl } = this.source;
    if (!this.isAllowed(purpose, requestUrl.origin)) {
      this.once = true;
    }
    const pending = { kind: 'requesting' } as const;
    this.state = pending;
    this.refresh();
    let allowed: boolean | undefined;
    try {
      allowed = await requestBackgroundPreviewAccess(requestUrl);
    } catch {
      // A lost response leaves the grant unknown, distinct from an explicit denial.
      allowed = undefined;
    }
    const refresh = reconcilePreviewSite(allowed, () =>
      this.isAllowed('background', requestUrl.origin),
    );
    if (refresh) {
      await refresh;
    }
    // The site update starts the download or retires this offer.
    if (this.state !== pending || !this.checkTarget()) {
      return;
    }
    if (!this.placement?.anchor.isConnected) {
      this.state = { kind: 'offer', offer };
      return;
    }
    const error = allowed === false ? 'denied' : 'unconfirmed';
    this.state = { kind: 'offer', offer: { ...offer, error } };
    this.refresh();
  }

  private async remember(): Promise<void> {
    const { purpose, requestUrl } = this.source;
    const site = requestUrl.origin;
    const pending = { kind: 'saving' } as const;
    this.state = pending;
    this.refresh();
    let saved = false;
    try {
      const result = await changePreviewSite({ action: 'allow', purpose, site });
      saved = result === 'saved';
    } catch {
      // Keep the offer available unless a storage event has already confirmed it.
    }
    // Reconcile the shared list even if this message disappeared during the write.
    const refresh = reconcilePreviewSite(saved, () => this.isAllowed(purpose, site));
    if (refresh) {
      await refresh;
    }
    if (this.state === pending && this.checkTarget()) {
      this.state = {
        kind: 'offer',
        offer: { ...downloadOffer, error: 'unconfirmed' },
      };
      this.refresh();
    }
  }

  private async load(
    request: PreviewRequest,
    trigger: LoadTrigger,
    size?: PreviewSize,
  ): Promise<void> {
    const cacheKey = this.state.kind === 'idle' ? this.state.cacheKey : undefined;
    const cached = cacheKey && takeCachedPreview(cacheKey);
    const pending: LoadingPreview = {
      kind: 'loading',
      controller: new AbortController(),
      trigger,
      size,
    };
    this.state = pending;
    const selectedOrReturning = trigger !== 'visibility' || size !== undefined;
    try {
      const result = await readPreview(request, this.source.requestUrl, pending.controller.signal, {
        urgent: selectedOrReturning,
        retry: trigger === 'retry',
        cached,
      });
      if (this.state !== pending || !this.checkTarget()) {
        return;
      }
      this.applyLoadResult(request, result, pending.controller);
    } catch (error) {
      if (this.state !== pending || !this.checkTarget()) {
        return;
      }
      this.stop(this.failureState(request, error, selectedOrReturning));
    }
    this.refresh();
  }

  private applyLoadResult(
    request: PreviewRequest,
    result: PreviewResult | undefined,
    controller: AbortController,
  ): void {
    if (this.allowedTask() !== request || !this.placement?.anchor.isConnected) {
      return this.stop();
    }
    if (!result) {
      return this.stop({ kind: 'hidden' });
    }
    if (result.kind === 'ready') {
      this.state = { ...result, controller };
      return;
    }
    this.state = { kind: 'offer', offer: downloadOffer };
  }

  private failureState(
    request: PreviewRequest,
    error: unknown,
    selectedOrReturning: boolean,
  ): InactivePreview {
    const phase = error instanceof PreviewTransferError ? error.phase : undefined;
    if (request === 'image' && phase === 'request' && this.isBackgroundUrlEligible) {
      return { kind: 'offer', offer: failureOffer('blocked') };
    }
    // Automatic checks of unknown links can encounter ordinary web pages.
    const expectedImage =
      this.source.purpose === 'image' || phase === 'image-body' || this.once || selectedOrReturning;
    if (expectedImage) {
      return { kind: 'offer', offer: failureOffer(failureReason(error)) };
    }
    return { kind: 'hidden' };
  }

  // A new task needs a fresh visibility report even if the anchor hasn't changed.
  private stop(next: InactivePreview = { kind: 'idle' }): void {
    this.watch();
    const state = this.state;
    this.state = next;
    if (state.kind === 'idle' && state.cacheKey) {
      takeCachedPreview(state.cacheKey);
    }
    if (state.kind === 'loading' || state.kind === 'ready') {
      state.controller.abort();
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

  add(target: URL, placement: PreviewPlacement): void {
    const source = resolvePreviewSource(target, placement.mode);
    if (!source) {
      return;
    }
    if (source === 'hide') {
      placement.changes.setHidden(placement.anchor, true);
      return;
    }
    // Twitch can replace a message's anchors. Match its URLs in message order.
    const existing = this.previous.find(
      (preview) => !this.current.has(preview) && preview.source.target.href === target.href,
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

  sync(changedSites?: ReadonlySet<string>): void {
    for (const preview of this.previous) {
      if (!changedSites || changedSites.has(preview.source.requestUrl.origin)) {
        preview.sync();
      }
    }
  }

  clear(): void {
    this.current.clear();
    this.finish();
  }
}
