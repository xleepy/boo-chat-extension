import { useLayoutEffect } from 'react';
import type { FormEvent, KeyboardEvent, ReactNode } from 'react';
import { useStore } from 'zustand';
import { useShallow } from 'zustand/react/shallow';
import { CloseButton } from '@/shared/ui/close-button';
import { useI18n } from '@/shared/ui/i18n';
import { emoteScopes } from '@/entities/emote';
import type { EmoteScope } from '@/entities/emote';
import { pickerProviders, pickerScope } from '../model/palette-types';
import type { PickerProvider, PickerState, PickerStore } from '../model/palette-types';
import { ProviderButton } from './provider-button';
import { PickerIcon } from './picker-icons';
import { groupTitleKeys } from './group-title-keys';

const scopeLabels = { channel: 'emoteChannel', global: 'emoteGlobal' } as const;

function selectControls(state: PickerState) {
  const { provider, query, avatar } = state;
  return { provider, query, avatar, scope: pickerScope(state) };
}

function selectEnabledProviders({ settings }: PickerState) {
  return pickerProviders.filter((source) => source === 'twitch' || settings[source]);
}

interface EmotePaletteViewProps {
  store: PickerStore;
  onKey: (event: KeyboardEvent<HTMLDivElement>) => void;
  onSearch: (query: string) => void;
  onProvidersChanged: () => void;
  onSelectProvider: (provider: PickerProvider) => void;
  onSelectScope: (scope: EmoteScope) => void;
  onAvatarError: (url: string) => void;
  dismiss: () => void;
  children: ReactNode;
}

export function EmotePaletteView({
  store,
  onKey,
  onSearch,
  onProvidersChanged,
  onSelectProvider,
  onSelectScope,
  onAvatarError,
  dismiss,
  children,
}: EmotePaletteViewProps) {
  const { provider, query, avatar, scope } = useStore(store, useShallow(selectControls));
  const enabledProviders = useStore(store, useShallow(selectEnabledProviders));
  useLayoutEffect(() => onProvidersChanged(), [enabledProviders, onProvidersChanged]);
  const { message } = useI18n();
  const twitch = provider === 'twitch';
  const searching = query.trim() !== '';
  const showScopes = !searching && !twitch;
  let searchLabel = message('emoteSearch');
  let twitchAttribute: '' | undefined;
  if (twitch) {
    searchLabel = message('emoteSearchTwitch');
    twitchAttribute = '';
  }

  function handleSearch(event: FormEvent<HTMLInputElement>): void {
    onSearch(event.currentTarget.value);
  }

  return (
    <div className="menu" role="dialog" aria-label={message('emoteMenu')} onKeyDown={onKey}>
      <header>
        <label className="search">
          <PickerIcon name="search" />
          <input
            type="search"
            aria-label={searchLabel}
            placeholder={searchLabel}
            autoComplete="off"
            spellCheck={false}
            value={query}
            onInput={handleSearch}
          />
        </label>
        <CloseButton
          label={message('emoteCloseMenu')}
          title={message('emoteClose')}
          dismiss={dismiss}
          className="close"
          icon={<PickerIcon name="close" />}
        />
      </header>
      <div className="body" data-twitch={twitchAttribute}>
        <div className="sources" role="group" aria-label={message('emoteSources')}>
          {pickerProviders.map((source) => {
            const isSelected = (twitch || !searching) && source === provider;
            const enabled = enabledProviders.includes(source);
            return (
              <ProviderButton
                key={source}
                provider={source}
                enabled={enabled}
                selected={isSelected}
                avatar={avatar}
                onSelect={onSelectProvider}
                onAvatarError={onAvatarError}
              />
            );
          })}
        </div>
        {showScopes && (
          <div className="scopes" role="group" aria-label={message('emoteSetType')}>
            {emoteScopes.map((option) => (
              <button
                key={option}
                className="scope"
                type="button"
                title={message(groupTitleKeys[option])}
                aria-controls="tcl-menu-catalog"
                aria-pressed={scope === option}
                onClick={() => onSelectScope(option)}
              >
                <PickerIcon name={option} /> {message(scopeLabels[option])}
              </button>
            ))}
          </div>
        )}
        <div
          className="catalog"
          id="tcl-menu-catalog"
          role="group"
          aria-label={message('emoteSets')}
        >
          {children}
        </div>
      </div>
    </div>
  );
}
