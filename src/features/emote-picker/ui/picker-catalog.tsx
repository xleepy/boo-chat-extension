import { useState } from 'react';
import { useStore } from 'zustand';
import { useShallow } from 'zustand/react/shallow';
import { useI18n } from '@/shared/ui/i18n';
import { availableRecentEmotes, emoteProviders } from '@/entities/emote';
import type { EmoteGroup, EmoteScope, EmoteSelection } from '@/entities/emote';
import { pageLimit, pickerScope } from '../model/palette-types';
import type {
  PageEnd,
  PickerGroup,
  PickerState,
  PickerStore,
  TwitchCatalog,
} from '../model/palette-types';
import { CatalogPage, createPageEndWatcher } from './catalog-page';

function selectCatalog(state: PickerState) {
  const { provider, query, settings } = state;
  const page = { needle: query.trim().toLowerCase(), animated: settings.animatedEmotes };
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

function matchingGroups(groups: readonly PickerGroup[], needle: string): readonly PickerGroup[] {
  if (!needle) {
    return groups;
  }
  const matches: PickerGroup[] = [];
  for (const group of groups) {
    const emotes = group.emotes.filter((emote) => emote.code.toLowerCase().includes(needle));
    if (emotes.length) {
      matches.push({ ...group, emotes });
    }
  }
  return matches;
}

function CatalogPages({
  groups,
  store,
  animated,
  onInsert,
  watchPageEnd,
}: {
  groups: readonly PickerGroup[];
  store: PickerStore;
  animated: boolean;
  onInsert: (emote: EmoteSelection) => void;
  watchPageEnd: ReturnType<typeof createPageEndWatcher>;
}) {
  // Advancing a page must not rerun the search in PickerCatalog.
  const { limits, query } = useStore(
    store,
    useShallow(({ limits, query }) => ({ limits, query })),
  );

  return groups.map((group) => (
    <CatalogPage
      key={group.id}
      group={group}
      query={query}
      limit={pageLimit(limits, group.id)}
      animated={animated}
      onInsert={onInsert}
      watchPageEnd={watchPageEnd}
    />
  ));
}

export function PickerCatalog({
  store,
  onInsert,
  onRetryTwitch,
  onRetrySets,
  onPageEnds,
  openNativeTwitch,
}: {
  store: PickerStore;
  onInsert: (emote: EmoteSelection) => void;
  onRetryTwitch: (previous: TwitchCatalog) => void;
  onRetrySets: () => void;
  onPageEnds: (pages: readonly PageEnd[]) => void;
  openNativeTwitch: () => void;
}) {
  const { message } = useI18n();
  const [watchPageEnd] = useState(() => createPageEndWatcher(onPageEnds));
  const state = useStore(store, useShallow(selectCatalog));
  const { needle, animated } = state;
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

  const matches = matchingGroups(groups, needle);
  if (!matches.length && !loading && !failed) {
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
        groups={matches}
        store={store}
        animated={animated}
        onInsert={onInsert}
        watchPageEnd={watchPageEnd}
      />
    </>
  );
}
