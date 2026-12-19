import { useId, useRef, useState } from 'react';
import type { FocusEvent, KeyboardEvent, MouseEvent } from 'react';
import { flushSync } from 'react-dom';
import type { MessageKey } from '@/shared/i18n';
import { useI18n } from '@/shared/ui/i18n';
import type { PreviewSize } from '../model/preview-loader';
import type { PreviewSource } from '../model/preview-source';

export type ChoosePreview = (
  action: 'once' | 'remember' | 'access',
  event: MouseEvent['nativeEvent'],
) => void;

interface PreviewControlsProps {
  phase: 'waiting' | 'saving' | 'loading' | 'access' | 'authorizing';
  purpose: 'image' | 'link';
  canRemember: boolean;
  requestHost: string;
  onChoose: ChoosePreview;
}

// A released image keeps its dimensions until it returns to view.
export type PreviewDisplay =
  | { phase: 'ready'; size: PreviewSize; imageUrl?: string }
  | { phase: PreviewControlsProps['phase']; statusKey?: MessageKey; canRemember?: boolean };

const primaryControls: Record<
  PreviewControlsProps['phase'],
  { label: MessageKey; action?: 'once' | 'access' }
> = {
  waiting: { label: 'previewShowOnce', action: 'once' },
  saving: { label: 'previewSaving' },
  loading: { label: 'previewLoading' },
  access: { label: 'previewRequestSiteAccess', action: 'access' },
  authorizing: { label: 'previewAuthorizing' },
};
const rememberLabels = {
  image: 'previewRememberSite',
  link: 'previewRememberLinkSite',
} as const;

function PreviewControls({
  phase,
  purpose,
  canRemember,
  requestHost,
  describedBy,
  onChoose,
}: PreviewControlsProps & { describedBy?: string }) {
  const { message } = useI18n();
  const [menuOpen, setMenuOpen] = useState(false);
  const menuId = useId();
  const primary = useRef<HTMLButtonElement>(null);
  const toggle = useRef<HTMLButtonElement>(null);
  const remember = useRef<HTMLButtonElement>(null);
  const { action, label } = primaryControls[phase];
  const showRemember = canRemember && phase === 'waiting';
  const showMenu = showRemember && menuOpen;
  const controlsId = showMenu ? menuId : undefined;

  function choosePrimary(event: MouseEvent<HTMLButtonElement>): void {
    if (action) {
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
  const { phase, statusKey, canRemember = false } = display;
  const showAccessHint = phase === 'access' && !statusKey;
  const describedBy = ((showAccessHint || statusKey) && statusId) || undefined;
  return (
    <>
      <PreviewControls
        phase={phase}
        purpose={source.purpose}
        canRemember={canRemember}
        requestHost={source.requestUrl.host}
        describedBy={describedBy}
        onChoose={onChoose}
      />
      {showAccessHint && (
        <span id={statusId} className="tcl-preview-status">
          {message('previewAccessHint')}
        </span>
      )}
      {statusKey && (
        <span id={statusId} className="tcl-preview-status" role="status">
          {message(statusKey)}
        </span>
      )}
    </>
  );
}
