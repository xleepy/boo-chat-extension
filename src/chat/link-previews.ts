import { changePreviewSite } from '../settings/preview-sites';
import type { MessageChanges } from './message-content';
import { fetchPreviewImage } from './preview-image';

const maxPixels = 16_000_000;
const timeoutMs = 8_000;
const rememberedNotice = 'запомнил сайт';
const svgNamespace = 'http://www.w3.org/2000/svg';

const actions = {
  once: {
    label: 'Показать один раз',
    path: 'M2.5 12c2.1-4 5.5-6 9.5-6s7.4 2 9.5 6c-2.1 4-5.5 6-9.5 6s-7.4-2-9.5-6Z M12 9a3 3 0 1 0 0 6 3 3 0 0 0 0-6Z',
  },
  remember: {
    label: 'Запомнить сайт для автопоказа',
    path: 'M12 3 20 6v5c0 4.6-2.8 7.8-8 10-5.2-2.2-8-5.4-8-10V6Z M9 12l2 2 4-4',
  },
};

type PreviewAction = keyof typeof actions;

function actionButton(action: PreviewAction): HTMLButtonElement {
  const { label, path } = actions[action];
  const button = document.createElement('button');
  button.type = 'button';
  button.className = 'tcl-preview-action';
  button.dataset.tclAction = action;
  button.dataset.tclTooltip = label;
  button.setAttribute('aria-label', label);
  const icon = document.createElementNS(svgNamespace, 'svg');
  icon.setAttribute('viewBox', '0 0 24 24');
  icon.setAttribute('aria-hidden', 'true');
  const draw = document.createElementNS(svgNamespace, 'path');
  draw.setAttribute('d', path);
  icon.append(draw);
  button.append(icon);
  return button;
}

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
  private readonly element = document.createElement('span');
  private readonly skeleton = document.createElement('span');
  private readonly picture = document.createElement('span');
  private readonly image = document.createElement('img');
  private readonly status = document.createElement('span');
  private readonly destination = document.createElement('a');
  private readonly controls: readonly HTMLButtonElement[];
  private placement?: PreviewPlacement;
  private observer?: IntersectionObserver;
  private touchHint?: HTMLButtonElement;
  private state: PreviewState = { kind: 'idle' };
  private once = false;
  private saving = false;
  private notice = '';

  constructor(readonly source: PreviewSource, private readonly isAllowed: (site: string) => boolean) {
    this.element.className = 'tcl-preview';
    this.skeleton.className = 'tcl-preview-skeleton';
    this.picture.className = 'tcl-preview-picture';
    this.image.alt = 'Превью изображения';
    this.image.decoding = 'async';
    this.image.referrerPolicy = 'no-referrer';
    this.picture.append(this.image);
    this.status.className = 'tcl-preview-status';
    this.status.setAttribute('role', 'status');
    this.destination.className = 'tcl-chat-link tcl-preview-destination';
    this.destination.textContent = 'Открыть ' + source.target.host;
    this.destination.href = source.target.href;
    this.destination.target = '_blank';
    this.destination.rel = 'noopener noreferrer';

    const consent = document.createElement('span');
    consent.className = 'tcl-preview-consent';
    const site = document.createElement('strong');
    site.className = 'tcl-preview-site';
    site.textContent = source.image.host;
    const buttons = document.createElement('span');
    buttons.className = 'tcl-preview-actions';
    this.controls = (['once', 'remember'] as const).map(action => {
      const button = actionButton(action);
      button.addEventListener('click', event => this.choose(action, button, event));
      const resetTooltip = () => button.removeAttribute('data-tcl-tooltip-dismissed');
      button.addEventListener('pointerenter', resetTooltip);
      button.addEventListener('blur', () => {
        resetTooltip();
        if (this.touchHint === button) {
          this.clearTouchHint();
        }
      });
      button.addEventListener('keydown', event => {
        if (event.key === 'Escape') {
          button.setAttribute('data-tcl-tooltip-dismissed', '');
          this.clearTouchHint();
        }
      });
      return button;
    });
    buttons.append(...this.controls);
    consent.append(site, buttons);
    this.skeleton.append(consent);
    this.element.append(this.skeleton, this.picture, this.status, this.destination);
    this.show('waiting');
    this.destination.hidden = true;
  }

  matches({ node, target, image }: PreviewSource): boolean {
    return this.source.node === node && this.source.target.href === target.href && this.source.image.href === image.href;
  }

  mount(placement: PreviewPlacement): void {
    this.placement = placement;
    placement.changes.insertAfter(placement.anchor, this.element);
    this.updateSourceLink();
    this.sync();
  }

  sync(): void {
    if (!this.placement) {
      return;
    }
    if (!this.canLoad()) {
      if (this.observer || this.state.kind !== 'idle') {
        this.reset();
        this.notice = '';
      }
      this.show(this.saving ? 'loading' : 'waiting', this.saving ? 'Запоминаю сайт…' : this.notice);
      this.updateSourceLink();
      return;
    }
    if (this.state.kind !== 'idle' || this.observer) {
      return;
    }

    this.show('loading', 'Загрузка превью…');
    this.observer = new IntersectionObserver(entries => {
      if (entries.some(entry => entry.isIntersecting) && this.canLoad() && this.element.isConnected) {
        this.observer?.disconnect();
        this.observer = undefined;
        void this.load();
      }
    });
    this.observer.observe(this.element);
  }

  dispose(): void {
    this.placement = undefined;
    this.reset();
    this.element.remove();
  }

  private canLoad(): boolean {
    return this.placement !== undefined && (this.once || this.isAllowed(this.source.image.origin));
  }

  private show(phase: 'waiting' | 'loading' | 'ready' | 'failed', message = ''): void {
    this.element.dataset.tclPhase = phase;
    this.skeleton.hidden = phase === 'ready' || phase === 'failed';
    this.picture.hidden = phase !== 'ready';
    this.status.textContent = message;
    for (const button of this.controls) {
      button.disabled = phase !== 'waiting';
    }
  }

  private updateSourceLink(): void {
    if (!this.placement) {
      return;
    }
    const { anchor, changes, mode } = this.placement;
    const replaceLink = mode === 'preview' && this.state.kind === 'ready';
    this.destination.hidden = !replaceLink;
    if (replaceLink && document.activeElement === anchor) {
      this.destination.focus({ preventScroll: true });
    }
    changes.setHidden(anchor, replaceLink);
  }

  private clearTouchHint(): void {
    this.touchHint?.removeAttribute('data-tcl-touch-hint');
    this.touchHint = undefined;
  }

  private choose(action: PreviewAction, button: HTMLButtonElement, event: MouseEvent): void {
    if (!event.isTrusted || !this.placement || !this.element.isConnected || this.saving || this.canLoad()) {
      return;
    }
    const touch = event instanceof PointerEvent && event.pointerType === 'touch';
    if (touch && this.touchHint !== button) {
      this.clearTouchHint();
      this.touchHint = button;
      button.setAttribute('data-tcl-touch-hint', '');
      return;
    }
    this.clearTouchHint();
    if (event.detail === 0) {
      this.placement.anchor.focus({ preventScroll: true });
    }
    if (action === 'once') {
      this.once = true;
      this.notice = 'Показано один раз';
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
      this.notice = rememberedNotice;
    } catch {
      this.notice = 'Не удалось подтвердить сохранение';
    } finally {
      this.saving = false;
    }
    if (this.state.kind === 'ready') {
      this.show('ready', this.notice);
    } else if (this.state.kind === 'failed') {
      this.showFailure();
    }
    this.sync();
  }

  private async load(): Promise<void> {
    const pending: LoadingPreview = { kind: 'loading', controller: new AbortController() };
    this.state = pending;
    const fail = () => {
      if (this.state === pending) {
        this.reset();
        this.state = { kind: 'failed' };
        this.showFailure();
      }
    };
    pending.deadline = window.setTimeout(fail, timeoutMs);
    try {
      const blob = await fetchPreviewImage(this.source.image, pending.controller.signal);
      if (this.state !== pending) {
        return;
      }
      const objectUrl = URL.createObjectURL(blob);
      pending.objectUrl = objectUrl;
      this.image.src = objectUrl;
      await this.image.decode();
      if (this.state !== pending) {
        return;
      }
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
      this.show('ready', this.notice);
      this.updateSourceLink();
    } catch {
      fail();
    } finally {
      window.clearTimeout(pending.deadline);
    }
  }

  private showFailure(): void {
    const text = this.notice === rememberedNotice ? rememberedNotice + ' · Превью недоступно' : 'Превью недоступно';
    this.show('failed', text);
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

  constructor(private readonly isAllowed: (site: string) => boolean) {}

  add(source: PreviewSource, placement: PreviewPlacement): void {
    const existing = this.previous.find(preview => !this.current.has(preview) && preview.matches(source));
    const preview = existing ?? new LinkPreview(source, this.isAllowed);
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
