import type { Emote } from '@/entities/emote';
import { ChatTooltip, TOOLTIP_ID } from '../ui/chat-tooltip';
import type { TooltipContent } from '../ui/chat-tooltip';
import { REPLY_HINT, ReplyHints } from './reply-hints';

const TEXT_TRIGGER = '[data-tcl-tooltip], ' + REPLY_HINT;
const HOVER_GRACE_MS = 140;

type EmotePreview = Extract<TooltipContent, { kind: 'emote' }>;
interface OpenTooltip {
  anchor: HTMLElement;
  content: TooltipContent;
}

function closest<T extends HTMLElement>(target: EventTarget | null, selector: string): T | null {
  if (!(target instanceof Element)) {
    return null;
  }
  return target.closest<T>(selector);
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
  if (!descriptions.length) {
    anchor.removeAttribute('aria-describedby');
    return;
  }
  anchor.setAttribute('aria-describedby', descriptions.join(' '));
}

export class ChatTooltips {
  private readonly popup: ChatTooltip;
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
    if (this.active?.content.kind === 'copy') {
      this.showHint(this.active.anchor);
    }
  });

  constructor(private readonly root: HTMLElement) {
    this.popup = new ChatTooltip(root);
    const { signal } = this.events;
    root.addEventListener('pointerover', this.onPointerOver, { signal });
    root.addEventListener('pointerout', this.onPointerOut, { signal });
    root.addEventListener('focusin', this.onFocusIn, { signal });
    root.addEventListener('focusout', this.onFocusOut, { signal });
    root.addEventListener('click', this.onClick, { capture: true, signal });
    document.addEventListener('pointerdown', this.onOutsidePress, { capture: true, signal });
    document.addEventListener('keydown', this.onKeyDown, { capture: true, signal });
    window.addEventListener('scroll', this.onScroll, {
      capture: true,
      passive: true,
      signal,
    });
    window.addEventListener('resize', this.schedulePosition, { signal });
    this.popup.element.addEventListener('pointerenter', this.cancelClose, { signal });
    this.popup.element.addEventListener('pointermove', this.onPopupPointerMove, { signal });
    this.popup.element.addEventListener('pointerleave', this.scheduleClose, { signal });
  }

  bindEmote(anchor: HTMLAnchorElement, emote: Emote, animated: boolean): void {
    this.emotes.set(anchor, { kind: 'emote', emote, animated });
    anchor.setAttribute('role', 'button');
    anchor.setAttribute('aria-expanded', 'false');
  }

  unbindEmote(anchor: HTMLAnchorElement, fallback: HTMLElement = anchor): void {
    const active = this.active?.anchor === anchor;
    const focused = document.activeElement;
    const restoreFocus = focused === anchor || (active && this.popup.element.contains(focused));
    if (active) {
      this.close();
    }
    this.emotes.delete(anchor);
    anchor.removeAttribute('role');
    anchor.removeAttribute('aria-expanded');
    if (restoreFocus && this.root.contains(fallback)) {
      fallback.focus({ preventScroll: true });
    }
  }

  updateReply(row: HTMLElement, visible: boolean): void {
    this.replyHints.update(row, visible);
    if (this.active?.content.kind !== 'reply') {
      return;
    }
    const { anchor, content: previous } = this.active;
    const content = this.replyHints.content(anchor);
    if (!content) {
      this.close();
      return;
    }
    const changed = content.author !== previous.author || content.text !== previous.text;
    if (changed) {
      this.show(anchor, content);
      return;
    }
    if (row.contains(anchor)) {
      this.schedulePosition();
    }
  }

  refreshAuthorColor(): void {
    this.popup.refreshAuthorColor();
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
    if (this.active?.anchor !== anchor) {
      this.attach(anchor, content.kind);
    }
    this.active = { anchor, content };
    this.popup.element.lang = anchor.closest('[lang]')?.getAttribute('lang') ?? '';
    this.popup.show(content);
    this.position();
  }

  private attach(anchor: HTMLElement, kind: TooltipContent['kind']): void {
    this.close();
    this.visibility.observe(anchor);
    this.resize.observe(this.root);
    this.resize.observe(anchor);
    this.resize.observe(this.popup.element);
    if (kind === 'copy') {
      this.copyLabel.observe(anchor, { attributes: true, attributeFilter: ['data-tcl-tooltip'] });
      return;
    }
    describe(anchor, true);
    if (kind === 'emote') {
      anchor.setAttribute('aria-expanded', 'true');
      anchor.setAttribute('aria-controls', TOOLTIP_ID);
    }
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
    if (active.content.kind !== 'copy') {
      describe(active.anchor, false);
    }
    if (active.content.kind === 'emote') {
      active.anchor.setAttribute('aria-expanded', 'false');
      active.anchor.removeAttribute('aria-controls');
    }
    this.popup.hide();
  }

  private position(): void {
    const anchor = this.active?.anchor;
    if (!anchor) {
      return;
    }
    if (!this.root.contains(anchor) || !this.popup.position(anchor)) {
      this.close();
    }
  }

  private readonly onScroll = (event: Event): void => {
    if (!contains(this.popup.element, event.target)) {
      this.schedulePosition();
    }
  };

  private readonly schedulePosition = (): void => {
    if (!this.active || this.frame) {
      return;
    }
    this.frame = requestAnimationFrame(() => {
      this.frame = 0;
      this.position();
    });
  };

  private readonly cancelClose = (): void => window.clearTimeout(this.closeTimer);

  private readonly scheduleClose = (): void => {
    if (this.active?.content.kind === 'emote') {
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
    if (this.active?.content.kind === 'emote') {
      return;
    }
    this.cancelClose();
    this.showHint(anchor);
  }

  private showHint(anchor: HTMLElement): void {
    const copy = anchor.dataset.tclTooltip;
    if (copy) {
      this.show(anchor, { kind: 'copy', text: copy });
      return;
    }
    const reply = this.replyHints.content(anchor);
    if (reply) {
      this.show(anchor, reply);
      return;
    }
    if (this.active?.anchor === anchor) {
      this.close();
    }
  }

  private readonly onPointerOver = (event: PointerEvent): void => {
    const anchor = closest(event.target, TEXT_TRIGGER);
    if (!anchor || event.pointerType === 'touch') {
      return;
    }
    if (!contains(anchor, event.relatedTarget)) {
      this.openHint(anchor);
    }
  };

  private readonly onPopupPointerMove = (event: PointerEvent): void => {
    if (this.active?.content.kind !== 'reply') {
      return;
    }
    if (event.pointerType === 'touch' || event.buttons) {
      return;
    }
    // A covered reply cannot receive pointerover. Only look past our own popup.
    const underneath = document
      .elementsFromPoint(event.clientX, event.clientY)
      .find((element) => !this.popup.element.contains(element));
    const anchor = underneath?.closest<HTMLElement>(REPLY_HINT);
    if (!anchor || anchor === this.active.anchor) {
      return;
    }
    if (this.root.contains(anchor)) {
      this.openHint(anchor);
    }
  };

  private readonly onPointerOut = (event: PointerEvent): void => {
    const anchor = this.active?.anchor;
    if (!anchor || !contains(anchor, event.target)) {
      return;
    }
    if (!contains(anchor, event.relatedTarget)) {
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
    if (!this.active || contains(this.active.anchor, event.target)) {
      return;
    }
    if (!contains(this.popup.element, event.target)) {
      this.close();
    }
  };

  private toggleEmote(target: EventTarget | null): boolean {
    const anchor = closest<HTMLAnchorElement>(target, 'a.tcl-emote');
    if (!anchor) {
      return false;
    }
    const emote = this.emotes.get(anchor);
    if (!emote) {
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
    if (event.defaultPrevented || event.button !== 0) {
      return;
    }
    if (event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) {
      return;
    }
    if (this.toggleEmote(event.target)) {
      event.preventDefault();
      event.stopPropagation();
    }
  };

  private readonly onKeyDown = (event: KeyboardEvent): void => {
    if (event.key === 'Escape' && this.active) {
      if (contains(this.popup.element, event.target)) {
        this.active.anchor.focus({ preventScroll: true });
      }
      this.close();
      event.preventDefault();
      return;
    }
    if (event.defaultPrevented) {
      return;
    }
    if (event.ctrlKey || event.metaKey || event.altKey) {
      return;
    }
    if (!this.handleChatKey(event)) {
      return;
    }
    event.preventDefault();
    event.stopPropagation();
  };

  private handleChatKey(event: KeyboardEvent): boolean {
    if (event.key === 'Tab' && this.active?.content.kind === 'emote') {
      return this.tabThroughEmote(event, this.active.anchor);
    }
    const pressedSpace = event.key === ' ' && !event.repeat;
    if (pressedSpace && contains(this.root, event.target)) {
      return this.toggleEmote(event.target);
    }
    if (event.shiftKey || this.active?.content.kind !== 'reply') {
      return false;
    }
    if (event.target !== this.active.anchor) {
      return false;
    }
    return this.popup.scrollByKey(event.key);
  }

  private tabThroughEmote(event: KeyboardEvent, anchor: HTMLElement): boolean {
    // The popup lives at the end of document.body. Keep its link next to the emote in tab order.
    if (event.target === anchor && !event.shiftKey) {
      this.popup.focusEmoteLink();
      return true;
    }
    const fromLink = contains(this.popup.element, event.target);
    if (fromLink) {
      anchor.focus({ preventScroll: true });
    }
    if (fromLink && event.shiftKey) {
      return true;
    }
    this.close();
    return false;
  }
}
