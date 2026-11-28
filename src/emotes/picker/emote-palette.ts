import { currentLocale } from '../../shared/i18n';
import { adoptStyles, html, nothing, render } from 'lit';
import { repeat } from 'lit/directives/repeat.js';
import type { EmoteCatalog, EmoteGroup } from '../emote-catalog';
import { menuStyles } from './emote-menu-styles';
import { emoteProviderNames, emoteProviders, emoteScopes, emoteSource } from '../emotes';
import type { EmoteProvider, EmoteScope, EmoteSelection, EmoteThumbnail } from '../emotes';
import { pickerIcon } from './picker-icons';
import { availableRecentEmotes } from '../recent-emotes';
import type { RecentEmotes } from '../recent-emotes';
import type { Settings } from '../../settings/settings';
import { twitchEmoteSections } from '../../twitch/twitch-emote-data';
import type { TwitchEmoteSection, TwitchEmoteSets } from '../../twitch/twitch-emote-data';
import { closeButton } from '../../ui/close-button';

const GROUP_PAGE_SIZE = 24;
const groupTitleKeys = { channel: 'emoteChannelTitle', global: 'emoteGlobalTitle', recent: 'emoteRecent' } as const;
const PICKER_PROVIDERS = [...emoteProviders, 'twitch'] as const;

type PickerProvider = (typeof PICKER_PROVIDERS)[number];
type PickerEmote = EmoteThumbnail & EmoteSelection & { locked?: boolean };
interface PickerGroup {
  id: EmoteGroup['id'] | `twitch-${TwitchEmoteSection}` | `${PickerProvider}-recent`;
  scope: TwitchEmoteSection;
  provider?: EmoteProvider;
  channelLogin?: string;
  emotes: readonly PickerEmote[];
}

function groupTitle(group: PickerGroup): string {
  const { message } = currentLocale;
  if (!group.provider) return message(groupTitleKeys[group.scope]);

  const scope = group.scope === 'channel' ? group.channelLogin ?? message('emoteChannel') : message('emoteGlobal');
  return `${emoteProviderNames[group.provider]} · ${scope}`;
}

function twitchGroups(sets: TwitchEmoteSets): PickerGroup[] {
  return twitchEmoteSections.filter(section => sets[section].length).map(section => ({
    id: `twitch-${section}`,
    scope: section,
    emotes: sets[section].map(({ id, code, locked }) => {
      const base = `https://static-cdn.jtvnw.net/emoticons/v2/${id}`;
      return { code, locked, image: `${base}/default/dark/2.0`, stillImage: `${base}/static/dark/2.0`, width: 28, height: 28 };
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
  private readonly limits = new Map<PickerGroup['id'], number>();
  private pageObserver?: IntersectionObserver;
  private provider?: PickerProvider;
  private twitch?: { status: 'loading' | 'failed' } | { status: 'ready'; groups: readonly PickerGroup[] };
  private scope?: EmoteScope;
  private channelAvatar?: string;
  private query = '';

  constructor(private readonly options: PaletteOptions) {
    this.element.className = 'tcl-emote-menu tcl-owned';
    this.element.id = 'tcl-emote-menu';
    adoptStyles(this.shadow, [menuStyles]);
  }

  refresh(): void {
    const settings = this.options.settings();
    if (!this.provider || (this.provider !== 'twitch' && !settings[this.provider])) {
      this.setProvider(emoteProviders.find(provider => settings[provider]) ?? 'twitch');
    }
    this.renderMenu(settings);
  }

  private renderMenu(settings = this.options.settings()): void {
    const { language } = currentLocale;
    if (this.element.lang !== language) this.element.lang = language;
    render(this.menuTemplate(settings), this.shadow);
    this.observePageEnds();
  }

  private menuTemplate(settings: Settings) {
    const { message } = currentLocale;
    const twitch = this.provider === 'twitch';
    const scope = this.scope ?? (this.provider === 'betterTTV' ? 'global' : 'channel');
    const needle = this.query.trim().toLowerCase();
    const groups = this.visibleGroups(needle, scope);
    const searchLabel = twitch ? message('emoteSearchTwitch') : message('emoteSearch');

    return html`
      <div class="menu" role="dialog" aria-label=${message('emoteMenu')} @keydown=${this.onKey}>
        <header>
          <label class="search">
            ${pickerIcon('search')}
            <input type="search" aria-label=${searchLabel} placeholder=${searchLabel} autocomplete="off"
              spellcheck="false" .value=${this.query} @input=${this.onSearch}>
          </label>
          ${closeButton({
            label: message('emoteCloseMenu'), title: message('emoteClose'), dismiss: this.options.dismiss,
            className: 'close', icon: pickerIcon('close'),
          })}
        </header>
        <div class="body" ?data-twitch=${twitch}>
          <div class="sources" role="group" aria-label=${message('emoteSources')}>
            ${PICKER_PROVIDERS.map(provider => this.sourceButton(provider, settings, (twitch || !needle) && provider === this.provider))}
          </div>
          ${!needle && !twitch ? html`
            <div class="scopes" role="group" aria-label=${message('emoteSetType')}>
              ${emoteScopes.map(option => this.scopeButton(option, option === scope))}
            </div>` : nothing}
          <div class="catalog" id="tcl-menu-catalog" aria-label=${message('emoteSets')}>
            ${groups.length ? repeat(groups, group => group.id, group => this.group(group, settings.animatedEmotes))
              : this.emptyCatalog(twitch, needle)}
          </div>
        </div>
      </div>
    `;
  }

  showChannelAvatar(url: string): void {
    this.channelAvatar = url;
    this.renderMenu();
  }

  focusSearch(): void {
    this.shadow.querySelector<HTMLInputElement>('input')?.focus({ preventScroll: true });
  }

  disconnect(): void {
    this.pageObserver?.disconnect();
    this.pageObserver?.takeRecords();
  }

  private visibleGroups(needle: string, scope: EmoteScope): readonly PickerGroup[] {
    const provider = this.provider;
    if (provider === 'twitch') {
      const groups = this.twitch?.status === 'ready' ? this.twitch.groups : [];
      return needle ? this.searchGroups(groups, needle) : groups;
    }

    const { byCode, groups } = this.options.catalog();
    if (needle) return this.searchGroups(emoteProviders.flatMap(source => groups.filter(group => group.provider === source)), needle);
    if (!provider) return [];

    const visible: PickerGroup[] = groups.filter(group => group.provider === provider && group.scope === scope);
    const recent = availableRecentEmotes(this.options.recentEmotes(), provider, byCode);
    if (recent.length) visible.unshift({ id: `${provider}-recent`, scope: 'recent', emotes: recent });
    return visible;
  }

  private searchGroups(groups: readonly PickerGroup[], needle: string): PickerGroup[] {
    return groups.map(group => ({
      ...group,
      emotes: group.emotes.filter(emote => emote.code.toLowerCase().includes(needle)),
    })).filter(group => group.emotes.length);
  }

  private emptyCatalog(twitch: boolean, needle: string) {
    const { message } = currentLocale;
    if (twitch && this.twitch?.status === 'failed') {
      return html`
        <p class="empty" role="status">${message('emoteTwitchLoadFailed')}</p>
        <div class="catalog-actions">
          <button type="button" @click=${this.retryTwitch}>${message('emoteRetry')}</button>
          <button type="button" @click=${this.options.openNativeTwitch}>${message('emoteNativeTwitchMenu')}</button>
        </div>`;
    }
    if (twitch && this.twitch?.status === 'loading') return html`<p class="empty" role="status">${message('emoteTwitchLoading')}</p>`;
    return html`<p class="empty" role="status">${needle ? message('emoteNoMatches') : message('emoteUnavailable')}</p>`;
  }

  private async loadTwitch(): Promise<void> {
    this.twitch = { status: 'loading' };
    try {
      const sets = await this.options.loadTwitch();
      this.twitch = { status: 'ready', groups: twitchGroups(sets) };
    } catch {
      this.twitch = { status: 'failed' };
    }
    if (this.element.isConnected && this.provider === 'twitch') this.renderMenu();
  }

  private scopeButton(scope: EmoteScope, selected: boolean) {
    const { message } = currentLocale;
    return html`
      <button class="scope" type="button" title=${message(groupTitleKeys[scope])}
        aria-controls="tcl-menu-catalog" aria-pressed=${String(selected)} @click=${() => this.selectScope(scope)}>
        ${pickerIcon(scope)} ${scope === 'channel' ? message('emoteChannel') : message('emoteGlobal')}
      </button>
    `;
  }

  private sourceButton(provider: PickerProvider, settings: Settings, selected: boolean) {
    const { message } = currentLocale;
    const enabled = provider === 'twitch' || settings[provider];
    const name = provider === 'twitch' ? message('emoteTwitch') : emoteProviderNames[provider];
    const label = enabled ? name : message('emoteProviderDisabled', name);
    const avatar = provider !== 'twitch' && enabled ? this.channelAvatar : undefined;
    return html`
      <button class="source" type="button" data-provider=${provider} title=${label} aria-label=${label}
        aria-controls="tcl-menu-catalog" aria-pressed=${String(selected)} ?disabled=${!enabled}
        @click=${(event: MouseEvent) => { if (provider !== 'twitch' || event.isTrusted) this.selectProvider(provider); }}>
        ${avatar ? html`
          <span class="source-avatar" aria-hidden="true">
            <img src=${avatar} alt="" width="32" height="32" decoding="async" referrerpolicy="no-referrer"
              @error=${this.onAvatarError}>
            <span class="source-badge">${pickerIcon(provider)}</span>
          </span>` : pickerIcon(provider)}
      </button>
    `;
  }

  private group(group: PickerGroup, animated: boolean) {
    const limit = this.limits.get(group.id) ?? GROUP_PAGE_SIZE;
    const title = groupTitle(group);
    return html`
      <section aria-label=${title} data-group=${group.id}>
        <h3>${pickerIcon(group.scope)}${title}</h3>
        ${group.emotes.length ? html`
          <div class="grid">
            ${repeat(group.emotes.slice(0, limit), emote => emote.code, emote => this.emote(emote, animated))}
          </div>
          ${group.emotes.length > limit ? html`
            <div class="page-end" data-next-group=${group.id} data-next-offset=${limit} aria-hidden="true"></div>` : nothing}
        ` : html`<p class="empty">${currentLocale.message('emoteUnavailable')}</p>`}
      </section>
    `;
  }

  private emote(emote: PickerEmote, animated: boolean) {
    const label = emote.locked ? currentLocale.message('emoteLocked', emote.code) : emote.code;
    return html`
      <button class="emote" type="button" title=${label} aria-label=${label} ?disabled=${Boolean(emote.locked)}
        @click=${(event: MouseEvent) => { if (event.isTrusted) this.options.insert(emote); }}>
        <img src=${emoteSource(emote, animated)} alt="" width=${emote.width} height=${emote.height}
          decoding="async" loading="lazy" referrerpolicy="no-referrer" data-tcl-code=${emote.code}>
        ${emote.locked ? pickerIcon('lock') : nothing}
      </button>
    `;
  }

  private setProvider(provider: PickerProvider): void {
    this.provider = provider;
    if (provider === 'twitch' && !this.twitch) void this.loadTwitch();
  }

  private selectProvider(provider: PickerProvider): void {
    this.setProvider(provider);
    this.setQuery('');
  }

  private selectScope(scope: EmoteScope): void {
    if (this.scope === scope) return;
    this.scope = scope;
    this.setQuery('');
  }

  private setQuery(query: string): void {
    this.query = query;
    this.limits.clear();
    this.renderMenu();
    this.shadow.querySelector('.catalog')?.scrollTo(0, 0);
  }

  private observePageEnds(): void {
    const catalog = this.shadow.querySelector('.catalog')!;
    this.disconnect();
    const pageEnds = catalog.querySelectorAll('[data-next-group]');
    if (!pageEnds.length) return;

    this.pageObserver ??= new IntersectionObserver(entries => {
      if (!this.element.isConnected) return;
      let didAppend = false;
      for (const entry of entries) {
        if (!entry.isIntersecting || !catalog.contains(entry.target)) continue;
        const group = entry.target.getAttribute('data-next-group') as PickerGroup['id'];
        const limit = this.limits.get(group) ?? GROUP_PAGE_SIZE;
        if (entry.target.getAttribute('data-next-offset') !== String(limit)) continue;
        this.limits.set(group, limit + GROUP_PAGE_SIZE);
        didAppend = true;
      }
      if (didAppend) this.renderMenu();
    }, { root: catalog, rootMargin: '0px 0px 72px' });

    // Re-observing also fills a viewport in which the next page end is already visible.
    for (const pageEnd of pageEnds) this.pageObserver.observe(pageEnd);
  }

  private readonly onSearch = (event: Event) => this.setQuery((event.target as HTMLInputElement).value);

  private readonly onAvatarError = (event: Event): void => {
    const image = event.currentTarget;
    if (image instanceof HTMLImageElement && image.src === this.channelAvatar) {
      this.channelAvatar = undefined;
      this.renderMenu();
    }
  };

  private readonly onKey = (event: KeyboardEvent) => {
    if (event.key !== 'Escape') return;
    event.preventDefault();
    event.stopPropagation();
    if (this.query) {
      this.setQuery('');
      this.focusSearch();
    } else {
      this.options.dismiss();
    }
  };

  private readonly retryTwitch = () => {
    if (this.provider !== 'twitch' || this.twitch?.status !== 'failed') return;
    void this.loadTwitch();
    this.renderMenu();
    this.focusSearch();
  };
}
