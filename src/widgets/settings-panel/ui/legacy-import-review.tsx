import { use, useState } from 'react';
import type { MouseEvent } from 'react';
import { approveLegacyImport } from '@/entities/settings';
import type { Settings } from '@/entities/settings';
import { useI18n } from '@/shared/ui/i18n';

export function LegacyImportReview({
  pending,
}: {
  pending: Promise<Partial<Settings> | undefined>;
}) {
  const settings = use(pending);
  const { message } = useI18n();
  const [status, setStatus] = useState<'ready' | 'saving' | 'saved' | 'failed'>('ready');
  if (!settings) {
    return null;
  }
  if (status === 'saved') {
    return <p role="status">{message('settingsSaved')}</p>;
  }

  async function approve(event: MouseEvent<HTMLButtonElement>): Promise<void> {
    if (!event.isTrusted || !settings || status === 'saving') {
      return;
    }
    setStatus('saving');
    try {
      await approveLegacyImport(settings);
      setStatus('saved');
    } catch {
      setStatus('failed');
    }
  }

  return (
    <details className="settings-legacy-import">
      <summary>{message('settingsLegacyImportTitle')}</summary>
      <p>{message('settingsLegacyImportHelp')}</p>
      <pre>{JSON.stringify(settings, null, 2)}</pre>
      <button type="button" onClick={approve} disabled={status === 'saving'}>
        {message('settingsLegacyImportConfirm')}
      </button>
      {status === 'failed' && <p role="status">{message('settingsSaveFailed')}</p>}
    </details>
  );
}
