import type { FocusEvent, KeyboardEvent, MouseEvent, PointerEvent } from 'react';
import type { PreviewSitePurpose } from '@/entities/preview-site';
import type { MessageKey } from '@/shared/i18n';
import { useI18n } from '@/shared/ui/i18n';

const actions = [
  {
    id: 'once',
    labels: { image: 'previewShowOnce', link: 'previewCheckLinkOnce' },
    path: 'M2.5 12c2.1-4 5.5-6 9.5-6s7.4 2 9.5 6c-2.1 4-5.5 6-9.5 6s-7.4-2-9.5-6Z M12 9a3 3 0 1 0 0 6 3 3 0 0 0 0-6Z',
  },
  {
    id: 'remember',
    labels: { image: 'previewRememberSite', link: 'previewRememberLinkSite' },
    path: 'M12 3 20 6v5c0 4.6-2.8 7.8-8 10-5.2-2.2-8-5.4-8-10V6Z M9 12l2 2 4-4',
  },
] as const;

export type PreviewAction = (typeof actions)[number]['id'];
export type PreviewPhase = 'waiting' | 'loading' | 'ready' | 'failed';

interface PreviewActions {
  onChoose: (
    action: PreviewAction,
    button: HTMLButtonElement,
    event: MouseEvent['nativeEvent'],
  ) => void;
  onClearTouch: (button?: HTMLButtonElement) => void;
}

function PreviewActionButton({
  action,
  label,
  showLabel,
  disabled,
  onChoose,
  onClearTouch,
}: PreviewActions & {
  action: (typeof actions)[number];
  label: string;
  showLabel: boolean;
  disabled: boolean;
}) {
  function choose(event: MouseEvent<HTMLButtonElement>): void {
    onChoose(action.id, event.currentTarget, event.nativeEvent);
  }

  function restoreTooltip(event: PointerEvent<HTMLButtonElement>): void {
    event.currentTarget.removeAttribute('data-tcl-tooltip-dismissed');
  }

  function clearTooltip(event: FocusEvent<HTMLButtonElement>): void {
    event.currentTarget.removeAttribute('data-tcl-tooltip-dismissed');
    onClearTouch(event.currentTarget);
  }

  function dismissTooltip(event: KeyboardEvent<HTMLButtonElement>): void {
    if (event.key !== 'Escape') return;
    event.currentTarget.setAttribute('data-tcl-tooltip-dismissed', '');
    onClearTouch();
  }

  let content = (
    <svg viewBox="0 0 24 24" aria-hidden="true">
      <path d={action.path} />
    </svg>
  );
  if (showLabel) {
    content = <span>{label}</span>;
  }

  return (
    <button
      type="button"
      className="tcl-preview-action"
      data-tcl-action={action.id}
      aria-label={label}
      data-tcl-tooltip={label}
      disabled={disabled}
      onClick={choose}
      onPointerEnter={restoreTooltip}
      onBlur={clearTooltip}
      onKeyDown={dismissTooltip}
    >
      {content}
    </button>
  );
}

export function LinkPreviewView({
  phase,
  purpose,
  statusKey,
  href,
  targetHost,
  imageHost,
  imageUrl,
  showDestination,
  onChoose,
  onClearTouch,
}: PreviewActions & {
  phase: PreviewPhase;
  purpose: PreviewSitePurpose;
  statusKey?: MessageKey;
  href: string;
  targetHost: string;
  imageHost: string;
  imageUrl?: string;
  showDestination: boolean;
}) {
  const { message } = useI18n();
  const showActionLabels = purpose === 'link';
  const actionsDisabled = phase !== 'waiting';
  return (
    <>
      <span className="tcl-preview-skeleton" hidden={phase === 'ready' || phase === 'failed'}>
        <span className="tcl-preview-consent">
          <strong className="tcl-preview-site">{imageHost}</strong>
          <span className="tcl-preview-actions">
            {actions.map((action) => (
              <PreviewActionButton
                key={action.id}
                action={action}
                label={message(action.labels[purpose])}
                showLabel={showActionLabels}
                disabled={actionsDisabled}
                onChoose={onChoose}
                onClearTouch={onClearTouch}
              />
            ))}
          </span>
        </span>
      </span>
      <span className="tcl-preview-picture" hidden={phase !== 'ready'}>
        <img
          src={imageUrl}
          alt={message('previewImageAlt')}
          decoding="async"
          referrerPolicy="no-referrer"
        />
      </span>
      <span className="tcl-preview-status" role="status">
        {statusKey && message(statusKey)}
      </span>
      <a
        className="tcl-chat-link tcl-preview-destination"
        href={href}
        target="_blank"
        rel="noopener noreferrer"
        hidden={!showDestination}
      >
        {message('previewOpenSite', targetHost)}
      </a>
    </>
  );
}
