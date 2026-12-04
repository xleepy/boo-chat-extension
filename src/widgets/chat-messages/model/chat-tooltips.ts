import type { Emote } from '@/entities/emote';
import { ChatTooltip, TOOLTIP_ID } from '../ui/chat-tooltip';
import type { TooltipContent } from '../ui/chat-tooltip';
import { REPLY_HINT, ReplyHints } from './reply-hints';

const TEXT_TRIGGER = '[data-tcl-tooltip], ' + REPLY_HINT;
const HOVER_GRACE_MS = 140;

type EmotePreview = Extract<TooltipContent, { kind: 'emote' }>;
interface OpenTooltip {
  anchor: HTMLElement;
  kind: TooltipContent['kind'];
}

function closest<T extends HTMLElement>(target: EventTarget | null, selector: string): T | null {
  return target instanceof Element ? target.closest<T>(selector) : null;
}

function contains(element: Element, target: EventTarget | null): boolean {
  return target instanceof Node && element.contains(target);
}

function describe(anchor: HTMLElement, open: boolean): void {
  const ids = (anchor.getAttribute('aria-describedby') ?? '').split(/\s+/).filter(Boolean);
  const descriptions = ids.filter((id) => id !== TOOLTIP_ID);
  if (open) {
    descriptions.push(TOOLTIP_ID);
  }
  if (descriptions.length) {
    anchor.setAttribute('aria-describedby', descriptions.join(' '));
  } else {
    anchor.removeAttribute('aria-describedby');
  }
}

export class ChatTooltips {
  private readonly popup = new ChatTooltip();
  private readonly replyHints = new ReplyHints();
  private readonly emotes = new WeakMap<HTMLAnchorElement, EmotePreview>();
  private active?: OpenTooltip;
  private closeTimer = 0;
  private frame = 0;
  private readonly events = new AbortController();
  private readonly resize = new ResizeObserver(() => this.schedulePosition());
  private readonly visibility = new IntersectionObserver((entries) => {
    if (entries.some((entry) => entry.target === this.active?.anchor && !entry.isIntersecting)) {
      this.close();
    }
  });
  private readonly copyLabel = new MutationObserver(() => {
    if (this.active?.kind === 'copy') {
      this.openHint(this.active.anchor);
    }
  });

  constructor(private readonly root: HTMLElement) {
    const { signal } = this.events;
    root.addEventListener('pointerover', this.onPointerOver, { signal });
    root.addEventListener('pointerout', this.onPointerOut, { signal });
    root.addEventListener('focusin', this.onFocusIn, { signal });
    root.addEventListener('focusout', this.onFocusOut, { signal });
    root.addEventListener('click', this.onClick, { capture: true, signal });
    document.addEventListener('pointerdown', this.onOutsidePress, { capture: true, signal });
    document.addEventListener('keydown', this.onKeyDown, { capture: true, signal });
    window.addEventListener('scroll', this.schedulePosition, {
      capture: true,
      passive: true,
      signal,
    });
    window.addEventListener('resize', this.schedulePosition, { signal });
    this.popup.element.addEventListener('pointerenter', this.cancelClose, { signal });
    this.popup.element.addEventListener('pointerleave', this.scheduleClose, { signal });
  }

  readonly bindEmote = (anchor: HTMLAnchorElement, emote: Emote, animated: boolean): void => {
    this.emotes.set(anchor, { kind: 'emote', emote, animated });
    anchor.setAttribute('role', 'button');
    anchor.setAttribute('aria-expanded', 'false');
  };

  updateReply(row: HTMLElement, visible: boolean): void {
    this.replyHints.update(row, visible);
    if (this.active?.kind === 'reply' && row.contains(this.active.anchor)) {
      this.openHint(this.active.anchor);
    }
  }

  release(row: HTMLElement): void {
    if (this.active && row.contains(this.active.anchor)) {
      this.close();
    }
    this.replyHints.remove(row);
  }

  dispose(): void {
    this.close();
    this.events.abort();
  }

  private show(anchor: HTMLElement, content: TooltipContent): void {
    this.cancelClose();
    if (this.active?.anchor !== anchor) {
      this.close();
      this.active = { anchor, kind: content.kind };
      this.visibility.observe(anchor);
      this.resize.observe(this.root);
      this.resize.observe(anchor);
      this.resize.observe(this.popup.element);
      if (content.kind === 'copy') {
        this.copyLabel.observe(anchor, { attributes: true, attributeFilter: ['data-tcl-tooltip'] });
      } else {
        describe(anchor, true);
      }
      if (content.kind === 'emote') {
        anchor.setAttribute('aria-expanded', 'true');
        anchor.setAttribute('aria-controls', TOOLTIP_ID);
      }
    }
    this.popup.element.lang = anchor.closest('[lang]')?.getAttribute('lang') ?? '';
    this.popup.show(content);
    this.position();
  }

  private close(): void {
    const active = this.active;
    if (!active) {
      return;
    }
    this.active = undefined;
    this.cancelClose();
    cancelAnimationFrame(this.frame);
    this.frame = 0;
    this.copyLabel.disconnect();
    this.resize.disconnect();
    this.visibility.disconnect();
    if (active.kind !== 'copy') {
      describe(active.anchor, false);
    }
    if (active.kind === 'emote') {
      active.anchor.setAttribute('aria-expanded', 'false');
      active.anchor.removeAttribute('aria-controls');
    }
    this.popup.hide();
  }

  private position(): void {
    const anchor = this.active?.anchor;
    if (anchor && (!this.root.contains(anchor) || !this.popup.position(anchor, this.root))) {
      this.close();
    }
  }

  private readonly schedulePosition = (): void => {
    if (this.active && !this.frame) {
      this.frame = requestAnimationFrame(() => {
        this.frame = 0;
        this.position();
      });
    }
  };

  private readonly cancelClose = (): void => window.clearTimeout(this.closeTimer);

  private readonly scheduleClose = (): void => {
    if (this.active?.kind === 'emote') {
      return;
    }
    this.cancelClose();
    this.closeTimer = window.setTimeout(() => {
      if (
        !this.active?.anchor.matches(':hover, :focus-visible') &&
        !this.popup.element.matches(':hover')
      ) {
        this.close();
      }
    }, HOVER_GRACE_MS);
  };

  private openHint(anchor: HTMLElement): void {
    if (this.active?.kind === 'emote') {
      return;
    }
    const copy = anchor.dataset.tclTooltip;
    const content = copy ? { kind: 'copy' as const, text: copy } : this.replyHints.content(anchor);
    if (content) {
      this.show(anchor, content);
    } else if (this.active?.anchor === anchor) {
      this.close();
    }
  }

  private readonly onPointerOver = (event: PointerEvent): void => {
    const anchor = closest(event.target, TEXT_TRIGGER);
    if (anchor && event.pointerType !== 'touch' && !contains(anchor, event.relatedTarget)) {
      this.openHint(anchor);
    }
  };

  private readonly onPointerOut = (event: PointerEvent): void => {
    const anchor = this.active?.anchor;
    if (anchor && contains(anchor, event.target) && !contains(anchor, event.relatedTarget)) {
      this.scheduleClose();
    }
  };

  private readonly onFocusIn = (event: FocusEvent): void => {
    const anchor = closest(event.target, TEXT_TRIGGER);
    if (anchor) {
      this.openHint(anchor);
    }
  };

  private readonly onFocusOut = (event: FocusEvent): void => {
    if (this.active?.anchor === event.target) {
      this.scheduleClose();
    }
  };

  private readonly onOutsidePress = (event: PointerEvent): void => {
    if (
      this.active &&
      !contains(this.active.anchor, event.target) &&
      !contains(this.popup.element, event.target)
    ) {
      this.close();
    }
  };

  private toggleEmote(target: EventTarget | null): boolean {
    const anchor = closest<HTMLAnchorElement>(target, 'a.tcl-emote');
    const emote = anchor && this.emotes.get(anchor);
    if (!anchor || !emote) {
      return false;
    }
    if (this.active?.anchor === anchor) {
      this.close();
    } else {
      this.show(anchor, emote);
    }
    return true;
  }

  private readonly onClick = (event: MouseEvent): void => {
    if (
      event.defaultPrevented ||
      event.button !== 0 ||
      event.ctrlKey ||
      event.metaKey ||
      event.shiftKey ||
      event.altKey
    ) {
      return;
    }
    if (this.toggleEmote(event.target)) {
      event.preventDefault();
      event.stopPropagation();
    }
  };

  private readonly onKeyDown = (event: KeyboardEvent): void => {
    if (event.key === 'Escape' && this.active) {
      this.close();
      event.preventDefault();
      return;
    }
    if (
      event.key === ' ' &&
      !event.defaultPrevented &&
      !event.repeat &&
      !event.ctrlKey &&
      !event.metaKey &&
      !event.altKey &&
      this.root.contains(event.target instanceof Node ? event.target : null) &&
      this.toggleEmote(event.target)
    ) {
      event.preventDefault();
      event.stopPropagation();
    }
  };
}
