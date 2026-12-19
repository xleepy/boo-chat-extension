import { useState } from 'react';
import type { MouseEvent } from 'react';
import { isRecord } from '@/shared/lib/validation';
import { useI18n } from '@/shared/ui/i18n';

const settingsName = chrome.runtime.getManifest().name;

async function openSettingsPage(): Promise<void> {
  const reply: unknown = await chrome.runtime.sendMessage({ type: 'open-options' });
  if (!isRecord(reply) || reply.ok !== true) {
    throw new Error('Options page unavailable');
  }
}

export function ChatSettingsButton({ openDialog }: { openDialog: () => void }) {
  const { language, message } = useI18n();
  const [failed, setFailed] = useState(false);
  let label = settingsName;
  if (failed) {
    label = message('settingsOpenFailed');
  }

  async function openSettings(event: MouseEvent<HTMLButtonElement>): Promise<void> {
    if (!event.isTrusted) {
      return;
    }
    try {
      openDialog();
    } catch {
      try {
        await openSettingsPage();
      } catch {
        setFailed(true);
      }
    }
  }

  return (
    <button
      type="button"
      className="tcl-chat-options"
      lang={language}
      aria-haspopup="dialog"
      onClick={openSettings}
    >
      <picture className="tcl-chat-options-mascot">
        <source
          media="(prefers-reduced-motion: reduce)"
          srcSet={chrome.runtime.getURL('icons/settings-mascot.png')}
        />
        <img
          src={chrome.runtime.getURL('icons/settings-mascot.gif')}
          alt=""
          width={36}
          height={28}
        />
      </picture>
      {label}
    </button>
  );
}
