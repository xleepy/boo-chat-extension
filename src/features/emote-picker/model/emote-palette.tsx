import type { KeyboardEvent } from 'react';
import { flushSync } from 'react-dom';
import { createRoot } from 'react-dom/client';
import { createStore } from 'zustand/vanilla';
import type { LocaleStore } from '@/shared/i18n';
import { I18nProvider } from '@/shared/ui/i18n';
import type { Settings } from '@/entities/settings';
import { twitchEmoteSections } from '@/shared/lib/twitch';
import type { TwitchEmoteSets } from '@/shared/lib/twitch';
import { emoteProviders } from '@/entities/emote';
import type {
  EmoteCatalogSource,
  EmoteScope,
  EmoteSelection,
  RecentEmotes,
} from '@/entities/emote';
import { EmotePaletteView } from '../ui/emote-palette-view';
import { PickerCatalog } from '../ui/picker-catalog';
import { GROUP_PAGE_SIZE } from './palette-types';
import type {
  PickerGroup,
  PickerProvider,
  PickerState,
  PickerStore,
  TwitchCatalog,
} from './palette-types';
import styles from '../ui/emote-menu.css';

let sheet: CSSStyleSheet | undefined;

function menuStyles(): CSSStyleSheet {
  if (!sheet) {
    sheet = new CSSStyleSheet();
    sheet.replaceSync(styles);
  }
  return sheet;
}

function twitchGroups(sets: TwitchEmoteSets): PickerGroup[] {
  return twitchEmoteSections
    .filter((section) => sets[section].length)
    .map((section) => ({
      id: `twitch-${section}`,
      scope: section,
      emotes: sets[section].map(({ id, code, locked }) => {
        const base = `https://static-cdn.jtvnw.net/emoticons/v2/${id}`;
        return {
          code,
          locked,
          image: `${base}/default/dark/2.0`,
          stillImage: `${base}/static/dark/2.0`,
          width: 28,
          height: 28,
        };
      }),
    }));
}

interface PaletteOptions {
  locale: LocaleStore;
  settings: () => Settings;
  emotes: EmoteCatalogSource;
  recentEmotes: () => RecentEmotes;
  insert: (emote: EmoteSelection) => void;
  dismiss: () => void;
  loadTwitch: () => Promise<TwitchEmoteSets>;
  openNativeTwitch: () => void;
}

export class EmotePalette {
  readonly element = document.createElement('div');
  private readonly shadow = this.element.attachShadow({ mode: 'open' });
  private readonly root = createRoot(this.shadow);
  private readonly store: PickerStore;
  private pageObserver?: IntersectionObserver;
  private disconnected = false;
  private viewMounted = false;

  constructor(private readonly options: PaletteOptions) {
    this.element.className = 'tcl-emote-menu tcl-owned';
    this.element.id = 'tcl-emote-menu';
    this.shadow.adoptedStyleSheets = [menuStyles()];
    this.shadow.addEventListener('focusout', this.onFocusOut);
    this.store = createStore<PickerState>()(() => ({
      query: '',
      limits: new Map(),
      settings: options.settings(),
      emotes: options.emotes.current,
      recentEmotes: options.recentEmotes(),
    }));
  }

  refresh(): void {
    const settings = this.options.settings();
    let { provider } = this.store.getState();
    if (!provider || (provider !== 'twitch' && !settings[provider])) {
      provider = emoteProviders.find((source) => settings[source]) ?? 'twitch';
    }
    this.updateProvider({
      settings,
      provider,
      emotes: this.options.emotes.current,
      recentEmotes: this.options.recentEmotes(),
    });
  }

  private updateView(patch: Partial<PickerState>): void {
    this.store.setState(patch);
    if (this.viewMounted) {
      return;
    }
    // The menu focuses the search input immediately after the first refresh.
    this.viewMounted = true;
    flushSync(() => {
      this.root.render(
        <I18nProvider store={this.options.locale} languageRoot={this.element}>
          <EmotePaletteView
            store={this.store}
            onKey={this.onKey}
            onSearch={this.setQuery}
            onProvidersChanged={this.onProvidersChanged}
            onSelectProvider={this.selectProvider}
            onSelectScope={this.selectScope}
            onAvatarError={this.onAvatarError}
            dismiss={this.options.dismiss}
          >
            <PickerCatalog
              store={this.store}
              onInsert={this.options.insert}
              onRetryTwitch={this.retryTwitch}
              onRetrySets={this.retryFailedSets}
              observePageEnds={this.observePageEnds}
              openNativeTwitch={this.options.openNativeTwitch}
            />
          </EmotePaletteView>
        </I18nProvider>,
      );
    });
  }

  showChannelAvatar(url: string): void {
    this.store.setState({ avatar: url });
  }

  focusSearch(): void {
    this.shadow.querySelector<HTMLInputElement>('input')?.focus({ preventScroll: true });
  }

  disconnect(): void {
    this.disconnected = true;
    this.shadow.removeEventListener('focusout', this.onFocusOut);
    this.stopObservingPageEnds();
    this.root.unmount();
  }

  private updateProvider(patch: Partial<PickerState> & { provider: PickerProvider }): void {
    if (patch.provider === 'twitch' && !this.store.getState().twitchCatalog) {
      this.beginTwitchCatalog(patch);
      return;
    }
    this.updateView(patch);
  }

  private beginTwitchCatalog(patch: Partial<PickerState>): void {
    const loading: TwitchCatalog = { status: 'loading' };
    this.updateView({ ...patch, twitchCatalog: loading });
    void this.loadTwitch(loading);
  }

  private async loadTwitch(loading: TwitchCatalog): Promise<void> {
    let result: TwitchCatalog;
    try {
      const sets = await this.options.loadTwitch();
      result = { status: 'ready', groups: twitchGroups(sets) };
    } catch {
      result = { status: 'failed' };
    }
    if (this.disconnected || this.store.getState().twitchCatalog !== loading) {
      return;
    }
    // Suspending on a synchronous store update can hold the loading UI for 300 ms.
    this.store.setState({ twitchCatalog: result });
  }

  private readonly selectProvider = (provider: PickerProvider): void => {
    this.updateProvider({ provider, query: '', limits: new Map() });
    this.scrollCatalogToStart();
  };

  private readonly selectScope = (scope: EmoteScope): void => {
    if (this.store.getState().scope === scope) {
      return;
    }
    this.store.setState({ scope, query: '', limits: new Map() });
    this.scrollCatalogToStart();
  };

  private readonly setQuery = (query: string): void => {
    this.store.setState({ query, limits: new Map() });
    this.scrollCatalogToStart();
  };

  private scrollCatalogToStart(): void {
    this.shadow.querySelector('.catalog')?.scrollTo(0, 0);
  }

  private stopObservingPageEnds(): void {
    this.pageObserver?.disconnect();
    this.pageObserver?.takeRecords();
  }

  private readonly observePageEnds = (): (() => void) | undefined => {
    const catalog = this.shadow.querySelector('.catalog');
    if (!catalog) {
      return;
    }
    const pageEnds = catalog.querySelectorAll('[data-next-group]');
    if (!pageEnds.length) {
      return;
    }

    this.pageObserver ??= new IntersectionObserver(
      (entries) => {
        if (!this.element.isConnected) {
          return;
        }
        const current = this.store.getState().limits;
        let limits: Map<PickerGroup['id'], number> | undefined;
        for (const entry of entries) {
          if (!entry.isIntersecting || !catalog.contains(entry.target)) {
            continue;
          }
          const group = entry.target.getAttribute('data-next-group') as PickerGroup['id'];
          const limit = (limits ?? current).get(group) ?? GROUP_PAGE_SIZE;
          if (entry.target.getAttribute('data-next-offset') !== String(limit)) {
            continue;
          }
          limits ??= new Map(current);
          limits.set(group, limit + GROUP_PAGE_SIZE);
        }
        if (limits) {
          this.store.setState({ limits });
        }
      },
      { root: catalog, rootMargin: '0px 0px 72px' },
    );
    for (const pageEnd of pageEnds) {
      this.pageObserver.observe(pageEnd);
    }
    return () => this.stopObservingPageEnds();
  };

  private readonly onAvatarError = (url: string): void => {
    if (url === this.store.getState().avatar) {
      this.store.setState({ avatar: undefined });
    }
  };

  private readonly onProvidersChanged = (): void => {
    // Chrome can leave focus on a newly disabled button until the next layout.
    const active = this.shadow.activeElement;
    if (active instanceof HTMLButtonElement && active.disabled) {
      this.focusSearch();
    }
  };

  private readonly onFocusOut = (event: Event): void => {
    const button = event.target;
    if (!(button instanceof HTMLButtonElement)) {
      return;
    }
    if (!(event instanceof FocusEvent) || event.relatedTarget) {
      return;
    }
    // A live update can blur a button before removing it. Wait until the
    // commit finishes and leave any new focus (including Tab outside) alone.
    queueMicrotask(() => {
      if (this.disconnected || !this.element.isConnected) {
        return;
      }
      if (button.isConnected && !button.disabled) {
        return;
      }
      if (document.activeElement === document.body) {
        this.focusSearch();
      }
    });
  };

  private readonly onKey = (event: KeyboardEvent<HTMLDivElement>): void => {
    if (event.key !== 'Escape') {
      return;
    }
    if (event.nativeEvent.isComposing || event.nativeEvent.keyCode === 229) {
      return;
    }
    event.preventDefault();
    event.stopPropagation();
    if (this.store.getState().query) {
      this.setQuery('');
      this.focusSearch();
    } else {
      this.options.dismiss();
    }
  };

  private readonly retryTwitch = (previous: TwitchCatalog): void => {
    const { provider, twitchCatalog } = this.store.getState();
    if (provider !== 'twitch' || twitchCatalog !== previous) {
      return;
    }
    this.beginTwitchCatalog({});
    this.focusSearch();
  };

  private readonly retryFailedSets = (): void => {
    this.options.emotes.retryFailed();
    this.focusSearch();
  };
}
