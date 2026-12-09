import { useId, useRef, useState } from 'react';
import type { FocusEvent, KeyboardEvent, MouseEvent, ReactNode } from 'react';
import { flushSync } from 'react-dom';
import type { MessageKey } from '@/shared/i18n';
import { useI18n } from '@/shared/ui/i18n';

export type PreviewAction = 'once' | 'remember' | 'access';
export type PreviewPhase = 'waiting' | 'authorizing' | 'saving' | 'loading' | 'ready';
export interface PreviewSize {
  readonly width: number;
  readonly height: number;
}

interface PreviewControlsProps {
  phase: Exclude<PreviewPhase, 'ready'>;
  purpose: 'image' | 'link';
  requestHost: string;
  needsSiteAccess: boolean;
  canRemember: boolean;
  onChoose: (action: PreviewAction, event: MouseEvent['nativeEvent']) => void;
}

const primaryLabels = {
  waiting: 'previewShowOnce',
  authorizing: 'previewAuthorizing',
  saving: 'previewSaving',
  loading: 'previewLoading',
} as const;
const rememberLabels = {
  image: 'previewRememberSite',
  link: 'previewRememberLinkSite',
} as const;

function PreviewControls({
  phase,
  purpose,
  requestHost,
  needsSiteAccess,
  canRemember,
  onChoose,
}: PreviewControlsProps) {
  const { message } = useI18n();
  const [menuOpen, setMenuOpen] = useState(false);
  const menuId = useId();
  const primary = useRef<HTMLButtonElement>(null);
  const toggle = useRef<HTMLButtonElement>(null);
  const remember = useRef<HTMLButtonElement>(null);
  const isBusy = phase !== 'waiting';
  const showMenu = canRemember && !isBusy && !needsSiteAccess;
  let primaryAction: Exclude<PreviewAction, 'remember'> = 'once';
  let primaryText = message(primaryLabels[phase]);
  if (needsSiteAccess) {
    primaryAction = 'access';
    if (!isBusy) {
      primaryText = message('previewRequestSiteAccess', [requestHost]);
    }
  }

  function choosePrimary(event: MouseEvent<HTMLButtonElement>): void {
    onChoose(primaryAction, event.nativeEvent);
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
    if (!menuOpen || event.key !== 'Escape') {
      return;
    }
    event.preventDefault();
    event.stopPropagation();
    setMenuOpen(false);
    toggle.current?.focus({ preventScroll: true });
  }

  let menu: ReactNode;
  let controlsId: string | undefined;
  if (showMenu && menuOpen) {
    controlsId = menuId;
    menu = (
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
    );
  }
  let options: ReactNode;
  if (showMenu) {
    options = (
      <button
        ref={toggle}
        type="button"
        className="tcl-preview-action tcl-preview-more"
        aria-label={message('previewMoreOptions')}
        aria-expanded={menuOpen}
        aria-controls={controlsId}
        onClick={toggleMenu}
      >
        ⋯
      </button>
    );
  }

  return (
    <span className="tcl-preview-banner" onBlur={closeOnBlur} onKeyDown={closeOnEscape}>
      <span className="tcl-preview-label">{message('previewLabel')}</span>
      <button
        ref={primary}
        type="button"
        className="tcl-preview-action"
        data-tcl-action={primaryAction}
        aria-disabled={isBusy}
        onClick={choosePrimary}
      >
        {primaryText}
      </button>
      {options}
      {menu}
    </span>
  );
}

export function LinkPreviewView({
  phase,
  purpose,
  statusKey,
  href,
  targetHost,
  requestHost,
  needsSiteAccess,
  canRemember,
  imageUrl,
  imageSize,
  showDestination,
  onChoose,
}: Omit<PreviewControlsProps, 'phase'> & {
  phase: PreviewPhase;
  statusKey?: MessageKey;
  href: string;
  targetHost: string;
  // Without an image URL, the ready preview keeps the image's space with a blank placeholder.
  imageUrl?: string;
  imageSize?: PreviewSize;
  showDestination: boolean;
}) {
  const { message } = useI18n();

  if (phase === 'ready') {
    const destination = message('previewOpenSite', [targetHost]);
    const hasImage = imageUrl !== undefined;
    return (
      <a
        className="tcl-preview-link"
        href={href}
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
          {!hasImage && imageSize && (
            <canvas
              className="tcl-preview-placeholder"
              width={imageSize.width}
              height={imageSize.height}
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
  return (
    <>
      <PreviewControls
        phase={phase}
        purpose={purpose}
        requestHost={requestHost}
        needsSiteAccess={needsSiteAccess}
        canRemember={canRemember}
        onChoose={onChoose}
      />
      {statusKey && (
        <span className="tcl-preview-status" role="status">
          {message(statusKey)}
        </span>
      )}
    </>
  );
}
