import { useId, useLayoutEffect, useRef, useState } from 'react';
import type { FocusEvent, KeyboardEvent, MouseEvent } from 'react';
import { flushSync } from 'react-dom';
import { maxPreviewBytes, maxPreviewPixels } from '@/entities/preview-image';
import type { MessageKey } from '@/shared/i18n';
import { useI18n } from '@/shared/ui/i18n';
import type { ChoosePreview, PreviewDisplay, PreviewPrompt } from '../model/preview';
import type { PreviewSource } from '../model/preview-source';

const controlLabels = {
  once: 'previewShowOnce',
  saving: 'previewSaving',
  loading: 'previewLoading',
  access: 'previewRequestSiteAccess',
  requesting: 'previewAuthorizing',
  retry: 'previewRetry',
} as const;
const errorLabels = {
  denied: 'previewAccessUnavailable',
  unconfirmed: 'previewSaveUnconfirmed',
  requestFailed: 'previewUnavailable',
  interrupted: 'previewUnavailable',
  unavailable: 'previewUnavailable',
  unsupported: 'previewUnsupported',
  invalid: 'previewInvalid',
  timeout: 'previewTimeout',
  tooLarge: 'previewTooLarge',
  tooManyPixels: 'previewTooManyPixels',
} as const;
const sizeLimits: Partial<Record<MessageKey, string>> = {
  previewTooLarge: String(maxPreviewBytes / (1024 * 1024)),
  previewTooManyPixels: String(maxPreviewPixels / 1_000_000),
};
const rememberLabels = {
  image: 'previewRememberSite',
  link: 'previewRememberLinkSite',
} as const;

// The menu stays in the message so moving focus never scrolls the chat.
function fitPreviewMenu(menu: HTMLSpanElement | null) {
  const banner = menu?.parentElement;
  if (!menu || !banner) {
    return;
  }
  const clips: HTMLElement[] = [];
  for (
    let frame = banner.parentElement;
    frame && frame !== document.body;
    frame = frame.parentElement
  ) {
    if (getComputedStyle(frame).overflowY !== 'visible') {
      clips.push(frame);
    }
  }

  const position = () => {
    let top = 0;
    let bottom = document.documentElement.clientHeight;
    for (const clip of clips) {
      const zoom = clip.currentCSSZoom;
      const start = clip.getBoundingClientRect().top + clip.clientTop * zoom;
      top = Math.max(top, start);
      bottom = Math.min(bottom, start + clip.clientHeight * zoom);
    }
    const bounds = banner.getBoundingClientRect();
    const gap = parseFloat(getComputedStyle(menu).marginBlockStart);
    const above = (bounds.top - top) / menu.currentCSSZoom - gap;
    const below = (bottom - bounds.bottom) / menu.currentCSSZoom - gap;
    const fullHeight = menu.scrollHeight + menu.offsetHeight - menu.clientHeight;
    const openAbove = below < fullHeight && above > below;
    const space = openAbove ? above : below;
    menu.toggleAttribute('data-above', openAbove);
    menu.style.maxHeight = Math.max(0, Math.floor(space)) + 'px';
  };

  position();
  // Earlier messages can push the menu out of view without resizing its banner or scrolling.
  const visibility = new IntersectionObserver(position, { threshold: 1 });
  visibility.observe(menu);
  const resize = new ResizeObserver(position);
  const events = new AbortController();
  const { signal } = events;
  resize.observe(banner);
  for (const clip of clips) {
    resize.observe(clip);
    clip.addEventListener('scroll', position, { signal });
  }
  window.addEventListener('resize', position, { signal });
  window.addEventListener('scroll', position, { signal });
  return () => {
    events.abort();
    visibility.disconnect();
    resize.disconnect();
  };
}

function PreviewControls({
  prompt,
  purpose,
  requestHost,
  describedBy,
  onChoose,
}: {
  prompt: PreviewPrompt;
  purpose: PreviewSource['purpose'];
  requestHost: string;
  describedBy?: string;
  onChoose: ChoosePreview;
}) {
  const { message } = useI18n();
  const [menuOpen, setMenuOpen] = useState(false);
  const menuId = useId();
  const primary = useRef<HTMLButtonElement>(null);
  const retry = useRef<HTMLButtonElement>(null);
  const retrying = useRef(false);
  const toggle = useRef<HTMLButtonElement>(null);
  const remember = useRef<HTMLButtonElement>(null);
  const action = prompt.primary;
  const label = controlLabels[prompt.phase === 'offer' ? prompt.primary : prompt.phase];
  const showRemember = prompt.secondary === 'remember';
  const showMenu = showRemember && menuOpen;
  const controlsId = showMenu ? menuId : undefined;

  // While loading only the primary button remains. If the user stayed there,
  // keep Enter bound to Retry even when Chrome access is offered again.
  useLayoutEffect(() => {
    if (prompt.phase === 'loading' || !retrying.current) {
      return;
    }
    retrying.current = false;
    if (document.activeElement === primary.current) {
      retry.current?.focus({ preventScroll: true });
    }
  }, [prompt]);

  function chooseAction(event: MouseEvent<HTMLButtonElement>): void {
    const directRetry = event.currentTarget === retry.current;
    const choice = directRetry ? 'retry' : action;
    if (!choice || !event.isTrusted) {
      return;
    }
    retrying.current = choice === 'retry';
    if (directRetry) {
      primary.current?.focus({ preventScroll: true });
    }
    onChoose(choice, event.nativeEvent);
  }

  function chooseRemember(event: MouseEvent<HTMLButtonElement>): void {
    if (!event.isTrusted) {
      return;
    }
    primary.current?.focus({ preventScroll: true });
    setMenuOpen(false);
    onChoose('remember', event.nativeEvent);
  }

  function toggleMenu(): void {
    if (menuOpen) {
      setMenuOpen(false);
      return;
    }
    flushSync(() => setMenuOpen(true));
    remember.current?.focus({ preventScroll: true });
  }

  function closeOnBlur(event: FocusEvent<HTMLSpanElement>): void {
    if (!event.currentTarget.contains(event.relatedTarget)) {
      setMenuOpen(false);
    }
  }

  function closeOnEscape(event: KeyboardEvent<HTMLSpanElement>): void {
    if (!showMenu || event.key !== 'Escape') {
      return;
    }
    event.preventDefault();
    event.stopPropagation();
    setMenuOpen(false);
    toggle.current?.focus({ preventScroll: true });
  }

  return (
    <span className="tcl-preview-banner" onBlur={closeOnBlur} onKeyDown={closeOnEscape}>
      <span className="tcl-preview-label">{message('previewLabel')}</span>
      <button
        ref={primary}
        type="button"
        className="tcl-preview-action"
        data-tcl-action={action}
        aria-disabled={action === undefined}
        aria-describedby={describedBy}
        onClick={chooseAction}
      >
        {message(label, [requestHost])}
      </button>
      {prompt.secondary === 'retry' && (
        <button
          ref={retry}
          type="button"
          className="tcl-preview-action"
          data-tcl-action="retry"
          aria-describedby={describedBy}
          onClick={chooseAction}
        >
          {message('previewRetry')}
        </button>
      )}
      {showRemember && (
        <>
          <button
            ref={toggle}
            type="button"
            className="tcl-preview-action tcl-preview-more"
            aria-label={message('previewMoreOptions')}
            aria-expanded={showMenu}
            aria-controls={controlsId}
            onClick={toggleMenu}
          >
            ⋯
          </button>
          {showMenu && (
            <span className="tcl-preview-menu" id={menuId} ref={fitPreviewMenu}>
              <button
                ref={remember}
                type="button"
                className="tcl-preview-action"
                data-tcl-action="remember"
                onClick={chooseRemember}
              >
                {message(rememberLabels[purpose], [requestHost])}
              </button>
            </span>
          )}
        </>
      )}
    </span>
  );
}

export function LinkPreviewView({
  source,
  display,
  showDestination,
  onChoose,
}: {
  source: PreviewSource;
  display: PreviewDisplay;
  showDestination: boolean;
  onChoose: ChoosePreview;
}) {
  const { message } = useI18n();
  const statusId = useId();

  if (display.phase === 'ready') {
    const destination = message('previewOpenSite', [source.target.host]);
    const { imageUrl, size } = display;
    const hasImage = imageUrl !== undefined;
    return (
      <a
        className="tcl-preview-link"
        href={source.target.href}
        aria-label={destination}
        target="_blank"
        rel="noopener noreferrer"
      >
        <span className="tcl-preview-picture">
          {hasImage && (
            <img
              src={imageUrl}
              width={size.width}
              height={size.height}
              alt={message('previewImageAlt')}
              decoding="async"
              referrerPolicy="no-referrer"
            />
          )}
          {!hasImage && (
            <canvas
              className="tcl-preview-placeholder"
              width={size.width}
              height={size.height}
              aria-hidden="true"
            />
          )}
        </span>
        {showDestination && (
          <span className="tcl-chat-link tcl-preview-destination">{destination}</span>
        )}
      </a>
    );
  }
  const { error } = display;
  const hasStatus = display.primary === 'access' || error !== undefined;
  const statusKey = error ? errorLabels[error] : 'previewAccessHint';
  return (
    <>
      <PreviewControls
        prompt={display}
        purpose={source.purpose}
        requestHost={source.requestUrl.host}
        describedBy={hasStatus ? statusId : undefined}
        onChoose={onChoose}
      />
      {hasStatus && (
        <span id={statusId} className="tcl-preview-status" role={error ? 'status' : undefined}>
          {message(statusKey, sizeLimits[statusKey])}
        </span>
      )}
    </>
  );
}
