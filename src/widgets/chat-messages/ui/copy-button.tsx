import { useState } from 'react';
import type { MouseEvent } from 'react';
import { useI18n } from '@/shared/ui/i18n';

const feedbackIcons = { chatCopied: '✓', chatCopyFailed: '!' };

export function CopyButton({ text }: { text: string }) {
  const { message } = useI18n();
  const [feedback, setFeedback] = useState<'chatCopied' | 'chatCopyFailed'>();
  const label = message('chatCopy');
  let status = '';
  if (feedback) status = message(feedback);

  function resetFeedback(): void {
    setFeedback(undefined);
  }

  async function copyMessage(event: MouseEvent<HTMLButtonElement>): Promise<void> {
    event.stopPropagation();
    try {
      await navigator.clipboard.writeText(text);
      setFeedback('chatCopied');
    } catch {
      setFeedback('chatCopyFailed');
    }
  }

  return (
    <>
      <button
        type="button"
        className="tcl-copy"
        title={status || label}
        aria-label={label}
        onPointerEnter={resetFeedback}
        onFocus={resetFeedback}
        onClick={copyMessage}
      >
        <span className="tcl-copy-icon" aria-hidden="true">
          {feedback && feedbackIcons[feedback]}
        </span>
      </button>
      <span className="tcl-copy-status" role="status">
        {status}
      </span>
    </>
  );
}
