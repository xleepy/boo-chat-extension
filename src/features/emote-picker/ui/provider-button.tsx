import type { MouseEvent, SyntheticEvent } from 'react';
import { useI18n } from '@/shared/ui/i18n';
import { emoteProviderNames } from '@/entities/emote';
import type { PickerProvider } from '../model/palette-types';
import { PickerIcon } from './picker-icons';

export function ProviderButton({
  provider,
  selected,
  enabled,
  avatar,
  onSelect,
  onAvatarError,
}: {
  provider: PickerProvider;
  selected: boolean;
  enabled: boolean;
  avatar?: string;
  onSelect: (provider: PickerProvider) => void;
  onAvatarError: (url: string) => void;
}) {
  const { message } = useI18n();
  let name: string;
  if (provider === 'twitch') {
    name = message('emoteTwitch');
  } else {
    name = emoteProviderNames[provider];
  }
  let label = name;
  if (!enabled) {
    label = message('emoteProviderDisabled', name);
  }
  const showAvatar = provider !== 'twitch' && enabled && Boolean(avatar);

  function chooseProvider(event: MouseEvent<HTMLButtonElement>): void {
    if (provider !== 'twitch' || event.isTrusted) {
      onSelect(provider);
    }
  }

  function handleAvatarError(event: SyntheticEvent<HTMLImageElement>): void {
    onAvatarError(event.currentTarget.src);
  }

  return (
    <button
      className="source"
      type="button"
      data-provider={provider}
      title={label}
      aria-label={label}
      aria-controls="tcl-menu-catalog"
      aria-pressed={selected}
      disabled={!enabled}
      onClick={chooseProvider}
    >
      {showAvatar && (
        <span className="source-avatar" aria-hidden="true">
          <img
            src={avatar}
            alt=""
            width={32}
            height={32}
            decoding="async"
            referrerPolicy="no-referrer"
            onError={handleAvatarError}
          />
          <span className="source-badge">
            <PickerIcon name={provider} />
          </span>
        </span>
      )}
      {!showAvatar && <PickerIcon name={provider} />}
    </button>
  );
}
