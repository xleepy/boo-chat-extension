import type { KeyboardEvent } from 'react';
import { flushSync } from 'react-dom';
import { createRoot } from 'react-dom/client';
import { createStore } from 'zustand/vanilla';
import { getCurrentLocale } from '@/shared/i18n';
import type { Settings } from '@/entities/settings';
import { twitchEmoteSections } from '@/shared/lib/twitch';
import type { TwitchEmoteSets } from '@/shared/lib/twitch';
import { emoteProviders } from '@/entities/emote';
import type { EmoteCatalog, EmoteScope, EmoteSelection, RecentEmotes } from '@/entities/emote';
import { EmotePaletteView } from '../ui/emote-palette-view';
import { GROUP_PAGE_SIZE } from './palette-types';
import type {
  PickerGroup,
  PickerProvider,
  PickerState,
  PickerStore,
  TwitchCatalogRequest,
  TwitchCatalogResult,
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
  settings: () => Settings;
  catalog: () => EmoteCatalog;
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
  private twitch?: TwitchCatalogRequest;
  private renderedTwitch?: TwitchCatalogRequest;
  private viewMounted = false;

  constructor(private readonly options: PaletteOptions) {
    this.element.className = 'tcl-emote-menu tcl-owned';
    this.element.id = 'tcl-emote-menu';
    this.shadow.adoptedStyleSheets = [menuStyles()];
    const { message, language } = getCurrentLocale();
    this.element.lang = language;
    this.store = createStore<PickerState>()(() => ({
      message,
      query: '',
      limits: new Map(),
      settings: options.settings(),
      catalog: options.catalog(),
      recentEmotes: options.recentEmotes(),
    }));
  }

  refresh(): void {
    const settings = this.options.settings();
    let { provider } = this.store.getState();
    if (!provider || (provider !== 'twitch' && !settings[provider])) {
      provider = emoteProviders.find((source) => settings[source]) ?? 'twitch';
    }
    const { language, message } = getCurrentLocale();
    if (this.element.lang !== language) this.element.lang = language;
    this.ensureTwitchCatalog(provider);
    this.updateView({
      settings,
      provider,
      message,
      catalog: this.options.catalog(),
      recentEmotes: this.options.recentEmotes(),
    });
  }

  private updateView(patch: Partial<PickerState>): void {
    // Native input, opener focus and scrolling require these DOM updates in the same event.
    flushSync(() => {
      this.store.setState(patch);
      if (this.viewMounted && this.renderedTwitch === this.twitch) return;
      this.viewMounted = true;
      this.renderedTwitch = this.twitch;
      this.root.render(
        <EmotePaletteView
          store={this.store}
          twitchCatalog={this.twitch}
          onKey={this.onKey}
          onSearch={this.setQuery}
          onSelectProvider={this.selectProvider}
          onSelectScope={this.selectScope}
          onAvatarError={this.onAvatarError}
          onInsert={this.options.insert}
          onRetry={this.retryTwitch}
          observePageEnds={this.observePageEnds}
          dismiss={this.options.dismiss}
          openNativeTwitch={this.options.openNativeTwitch}
        />,
      );
    });
  }

  showChannelAvatar(url: string): void {
    this.updateView({ avatar: url });
  }

  focusSearch(): void {
    this.shadow.querySelector<HTMLInputElement>('input')?.focus({ preventScroll: true });
  }

  disconnect(): void {
    this.stopObservingPageEnds();
    this.root.unmount();
  }

  private async loadTwitch(): Promise<TwitchCatalogResult> {
    try {
      const sets = await this.options.loadTwitch();
      return { status: 'ready', groups: twitchGroups(sets) };
    } catch {
      return { status: 'failed' };
    }
  }

  private ensureTwitchCatalog(provider: PickerProvider): void {
    if (provider === 'twitch' && !this.twitch) this.beginTwitchCatalog();
  }

  private beginTwitchCatalog(): void {
    this.twitch = {
      attempt: (this.twitch?.attempt ?? 0) + 1,
      result: this.loadTwitch(),
    };
  }

  private readonly selectProvider = (provider: PickerProvider): void => {
    this.ensureTwitchCatalog(provider);
    this.updateView({ provider, query: '', limits: new Map() });
    this.scrollCatalogToStart();
  };

  private readonly selectScope = (scope: EmoteScope): void => {
    if (this.store.getState().scope === scope) return;
    this.updateView({ scope, query: '', limits: new Map() });
    this.scrollCatalogToStart();
  };

  private readonly setQuery = (query: string): void => {
    this.updateView({ query, limits: new Map() });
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
    if (!catalog) return;
    const pageEnds = catalog.querySelectorAll('[data-next-group]');
    if (!pageEnds.length) return;

    this.pageObserver ??= new IntersectionObserver(
      (entries) => {
        if (!this.element.isConnected) return;
        const current = this.store.getState().limits;
        let limits: Map<PickerGroup['id'], number> | undefined;
        for (const entry of entries) {
          if (!entry.isIntersecting || !catalog.contains(entry.target)) continue;
          const group = entry.target.getAttribute('data-next-group') as PickerGroup['id'];
          const limit = (limits ?? current).get(group) ?? GROUP_PAGE_SIZE;
          if (entry.target.getAttribute('data-next-offset') !== String(limit)) continue;
          limits ??= new Map(current);
          limits.set(group, limit + GROUP_PAGE_SIZE);
        }
        if (limits) this.updateView({ limits });
      },
      { root: catalog, rootMargin: '0px 0px 72px' },
    );
    for (const pageEnd of pageEnds) this.pageObserver.observe(pageEnd);
    return () => this.stopObservingPageEnds();
  };

  private readonly onAvatarError = (url: string): void => {
    if (url === this.store.getState().avatar) this.updateView({ avatar: undefined });
  };

  private readonly onKey = (event: KeyboardEvent<HTMLDivElement>): void => {
    if (event.key !== 'Escape') return;
    event.preventDefault();
    event.stopPropagation();
    if (this.store.getState().query) {
      this.setQuery('');
      this.focusSearch();
    } else {
      this.options.dismiss();
    }
  };

  private readonly retryTwitch = (previous: TwitchCatalogRequest): void => {
    if (this.store.getState().provider !== 'twitch' || this.twitch !== previous) return;
    this.beginTwitchCatalog();
    this.updateView({});
    this.focusSearch();
  };
}
