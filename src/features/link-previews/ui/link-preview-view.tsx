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

  function choosePrimary(event: MouseEvent<HTMLButtonElement>): void {
    if (action && event.isTrusted) {
      retrying.current = action === 'retry';
      onChoose(action, event.nativeEvent);
    }
  }

  function chooseRemember(event: MouseEvent<HTMLButtonElement>): void {
    if (!event.isTrusted) {
      return;
    }
    primary.current?.focus({ preventScroll: true });
    setMenuOpen(false);
    onChoose('remember', event.nativeEvent);
  }

  function retryDirect(event: MouseEvent<HTMLButtonElement>): void {
    if (event.isTrusted) {
      retrying.current = true;
      primary.current?.focus({ preventScroll: true });
      onChoose('retry', event.nativeEvent);
    }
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
        onClick={choosePrimary}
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
          onClick={retryDirect}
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
            <span className="tcl-preview-menu" id={menuId}>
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
