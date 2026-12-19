import { useLayoutEffect } from 'react';
import { useStore } from 'zustand';
import { useShallow } from 'zustand/react/shallow';
import { useI18n } from '@/shared/ui/i18n';
import { availableRecentEmotes, emoteProviders } from '@/entities/emote';
import type { EmoteGroup, EmoteScope, EmoteSelection } from '@/entities/emote';
import { GROUP_PAGE_SIZE, pickerScope } from '../model/palette-types';
import type {
  PickerGroup,
  PickerPage,
  PickerState,
  PickerStore,
  TwitchCatalog,
} from '../model/palette-types';
import { CatalogPage } from './catalog-page';

function selectCatalog(state: PickerState) {
  const { provider, query, settings, limits } = state;
  const page = { limits, needle: query.trim().toLowerCase(), animated: settings.animatedEmotes };
  if (provider === 'twitch') {
    return { ...page, provider, twitchCatalog: state.twitchCatalog } as const;
  }
  return {
    ...page,
    provider,
    scope: pickerScope(state),
    emotes: state.emotes,
    recentEmotes: state.recentEmotes,
  } as const;
}

function sourceGroups(
  state: Pick<PickerState, 'provider' | 'emotes' | 'recentEmotes'>,
  scope: EmoteScope,
  searching: boolean,
) {
  const {
    provider,
    emotes: { catalog, status },
    recentEmotes,
  } = state;
  let groups: EmoteGroup[];
  if (searching) {
    groups = emoteProviders.flatMap((source) =>
      catalog.groups.filter((group) => group.provider === source),
    );
  } else {
    groups = catalog.groups.filter((group) => group.provider === provider && group.scope === scope);
  }

  let loading = false;
  let failed = false;
  const visible: PickerGroup[] = [];
  for (const group of groups) {
    const setStatus = status[group.provider][group.scope];
    if (setStatus === 'loading') {
      loading = true;
    }
    if (setStatus === 'failed') {
      failed = true;
    }
    if (setStatus === 'ready' || group.emotes.length) {
      visible.push(group);
    }
  }
  if (!searching && provider && provider !== 'twitch') {
    const recent = availableRecentEmotes(recentEmotes, provider, catalog);
    if (recent.length) {
      visible.unshift({ id: `${provider}-recent`, scope: 'recent', emotes: recent });
    }
  }
  return { groups: visible, loading, failed };
}

function catalogPages(
  groups: readonly PickerGroup[],
  needle: string,
  limits: PickerState['limits'],
): PickerPage[] {
  const pages: PickerPage[] = [];
  for (const group of groups) {
    const limit = limits.get(group.id) ?? GROUP_PAGE_SIZE;
    let { emotes } = group;
    if (needle) {
      // One extra match tells us whether to offer another page.
      emotes = emotes
        .values()
        .filter((emote) => emote.code.toLowerCase().includes(needle))
        .take(limit + 1)
        .toArray();
      if (!emotes.length) {
        continue;
      }
    }
    let nextOffset: number | undefined;
    if (emotes.length > limit) {
      nextOffset = limit;
    }
    pages.push({ ...group, emotes: emotes.slice(0, limit), nextOffset });
  }
  return pages;
}

function CatalogPages({
  pages,
  animated,
  onInsert,
  observePageEnds,
}: {
  pages: readonly PickerPage[];
  animated: boolean;
  onInsert: (emote: EmoteSelection) => void;
  observePageEnds: () => (() => void) | undefined;
}) {
  useLayoutEffect(() => {
    if (pages.some((page) => page.nextOffset !== undefined)) {
      return observePageEnds();
    }
  }, [pages, observePageEnds]);

  return pages.map((page) => (
    <CatalogPage key={page.id} page={page} animated={animated} onInsert={onInsert} />
  ));
}

export function PickerCatalog({
  store,
  onInsert,
  onRetryTwitch,
  onRetrySets,
  observePageEnds,
  openNativeTwitch,
}: {
  store: PickerStore;
  onInsert: (emote: EmoteSelection) => void;
  onRetryTwitch: (previous: TwitchCatalog) => void;
  onRetrySets: () => void;
  observePageEnds: () => (() => void) | undefined;
  openNativeTwitch: () => void;
}) {
  const { message } = useI18n();
  const state = useStore(store, useShallow(selectCatalog));
  const { needle, animated, limits } = state;
  let groups: readonly PickerGroup[];
  let loading = false;
  let failed = false;
  if (state.provider === 'twitch') {
    const catalog = state.twitchCatalog;
    if (!catalog || catalog.status === 'loading') {
      return (
        <p className="empty" role="status">
          {message('emoteTwitchLoading')}
        </p>
      );
    }
    if (catalog.status === 'failed') {
      return (
        <>
          <p className="empty" role="status">
            {message('emoteTwitchLoadFailed')}
          </p>
          <div className="catalog-actions">
            <button type="button" onClick={() => onRetryTwitch(catalog)}>
              {message('emoteRetry')}
            </button>
            <button type="button" onClick={openNativeTwitch}>
              {message('emoteNativeTwitchMenu')}
            </button>
          </div>
        </>
      );
    }
    groups = catalog.groups;
  } else {
    ({ groups, loading, failed } = sourceGroups(state, state.scope, needle !== ''));
  }

  const pages = catalogPages(groups, needle, limits);
  if (!pages.length && !loading && !failed) {
    let label = message('emoteUnavailable');
    if (needle) {
      label = message('emoteNoMatches');
    }
    return (
      <p className="empty" role="status">
        {label}
      </p>
    );
  }
  return (
    <>
      {loading && (
        <p className="empty" role="status">
          {message('emoteLoading')}
        </p>
      )}
      {failed && (
        <>
          <p className="empty" role="status">
            {message('emoteLoadFailed')}
          </p>
          <div className="catalog-actions">
            <button type="button" onClick={onRetrySets}>
              {message('emoteRetry')}
            </button>
          </div>
        </>
      )}
      <CatalogPages
        pages={pages}
        animated={animated}
        onInsert={onInsert}
        observePageEnds={observePageEnds}
      />
    </>
  );
}
