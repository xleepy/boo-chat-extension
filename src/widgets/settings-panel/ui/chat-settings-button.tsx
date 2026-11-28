import { useState } from 'react';
import type { MouseEvent } from 'react';
import { getCurrentLocale } from '@/shared/i18n';
import { isRecord } from '@/shared/lib/validation';
import { openSettingsDialog } from '../lib/settings-dialog';

const settingsName = chrome.runtime.getManifest().name;

async function openSettingsPage(): Promise<void> {
  const reply: unknown = await chrome.runtime.sendMessage({ type: 'open-options' });
  if (!isRecord(reply) || reply.ok !== true) throw new Error('Options page unavailable');
}

export function ChatSettingsButton({
  opener,
  language,
}: {
  opener: HTMLElement;
  language: string;
}) {
  const [failure, setFailure] = useState<{ language: string; label: string }>();
  async function openSettings(event: MouseEvent<HTMLButtonElement>): Promise<void> {
    if (!event.isTrusted) return;
    try {
      openSettingsDialog(opener);
    } catch {
      try {
        await openSettingsPage();
      } catch {
        const { language, message } = getCurrentLocale();
        setFailure({
          language,
          label: message('settingsOpenFailed'),
        });
      }
    }
  }

  return (
    <button
      type="button"
      className="tcl-chat-options"
      lang={failure?.language ?? language}
      aria-haspopup="dialog"
      onClick={openSettings}
    >
      {failure?.label ?? settingsName}
    </button>
  );
}
