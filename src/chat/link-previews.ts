import { interfaceLanguage, message } from '../shared/i18n';
import { html, nothing, render } from 'lit';
import type { TemplateResult } from 'lit';
import { createRef, ref } from 'lit/directives/ref.js';
import { changePreviewSite } from '../settings/preview-sites';
import type { MessageChanges } from './message-content';
import { fetchPreviewImage } from './preview-image';

const maxPixels = 16_000_000;
const timeoutMs = 8_000;

const actions = {
  once: {
    label: message('previewShowOnce'),
    path: 'M2.5 12c2.1-4 5.5-6 9.5-6s7.4 2 9.5 6c-2.1 4-5.5 6-9.5 6s-7.4-2-9.5-6Z M12 9a3 3 0 1 0 0 6 3 3 0 0 0 0-6Z',
  },
  remember: {
    label: message('previewRememberSite'),
    path: 'M12 3 20 6v5c0 4.6-2.8 7.8-8 10-5.2-2.2-8-5.4-8-10V6Z M9 12l2 2 4-4',
  },
};

const notices = {
  shownOnce: message('previewShownOnce'),
  remembered: message('previewSiteRemembered'),
  saveUnconfirmed: message('previewSaveUnconfirmed'),
};

type PreviewAction = keyof typeof actions;
type PreviewNotice = keyof typeof notices;
type PreviewPhase = 'waiting' | 'loading' | 'ready' | 'failed';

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
  private readonly image = createRef<HTMLImageElement>();
  private readonly destination = createRef<HTMLAnchorElement>();
  private placement?: PreviewPlacement;
  private observer?: IntersectionObserver;
  private touchHint?: HTMLButtonElement;
  private state: PreviewState = { kind: 'idle' };
  private once = false;
  private saving = false;
  private notice?: PreviewNotice;

  constructor(readonly source: PreviewSource, private readonly isAllowed: (site: string) => boolean) {
    this.element.className = 'tcl-preview';
    this.element.lang = interfaceLanguage;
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
    if (phase === 'loading') return this.saving && !this.canLoad() ? message('previewSaving') : message('previewLoading');
    if (phase === 'failed') return this.notice === 'remembered' ? message('previewRememberedButUnavailable') : message('previewUnavailable');
    return this.notice ? notices[this.notice] : '';
  }

  private refresh(): void {
    const phase = this.phase;
    const { state, placement, source } = this;
    const replacesSource = placement?.mode === 'preview' && state.kind === 'ready';
    const imageUrl = state.kind === 'loading' || state.kind === 'ready' ? state.objectUrl : undefined;
    this.element.dataset.tclPhase = phase;
    render(html`
      <span class="tcl-preview-skeleton" ?hidden=${phase === 'ready' || phase === 'failed'}>
        <span class="tcl-preview-consent">
          <strong class="tcl-preview-site">${source.image.host}</strong>
          <span class="tcl-preview-actions">
            ${this.actionButton('once', phase !== 'waiting')}
            ${this.actionButton('remember', phase !== 'waiting')}
          </span>
        </span>
      </span>
      <span class="tcl-preview-picture" ?hidden=${phase !== 'ready'}>
        <img ${ref(this.image)} src=${imageUrl ?? nothing} alt=${message('previewImageAlt')} decoding="async" referrerpolicy="no-referrer">
      </span>
      <span class="tcl-preview-status" role="status">${this.status(phase)}</span>
      <a ${ref(this.destination)} class="tcl-chat-link tcl-preview-destination" href=${source.target.href}
        target="_blank" rel="noopener noreferrer" ?hidden=${!replacesSource}>${message('previewOpenSite', source.target.host)}</a>
    `, this.element);

    if (placement) {
      const { anchor, changes } = placement;
      if (replacesSource && document.activeElement === anchor) this.destination.value?.focus({ preventScroll: true });
      changes.setHidden(anchor, replacesSource);
    }
  }

  private actionButton(action: PreviewAction, disabled: boolean): TemplateResult {
    const { label, path } = actions[action];
    return html`
      <button type="button" class="tcl-preview-action" data-tcl-action=${action} data-tcl-tooltip=${label}
        aria-label=${label} ?disabled=${disabled} @click=${(event: MouseEvent) => this.choose(action, event)}
        @pointerenter=${(event: PointerEvent) => (event.currentTarget as HTMLButtonElement).removeAttribute('data-tcl-tooltip-dismissed')}
        @blur=${(event: FocusEvent) => {
          const button = event.currentTarget as HTMLButtonElement;
          button.removeAttribute('data-tcl-tooltip-dismissed');
          if (this.touchHint === button) this.clearTouchHint();
        }}
        @keydown=${(event: KeyboardEvent) => {
          if (event.key !== 'Escape') return;
          (event.currentTarget as HTMLButtonElement).setAttribute('data-tcl-tooltip-dismissed', '');
          this.clearTouchHint();
        }}>
        <svg viewBox="0 0 24 24" aria-hidden="true"><path d=${path}></path></svg>
      </button>
    `;
  }

  private clearTouchHint(): void {
    this.touchHint?.removeAttribute('data-tcl-touch-hint');
    this.touchHint = undefined;
  }

  private choose(action: PreviewAction, event: MouseEvent): void {
    if (!event.isTrusted || !this.placement || !this.element.isConnected || this.saving || this.canLoad()) return;

    const button = event.currentTarget as HTMLButtonElement;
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
      this.refresh();
      const image = this.image.value!;
      await image.decode();
      if (this.state !== pending) return;

      if (!this.canLoad() || !this.element.isConnected) {
        this.reset();
        return;
      }
      const pixels = image.naturalWidth * image.naturalHeight;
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
      this.image.value?.removeAttribute('src');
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
