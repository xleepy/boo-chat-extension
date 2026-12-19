import { useCallback, useEffect, useId, useRef, useState } from 'react';
import type { MouseEvent } from 'react';
import { flushSync } from 'react-dom';
import { approveLegacyImport, watchLegacyImport } from '@/entities/settings';
import type { LegacyImportResult, SettingKey, Settings } from '@/entities/settings';
import type { MessageKey } from '@/shared/i18n';
import { useI18n } from '@/shared/ui/i18n';
import { settingLabel, settingValueLabel } from '../model/setting-labels';

type Review =
  | { status: 'ready' | 'saving' | 'failed'; settings: Partial<Settings> }
  | { status: LegacyImportResult };

const notices: Partial<Record<Review['status'], MessageKey>> = {
  failed: 'settingsSaveFailed',
  unconfirmed: 'settingsLegacyImportUnconfirmed',
  imported: 'settingsSaved',
  empty: 'settingsLegacyImportNoChanges',
};

function LegacyImportValues({ settings }: { settings: Partial<Settings> }) {
  const { message } = useI18n();
  const keys = Object.keys(settings) as SettingKey[];
  return (
    <dl tabIndex={0}>
      {keys.map((name) => {
        const value = settings[name];
        if (value === undefined) {
          return null;
        }
        return (
          <div key={name}>
            <dt>{settingLabel(name, message)}</dt>
            <dd>{settingValueLabel(name, value, message)}</dd>
          </div>
        );
      })}
    </dl>
  );
}

export function LegacyImportReview() {
  const { message } = useI18n();
  const reviewId = useId();
  const [pending, setPending] = useState<Partial<Settings>>();
  const [review, setReview] = useState<Review>();
  const reviewButton = useRef<HTMLButtonElement>(null);
  const resultNotice = useRef<HTMLParagraphElement>(null);
  useEffect(() => watchLegacyImport(setPending), []);

  const setReviewButton = useCallback((button: HTMLButtonElement | null) => {
    const previousButton = reviewButton.current;
    const notice = resultNotice.current;
    if (!button && previousButton?.matches(':focus') && notice?.textContent) {
      notice.focus();
    }
    reviewButton.current = button;
  }, []);

  let reviewed: Partial<Settings> | undefined;
  if (review && 'settings' in review) {
    reviewed = review.settings;
  }
  const status = review?.status ?? 'ready';
  const expanded = reviewed !== undefined;
  const saving = status === 'saving';
  const canOpen = status === 'ready' || status === 'empty';
  const canReview = expanded || (pending !== undefined && canOpen);
  const notice = notices[status];
  if (!canReview && !notice) {
    return null;
  }

  function toggleReview(): void {
    if (expanded) {
      setReview(undefined);
    } else if (pending) {
      setReview({ status: 'ready', settings: pending });
    }
  }

  async function approve(event: MouseEvent<HTMLButtonElement>): Promise<void> {
    if (!event.isTrusted || !reviewed || saving) {
      return;
    }
    const confirmButton = event.currentTarget;
    setReview({ status: 'saving', settings: reviewed });
    let result: LegacyImportResult;
    try {
      result = await approveLegacyImport(reviewed);
    } catch {
      setReview({ status: 'failed', settings: reviewed });
      return;
    }

    if (confirmButton.ownerDocument.activeElement !== confirmButton) {
      setReview({ status: result });
      return;
    }
    flushSync(() => {
      setReview({ status: result });
    });
    (reviewButton.current ?? resultNotice.current)?.focus();
  }

  let toggle;
  if (canReview) {
    toggle = (
      <button
        type="button"
        ref={setReviewButton}
        onClick={toggleReview}
        aria-expanded={expanded}
        aria-controls={reviewId}
        disabled={saving}
      >
        {message('settingsLegacyImportTitle')}
      </button>
    );
  }
  let preview;
  if (reviewed) {
    preview = (
      <>
        <p>{message('settingsLegacyImportHelp')}</p>
        <LegacyImportValues settings={reviewed} />
        <button type="button" onClick={approve} aria-disabled={saving}>
          {message('settingsLegacyImportConfirm')}
        </button>
      </>
    );
  }
  let statusMessage = '';
  if (notice) {
    statusMessage = message(notice);
  }

  return (
    <section className="settings-legacy-import">
      {toggle}
      <div id={reviewId} hidden={!expanded}>
        {preview}
      </div>
      <p ref={resultNotice} role="status" tabIndex={-1}>
        {statusMessage}
      </p>
    </section>
  );
}
