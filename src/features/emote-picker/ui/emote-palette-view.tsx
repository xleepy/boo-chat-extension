import type { FormEvent, KeyboardEvent } from 'react';
import { useStore } from 'zustand';
import { CloseButton } from '@/shared/ui/close-button';
import { useI18n } from '@/shared/ui/i18n';
import { emoteScopes } from '@/entities/emote';
import type { EmoteScope, EmoteSelection } from '@/entities/emote';
import { pickerProviders } from '../model/palette-types';
import type { PickerProvider, PickerStore, TwitchCatalog } from '../model/palette-types';
import { ProviderButton } from './provider-button';
import { PickerIcon } from './picker-icons';
import { PickerCatalog } from './picker-catalog';
import { groupTitleKeys } from './group-title-keys';

const scopeLabels = { channel: 'emoteChannel', global: 'emoteGlobal' } as const;

interface EmotePaletteViewProps {
  store: PickerStore;
  onKey: (event: KeyboardEvent<HTMLDivElement>) => void;
  onSearch: (query: string) => void;
  onSelectProvider: (provider: PickerProvider) => void;
  onSelectScope: (scope: EmoteScope) => void;
  onAvatarError: (url: string) => void;
  onInsert: (emote: EmoteSelection) => void;
  onRetryTwitch: (previous: TwitchCatalog) => void;
  onRetrySets: () => void;
  observePageEnds: () => (() => void) | undefined;
  dismiss: () => void;
  openNativeTwitch: () => void;
}

export function EmotePaletteView({
  store,
  onKey,
  onSearch,
  onSelectProvider,
  onSelectScope,
  onAvatarError,
  onInsert,
  onRetryTwitch,
  onRetrySets,
  observePageEnds,
  dismiss,
  openNativeTwitch,
}: EmotePaletteViewProps) {
  const state = useStore(store);
  const { settings, provider, query, avatar } = state;
  const { message } = useI18n();
  const twitch = provider === 'twitch';
  let defaultScope: EmoteScope = 'channel';
  if (provider === 'betterTTV') defaultScope = 'global';
  const scope = state.scope ?? defaultScope;
  const needle = query.trim().toLowerCase();
  const searching = needle !== '';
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
            const enabled = source === 'twitch' || settings[source];
            return (
              <ProviderButton
                key={source}
                provider={source}
                enabled={enabled}
                selected={(twitch || !searching) && source === provider}
                avatar={avatar}
                onSelect={onSelectProvider}
                onAvatarError={onAvatarError}
              />
            );
          })}
        </div>
        {!searching && !twitch && (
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
        <div className="catalog" id="tcl-menu-catalog" aria-label={message('emoteSets')}>
          <PickerCatalog
            state={state}
            scope={scope}
            needle={needle}
            onInsert={onInsert}
            onRetryTwitch={onRetryTwitch}
            onRetrySets={onRetrySets}
            observePageEnds={observePageEnds}
            openNativeTwitch={openNativeTwitch}
          />
        </div>
      </div>
    </div>
  );
}
