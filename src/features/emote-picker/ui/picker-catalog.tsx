import { use, useLayoutEffect } from 'react';
import type { Translate } from '@/shared/i18n';
import { availableRecentEmotes, emoteProviders } from '@/entities/emote';
import type { EmoteScope, EmoteSelection } from '@/entities/emote';
import { GROUP_PAGE_SIZE } from '../model/palette-types';
import type {
  PickerGroup,
  PickerPage,
  PickerState,
  TwitchCatalogRequest,
} from '../model/palette-types';
import { CatalogPage } from './catalog-page';

function sourceGroups(state: PickerState, scope: EmoteScope, searching: boolean): PickerGroup[] {
  const { provider, catalog, recentEmotes } = state;
  if (!provider || provider === 'twitch') return [];
  if (searching) {
    return emoteProviders.flatMap((source) =>
      catalog.groups.filter((group) => group.provider === source),
    );
  }
  const visible: PickerGroup[] = catalog.groups.filter(
    (group) => group.provider === provider && group.scope === scope,
  );
  const recent = availableRecentEmotes(recentEmotes, provider, catalog.byCode);
  if (recent.length) visible.unshift({ id: `${provider}-recent`, scope: 'recent', emotes: recent });
  return visible;
}

function catalogPages(
  groups: readonly PickerGroup[],
  needle: string,
  limits: PickerState['limits'],
): PickerPage[] {
  const pages: PickerPage[] = [];
  for (const group of groups) {
    let { emotes } = group;
    if (needle) {
      emotes = emotes.filter((emote) => emote.code.toLowerCase().includes(needle));
      if (!emotes.length) continue;
    }
    const limit = limits.get(group.id) ?? GROUP_PAGE_SIZE;
    let nextOffset: number | undefined;
    if (emotes.length > limit) nextOffset = limit;
    pages.push({ ...group, emotes: emotes.slice(0, limit), nextOffset });
  }
  return pages;
}

function CatalogPages({
  pages,
  animated,
  message,
  onInsert,
  observePageEnds,
}: {
  pages: readonly PickerPage[];
  animated: boolean;
  message: Translate;
  onInsert: (emote: EmoteSelection) => void;
  observePageEnds: () => (() => void) | undefined;
}) {
  useLayoutEffect(() => {
    if (pages.some((page) => page.nextOffset !== undefined)) return observePageEnds();
  }, [pages, observePageEnds]);

  return pages.map((page) => (
    <CatalogPage
      key={page.id}
      page={page}
      animated={animated}
      message={message}
      onInsert={onInsert}
    />
  ));
}

export function PickerCatalog({
  state,
  twitchCatalog,
  scope,
  needle,
  onInsert,
  onRetry,
  observePageEnds,
  openNativeTwitch,
}: {
  state: PickerState;
  twitchCatalog?: TwitchCatalogRequest;
  scope: EmoteScope;
  needle: string;
  onInsert: (emote: EmoteSelection) => void;
  onRetry: (attempt: TwitchCatalogRequest) => void;
  observePageEnds: () => (() => void) | undefined;
  openNativeTwitch: () => void;
}) {
  const { message } = state;
  let groups: readonly PickerGroup[];
  if (state.provider === 'twitch' && twitchCatalog) {
    const result = use(twitchCatalog.result);
    if (result.status === 'failed') {
      return (
        <>
          <p className="empty" role="status">
            {message('emoteTwitchLoadFailed')}
          </p>
          <div className="catalog-actions">
            <button type="button" onClick={() => onRetry(twitchCatalog)}>
              {message('emoteRetry')}
            </button>
            <button type="button" onClick={openNativeTwitch}>
              {message('emoteNativeTwitchMenu')}
            </button>
          </div>
        </>
      );
    }
    groups = result.groups;
  } else {
    groups = sourceGroups(state, scope, needle !== '');
  }

  const pages = catalogPages(groups, needle, state.limits);
  if (!pages.length) {
    let label = message('emoteUnavailable');
    if (needle) label = message('emoteNoMatches');
    return (
      <p className="empty" role="status">
        {label}
      </p>
    );
  }
  return (
    <CatalogPages
      pages={pages}
      animated={state.settings.animatedEmotes}
      message={message}
      onInsert={onInsert}
      observePageEnds={observePageEnds}
    />
  );
}
