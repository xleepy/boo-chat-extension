import { currentLocale } from '../shared/i18n';
import { changePreviewSite } from '../settings/preview-sites';
import type { MessageChanges } from './message-content';
import { fetchPreviewImage } from './preview-image';

const maxPixels = 16_000_000;
const timeoutMs = 8_000;

const actions = [
  {
    id: 'once',
    label: 'previewShowOnce',
    path: 'M2.5 12c2.1-4 5.5-6 9.5-6s7.4 2 9.5 6c-2.1 4-5.5 6-9.5 6s-7.4-2-9.5-6Z M12 9a3 3 0 1 0 0 6 3 3 0 0 0 0-6Z',
  },
  {
    id: 'remember',
    label: 'previewRememberSite',
    path: 'M12 3 20 6v5c0 4.6-2.8 7.8-8 10-5.2-2.2-8-5.4-8-10V6Z M9 12l2 2 4-4',
  },
] as const;

const notices = {
  shownOnce: 'previewShownOnce',
  remembered: 'previewSiteRemembered',
  saveUnconfirmed: 'previewSaveUnconfirmed',
} as const;

type PreviewAction = (typeof actions)[number];
type PreviewNotice = keyof typeof notices;
type PreviewPhase = 'waiting' | 'loading' | 'ready' | 'failed';

interface PreviewElements {
  container: HTMLSpanElement;
  image: HTMLImageElement;
  destination: HTMLAnchorElement;
  actionButtons: readonly HTMLButtonElement[];
  imageHost: string;
}

type RenderPreview = (state: { phase: PreviewPhase; status: string }) => void;
export type CreatePreviewRenderer = (elements: PreviewElements) => RenderPreview;

function span(className: string): HTMLSpanElement {
  const element = document.createElement('span');
  element.className = className;
  return element;
}

const createDomPreviewRenderer: CreatePreviewRenderer = ({ container, image, destination, actionButtons, imageHost }) => {
  const skeleton = span('tcl-preview-skeleton');
  const consent = span('tcl-preview-consent');
  const site = document.createElement('strong');
  site.className = 'tcl-preview-site';
  site.textContent = imageHost;
  const buttons = span('tcl-preview-actions');
  buttons.append(...actionButtons);
  consent.append(site, buttons);
  skeleton.append(consent);

  const picture = span('tcl-preview-picture');
  picture.append(image);
  const notice = span('tcl-preview-status');
  notice.setAttribute('role', 'status');
  container.append(skeleton, picture, notice, destination);

  return ({ phase, status }) => {
    skeleton.hidden = phase === 'ready' || phase === 'failed';
    picture.hidden = phase !== 'ready';
    notice.textContent = status;
  };
};

interface PreviewSource {
  readonly node: HTMLElement;
  readonly target: URL;
  readonly image: URL;
}

interface PreviewPlacement {
  readonly anchor: HTMLAnchorElement;
  readonly mode: 'both' | 'preview';
  readonly changes: MessageChanges;
}

interface LoadingPreview {
  readonly kind: 'loading';
  readonly controller: AbortController;
  deadline?: number;
  objectUrl?: string;
}

type PreviewState = { kind: 'idle' } | LoadingPreview
  | { kind: 'ready'; objectUrl: string }
  | { kind: 'failed' };

class LinkPreview {
  private readonly element = span('tcl-preview');
  private readonly image = document.createElement('img');
  private readonly destination = document.createElement('a');
  private readonly actionControls = actions.map(action => ({ action, button: this.actionButton(action) }));
  private readonly renderPreview: RenderPreview;
  private placement?: PreviewPlacement;
  private observer?: IntersectionObserver;
  private touchHint?: HTMLButtonElement;
  private state: PreviewState = { kind: 'idle' };
  private once = false;
  private saving = false;
  private notice?: PreviewNotice;

  constructor(
    readonly source: PreviewSource,
    private readonly isAllowed: (site: string) => boolean,
    createRenderer: CreatePreviewRenderer,
  ) {
    this.image.decoding = 'async';
    this.image.referrerPolicy = 'no-referrer';
    this.destination.className = 'tcl-chat-link tcl-preview-destination';
    this.destination.href = source.target.href;
    this.destination.target = '_blank';
    this.destination.rel = 'noopener noreferrer';
    this.renderPreview = createRenderer({
      container: this.element, image: this.image, destination: this.destination,
      actionButtons: this.actionControls.map(({ button }) => button), imageHost: source.image.host,
    });
  }

  matches({ node, target, image }: PreviewSource): boolean {
    return this.source.node === node && this.source.target.href === target.href && this.source.image.href === image.href;
  }

  mount(placement: PreviewPlacement): void {
    this.placement = placement;
    placement.changes.insertAfter(placement.anchor, this.element);
    this.sync();
  }

  sync(): void {
    if (!this.placement) return;

    if (!this.canLoad()) {
      if (this.observer || this.state.kind !== 'idle') {
        this.reset();
        this.notice = undefined;
      }
    } else if (!this.observer && this.state.kind === 'idle') {
      this.observeVisibility();
    }

    this.refresh();
  }

  dispose(): void {
    this.placement = undefined;
    this.reset();
    this.element.remove();
  }

  private canLoad(): boolean {
    return this.placement !== undefined && (this.once || this.isAllowed(this.source.image.origin));
  }

  private observeVisibility(): void {
    const observer = new IntersectionObserver(entries => {
      if (this.observer !== observer || !entries.some(entry => entry.isIntersecting)
        || !this.canLoad() || !this.element.isConnected) return;

      observer.disconnect();
      this.observer = undefined;
      void this.load();
    });
    this.observer = observer;
    observer.observe(this.element);
  }

  private get phase(): PreviewPhase {
    if (this.state.kind !== 'idle') return this.state.kind;
    return this.observer || this.saving ? 'loading' : 'waiting';
  }

  private status(phase: PreviewPhase): string {
    const { message } = currentLocale;
    if (phase === 'loading') return this.saving && !this.canLoad() ? message('previewSaving') : message('previewLoading');
    if (phase === 'failed') return this.notice === 'remembered' ? message('previewRememberedButUnavailable') : message('previewUnavailable');
    return this.notice ? message(notices[this.notice]) : '';
  }

  private refreshLabels(): void {
    const { language, message } = currentLocale;
    if (this.element.lang === language) return;

    this.element.lang = language;
    this.image.alt = message('previewImageAlt');
    this.destination.textContent = message('previewOpenSite', this.source.target.host);
    for (const { action, button } of this.actionControls) {
      const label = message(action.label);
      button.dataset.tclTooltip = label;
      button.setAttribute('aria-label', label);
    }
  }

  private refresh(): void {
    this.refreshLabels();
    const phase = this.phase;
    const { state, placement } = this;
    const replacesSource = placement?.mode === 'preview' && state.kind === 'ready';
    this.element.dataset.tclPhase = phase;
    this.destination.hidden = !replacesSource;
    for (const { button } of this.actionControls) button.disabled = phase !== 'waiting';
    this.renderPreview({ phase, status: this.status(phase) });

    if (placement) {
      const { anchor, changes } = placement;
      if (replacesSource && document.activeElement === anchor) this.destination.focus({ preventScroll: true });
      changes.setHidden(anchor, replacesSource);
    }
  }

  private actionButton({ id, path }: PreviewAction): HTMLButtonElement {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'tcl-preview-action';
    button.dataset.tclAction = id;

    const namespace = 'http://www.w3.org/2000/svg';
    const icon = document.createElementNS(namespace, 'svg');
    icon.setAttribute('viewBox', '0 0 24 24');
    icon.setAttribute('aria-hidden', 'true');
    const shape = document.createElementNS(namespace, 'path');
    shape.setAttribute('d', path);
    icon.append(shape);
    button.append(icon);

    const resetTooltip = () => button.removeAttribute('data-tcl-tooltip-dismissed');
    button.addEventListener('click', event => this.choose(id, button, event));
    button.addEventListener('pointerenter', resetTooltip);
    button.addEventListener('blur', () => {
      resetTooltip();
      if (this.touchHint === button) this.clearTouchHint();
    });
    button.addEventListener('keydown', event => {
      if (event.key !== 'Escape') return;
      button.setAttribute('data-tcl-tooltip-dismissed', '');
      this.clearTouchHint();
    });
    return button;
  }

  private clearTouchHint(): void {
    this.touchHint?.removeAttribute('data-tcl-touch-hint');
    this.touchHint = undefined;
  }

  private choose(action: PreviewAction['id'], button: HTMLButtonElement, event: MouseEvent): void {
    if (!event.isTrusted || !this.placement || !this.element.isConnected || this.saving || this.canLoad()) return;

    const touch = event instanceof PointerEvent && event.pointerType === 'touch';
    if (touch && this.touchHint !== button) {
      this.clearTouchHint();
      this.touchHint = button;
      button.setAttribute('data-tcl-touch-hint', '');
      return;
    }
    this.clearTouchHint();
    if (event.detail === 0) this.placement.anchor.focus({ preventScroll: true });
    if (action === 'once') {
      this.once = true;
      this.notice = 'shownOnce';
      this.sync();
    } else {
      void this.remember();
    }
  }

  private async remember(): Promise<void> {
    this.saving = true;
    this.sync();
    try {
      await changePreviewSite('allow', this.source.image.origin);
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
      const blob = await fetchPreviewImage(this.source.image, pending.controller.signal);
      if (this.state !== pending) return;

      const objectUrl = URL.createObjectURL(blob);
      pending.objectUrl = objectUrl;
      this.image.src = objectUrl;
      await this.image.decode();
      if (this.state !== pending) return;

      if (!this.canLoad() || !this.element.isConnected) {
        this.reset();
        return;
      }
      const pixels = this.image.naturalWidth * this.image.naturalHeight;
      if (pixels === 0 || pixels > maxPixels) {
        fail();
        return;
      }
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
    const objectUrl = state.kind === 'ready' || state.kind === 'loading' ? state.objectUrl : undefined;
    if (objectUrl) {
      this.image.removeAttribute('src');
      URL.revokeObjectURL(objectUrl);
    }
  }
}

export class MessagePreviews {
  private previous: LinkPreview[] = [];
  private readonly current = new Set<LinkPreview>();

  constructor(
    private readonly isAllowed: (site: string) => boolean,
    private readonly createRenderer: CreatePreviewRenderer = createDomPreviewRenderer,
  ) {}

  add(source: PreviewSource, placement: PreviewPlacement): void {
    const existing = this.previous.find(preview => !this.current.has(preview) && preview.matches(source));
    const preview = existing ?? new LinkPreview(source, this.isAllowed, this.createRenderer);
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
