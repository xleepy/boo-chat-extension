import type { LocaleStore } from '@/shared/i18n';
import {
  isEligibleBackgroundPreviewUrl,
  PreviewImageError,
  requestBackgroundPreviewAccess,
} from '@/entities/preview-image';
import type { PreviewImageFailure } from '@/entities/preview-image';
import { changePreviewSite, refreshPreviewSites } from '@/entities/preview-site';
import type { PreviewSitePurpose } from '@/entities/preview-site';
import { PreviewRoot } from '../ui/preview-root';
import type { ChoosePreview, PreviewDisplay, PreviewPlacement } from './preview';
import { resolvePreviewSource } from './preview-source';
import type { PreviewSource } from './preview-source';
import { cachePreview, takeCachedPreview } from './preview-cache';
import { readPreview } from './preview-loader';
import type { PreviewSize, ReadyPreview } from './preview-loader';
import { allowedPreviewTask, shouldDownloadImage } from './preview-policy';
import type { BackgroundAccess, PreviewRequest, PreviewTask } from './preview-policy';
import { watchPreviewZone } from './preview-zone';
import type { PreviewZone } from './preview-zone';

type LoadTrigger = 'visibility' | 'selection';

// Offscreen images retain their layout while idle and during the next download.
type InactivePreview =
  | { kind: 'idle'; size?: PreviewSize; cacheKey?: symbol }
  | { kind: 'consent' }
  | { kind: 'failed'; error?: PreviewImageFailure };

function failureReason(error: unknown): PreviewImageFailure {
  if (error instanceof PreviewImageError) {
    return error.reason;
  }
  if (error instanceof DOMException && error.name === 'TimeoutError') {
    return 'timeout';
  }
  return 'unavailable';
}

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
  private saving?: 'pending' | 'unconfirmed';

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

  sync(trigger?: 'selection'): void {
    if (!this.placement) {
      return;
    }

    const grantObservedDuringRequest = this.syncBackgroundAccess();
    const hasExplicitSelection = trigger === 'selection' || this.once;
    const isSavingSite = this.saving === 'pending';
    const selected = hasExplicitSelection || isSavingSite || grantObservedDuringRequest;
    this.updateTask(this.allowedTask(), selected);
    this.refresh();
  }

  // Reports whether the stored grant arrived while this preview was requesting access.
  private syncBackgroundAccess(): boolean {
    if (!this.isBackgroundUrlEligible) {
      return false;
    }
    if (this.isAllowed('background', this.source.requestUrl.origin)) {
      const wasRequesting = this.backgroundAccess === 'requesting';
      this.backgroundAccess = 'observed';
      return wasRequesting;
    }
    if (this.backgroundAccess !== 'observed') {
      return false;
    }
    this.backgroundAccess = 'idle';
    if (this.task === 'background-image' && !this.hasReadyDirectPreview) {
      // Revoking access cancels the worker request without retrying it from Twitch.
      this.once = false;
      this.backgroundAccess = 'needed';
    }
    return false;
  }

  private get hasReadyDirectPreview(): boolean {
    return this.state.kind === 'ready' && this.state.request === 'image';
  }

  private updateTask(task: PreviewTask | undefined, selected: boolean): void {
    if (task === this.task) {
      return;
    }
    // Switching off automatic link downloads also retires the failed download's retry.
    if (this.task === 'offer-access' && (task === undefined || task === 'headers')) {
      this.backgroundAccess = 'idle';
    }
    this.task = task;
    const keepReadyImage = this.hasReadyDirectPreview && shouldDownloadImage(task);
    if (keepReadyImage) {
      return;
    }
    if (task === 'offer-access' && this.state.kind === 'loading') {
      this.stop({ kind: 'consent' });
      return;
    }
    this.stop();
    if (!selected || !shouldDownloadImage(task)) {
      return;
    }
    // The user's choice loads the image at once, even when its link has scrolled away.
    this.saving = undefined;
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
    if (!this.placement?.anchor.isConnected || this.allowedTask() !== task) {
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
      this.state = { kind: 'consent' };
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

  private get pendingConsent(): 'requesting' | 'saving' | undefined {
    if (this.backgroundAccess === 'requesting') {
      return 'requesting';
    }
    return this.saving === 'pending' ? 'saving' : undefined;
  }

  private display(): PreviewDisplay | undefined {
    const { state } = this;
    if (state.kind === 'ready') {
      return { phase: 'ready', size: state.size, imageUrl: state.objectUrl };
    }
    if ('size' in state && state.size) {
      return { phase: 'ready', size: state.size };
    }
    if (state.kind === 'loading' && state.trigger === 'selection') {
      return { phase: 'loading' };
    }
    if (state.kind === 'failed' && state.error) {
      return { phase: 'failed', error: state.error };
    }
    if (state.kind !== 'consent') {
      return;
    }
    const pending = this.pendingConsent;
    if (pending) {
      return { phase: pending };
    }
    const phase = this.task === 'offer-access' ? 'access' : 'waiting';
    if (phase === 'access' && this.backgroundAccess === 'blocked') {
      return { phase: 'blocked' };
    }
    if (phase === 'access' && this.backgroundAccess === 'unavailable') {
      return { phase, error: 'denied' };
    }
    const error = this.saving === 'unconfirmed' ? 'unconfirmed' : undefined;
    return { phase, error };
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
    if (!event.isTrusted || !this.placement?.anchor.isConnected) {
      return;
    }
    if (this.pendingConsent) {
      return;
    }
    const task = this.allowedTask();
    if (task !== this.task) {
      return;
    }
    if (this.state.kind === 'failed' && action === 'retry' && shouldDownloadImage(task)) {
      void this.load(task, 'selection');
      this.refresh();
      return;
    }
    if (this.state.kind !== 'consent') {
      return;
    }
    if (task === 'offer-access' && action === 'access') {
      void this.requestAccess();
      return;
    }
    if (task === 'offer-access' && action === 'retry' && this.backgroundAccess === 'blocked') {
      this.backgroundAccess = 'idle';
      this.sync('selection');
      return;
    }
    // Both an image offer and a successful header check still need download consent.
    if (task !== 'offer' && task !== 'headers') {
      return;
    }
    if (action === 'once') {
      this.once = true;
      this.sync('selection');
    } else if (action === 'remember') {
      void this.remember();
    }
  };

  private async requestAccess(): Promise<void> {
    if (!this.isBackgroundUrlEligible) {
      return;
    }
    // The access button also renews a one-time choice after Chrome access was revoked.
    const { purpose, requestUrl } = this.source;
    if (!this.isAllowed(purpose, requestUrl.origin)) {
      this.once = true;
    }
    this.backgroundAccess = 'requesting';
    this.refresh();
    let allowed: boolean | undefined;
    try {
      allowed = await requestBackgroundPreviewAccess(requestUrl);
    } catch {
      // A lost response leaves the grant unknown, distinct from an explicit denial.
      allowed = undefined;
    }
    if (this.backgroundAccess !== 'requesting') {
      return;
    }
    if (!this.placement?.anchor.isConnected) {
      this.backgroundAccess = 'needed';
      return;
    }
    if (allowed === undefined) {
      this.backgroundAccess = 'needed';
      this.saving = 'unconfirmed';
      this.refresh();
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
    let saved = false;
    try {
      const result = await changePreviewSite({
        action: 'allow',
        purpose: this.source.purpose,
        site: this.source.requestUrl.origin,
      });
      saved = result === 'saved';
    } catch {
      // Keep the offer available unless a storage event has already confirmed it.
    }
    if (saved && this.saving === 'pending') {
      await refreshPreviewSites();
    }
    if (this.saving === 'pending') {
      this.saving = 'unconfirmed';
    }
    this.sync();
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
    const fail = (error?: PreviewImageFailure) => {
      this.stop({ kind: 'failed', error });
      this.refresh();
    };
    try {
      const urgent = trigger === 'selection' || size !== undefined;
      const result = await readPreview(request, this.source.requestUrl, pending.controller.signal, {
        urgent,
        cached,
      });
      if (this.state !== pending) {
        return;
      }
      if (!result) {
        fail();
        return;
      }
      const stillAllowed = this.allowedTask() === request;
      if (!stillAllowed || !this.placement?.anchor.isConnected) {
        this.stop();
        this.refresh();
        return;
      }
      if (result.kind === 'ready') {
        this.state = { ...result, controller: pending.controller };
      } else {
        this.state = result;
      }
      this.refresh();
    } catch (error) {
      if (this.state !== pending) {
        return;
      }
      const isDirectRequestTypeError = request === 'image' && error instanceof TypeError;
      if (isDirectRequestTypeError && this.isBackgroundUrlEligible) {
        this.backgroundAccess = 'blocked';
        this.sync();
        return;
      }
      // Automatic checks can encounter ordinary web pages. Only report failures for
      // known pictures, explicit downloads and images previously shown in this row.
      const expectedImage =
        this.source.purpose === 'image' ||
        this.once ||
        trigger === 'selection' ||
        size !== undefined;
      fail(expectedImage ? failureReason(error) : undefined);
    }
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
