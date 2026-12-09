import { useId, useRef, useState } from 'react';
import type { FocusEvent, KeyboardEvent, MouseEvent } from 'react';
import { flushSync } from 'react-dom';
import type { MessageKey } from '@/shared/i18n';
import { useI18n } from '@/shared/ui/i18n';

export type PreviewAction = 'once' | 'remember' | 'access';
export interface PreviewSize {
  readonly width: number;
  readonly height: number;
}

interface PreviewControlsContent {
  kind: 'controls';
  label: MessageKey;
  action?: Exclude<PreviewAction, 'remember'>;
  remember?: 'image' | 'link';
  status?: MessageKey;
}

interface PreviewPictureContent {
  kind: 'picture';
  size: PreviewSize;
  // Without an image URL, a placeholder keeps the preview's space.
  imageUrl?: string;
}

export type PreviewContent = PreviewControlsContent | PreviewPictureContent;

interface PreviewLinkProps {
  href: string;
  targetHost: string;
  showDestination: boolean;
}

interface PreviewControlsProps {
  preview: PreviewControlsContent;
  requestHost: string;
  onChoose: (action: PreviewAction, event: MouseEvent['nativeEvent']) => void;
}

const rememberLabels = {
  image: 'previewRememberSite',
  link: 'previewRememberLinkSite',
} as const;

function PreviewControls({ preview, requestHost, onChoose }: PreviewControlsProps) {
  const { message } = useI18n();
  const [menuOpen, setMenuOpen] = useState(false);
  const menuId = useId();
  const primary = useRef<HTMLButtonElement>(null);
  const toggle = useRef<HTMLButtonElement>(null);
  const remember = useRef<HTMLButtonElement>(null);
  const { action, label, remember: rememberPurpose, status } = preview;
  const showMenu = rememberPurpose !== undefined && menuOpen;

  function choosePrimary(event: MouseEvent<HTMLButtonElement>): void {
    if (!action) {
      return;
    }
    onChoose(action, event.nativeEvent);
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
    <>
      <span className="tcl-preview-banner" onBlur={closeOnBlur} onKeyDown={closeOnEscape}>
        <span className="tcl-preview-label">{message('previewLabel')}</span>
        <button
          ref={primary}
          type="button"
          className="tcl-preview-action"
          data-tcl-action={action}
          aria-disabled={action === undefined}
          onClick={choosePrimary}
        >
          {message(label, [requestHost])}
        </button>
        {rememberPurpose && (
          <button
            ref={toggle}
            type="button"
            className="tcl-preview-action tcl-preview-more"
            aria-label={message('previewMoreOptions')}
            aria-expanded={showMenu}
            aria-controls={(showMenu && menuId) || undefined}
            onClick={toggleMenu}
          >
            ⋯
          </button>
        )}
        {showMenu && (
          <span className="tcl-preview-menu" id={menuId}>
            <button
              ref={remember}
              type="button"
              className="tcl-preview-action"
              data-tcl-action="remember"
              onClick={chooseRemember}
            >
              {message(rememberLabels[rememberPurpose], [requestHost])}
            </button>
          </span>
        )}
      </span>
      {status && (
        <span className="tcl-preview-status" role="status">
          {message(status)}
        </span>
      )}
    </>
  );
}

function PreviewPicture({
  preview,
  href,
  targetHost,
  showDestination,
}: PreviewLinkProps & { preview: PreviewPictureContent }) {
  const { message } = useI18n();
  const { imageUrl, size } = preview;
  const hasImage = imageUrl !== undefined;
  const destination = message('previewOpenSite', [targetHost]);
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

export function LinkPreviewView({
  preview,
  href,
  targetHost,
  requestHost,
  showDestination,
  onChoose,
}: Omit<PreviewControlsProps, 'preview'> & PreviewLinkProps & { preview: PreviewContent }) {
  const showControls = preview.kind === 'controls';
  return (
    <>
      {showControls && (
        <PreviewControls preview={preview} requestHost={requestHost} onChoose={onChoose} />
      )}
      {!showControls && (
        <PreviewPicture
          preview={preview}
          href={href}
          targetHost={targetHost}
          showDestination={showDestination}
        />
      )}
    </>
  );
}
