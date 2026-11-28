import { Suspense } from 'react';
import type { FormEvent, KeyboardEvent } from 'react';
import { useStore } from 'zustand';
import { CloseButton } from '@/shared/ui/close-button';
import { useI18n } from '@/shared/ui/i18n';
import { emoteScopes } from '@/entities/emote';
import type { EmoteScope, EmoteSelection } from '@/entities/emote';
import { pickerProviders } from '../model/palette-types';
import type { PickerProvider, PickerStore, TwitchCatalogRequest } from '../model/palette-types';
import { ProviderButton } from './provider-button';
import { PickerIcon } from './picker-icons';
import { PickerCatalog } from './picker-catalog';
import { groupTitleKeys } from './group-title-keys';

const scopeLabels = { channel: 'emoteChannel', global: 'emoteGlobal' } as const;

interface EmotePaletteViewProps {
  store: PickerStore;
  twitchCatalog?: TwitchCatalogRequest;
  onKey: (event: KeyboardEvent<HTMLDivElement>) => void;
  onSearch: (query: string) => void;
  onSelectProvider: (provider: PickerProvider) => void;
  onSelectScope: (scope: EmoteScope) => void;
  onAvatarError: (url: string) => void;
  onInsert: (emote: EmoteSelection) => void;
  onRetry: (attempt: TwitchCatalogRequest) => void;
  observePageEnds: () => (() => void) | undefined;
  dismiss: () => void;
  openNativeTwitch: () => void;
}

export function EmotePaletteView({
  store,
  twitchCatalog,
  onKey,
  onSearch,
  onSelectProvider,
  onSelectScope,
  onAvatarError,
  onInsert,
  onRetry,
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
  let catalogKey = 'external';
  let searchLabel = message('emoteSearch');
  let twitchAttribute: '' | undefined;
  if (twitch) {
    searchLabel = message('emoteSearchTwitch');
    twitchAttribute = '';
    catalogKey = 'twitch-' + twitchCatalog?.attempt;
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
          <Suspense
            key={catalogKey}
            fallback={
              <p className="empty" role="status">
                {message('emoteTwitchLoading')}
              </p>
            }
          >
            <PickerCatalog
              state={state}
              twitchCatalog={twitchCatalog}
              scope={scope}
              needle={needle}
              onInsert={onInsert}
              onRetry={onRetry}
              observePageEnds={observePageEnds}
              openNativeTwitch={openNativeTwitch}
            />
          </Suspense>
        </div>
      </div>
    </div>
  );
}
