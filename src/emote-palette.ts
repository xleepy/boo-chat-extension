import { adoptStyles, html, nothing, render } from 'lit';
import { repeat } from 'lit/directives/repeat.js';
import type { EmoteCatalog, EmoteGroup } from './emote-catalog';
import { menuStyles } from './emote-menu-styles';
import { emoteProviderNames, emoteProviders, emoteSource } from './emotes';
import type { Emote, EmoteProvider } from './emotes';
import { pickerIcon } from './picker-icons';
import type { Settings } from './settings';

const GROUP_PAGE_SIZE = 24;

interface PaletteOptions {
  settings: () => Settings;
  catalog: () => EmoteCatalog;
  insert: (code: string) => void;
  dismiss: () => void;
  openTwitch: () => void;
}

export class EmotePalette {
  readonly element = document.createElement('div');
  private readonly shadow = this.element.attachShadow({ mode: 'open' });
  private readonly limits = new Map<EmoteGroup['id'], number>();
  private provider?: EmoteProvider;
  private query = '';

  constructor(private readonly options: PaletteOptions) {
    this.element.className = 'tcl-emote-menu tcl-owned';
    this.element.id = 'tcl-emote-menu';
    adoptStyles(this.shadow, [menuStyles]);
  }

  refresh(): void {
    const settings = this.options.settings();
    if (!this.provider || !settings[this.provider]) this.provider = emoteProviders.find(provider => settings[provider]);

    const needle = this.query.trim().toLowerCase();
    const groups = this.visibleGroups(needle);
    const emptyMessage = needle ? 'Смайлы не найдены' : 'Сторонние наборы выключены';

    render(html`
      <div class="menu" role="dialog" aria-label="Смайлы" @keydown=${this.onKey}>
        <header>
          <label class="search">
            ${pickerIcon('search')}
            <input type="search" aria-label="Поиск смайлов" placeholder="Поиск смайлов" autocomplete="off"
              spellcheck="false" .value=${this.query} @input=${this.onSearch}>
          </label>
          <button class="close" type="button" title="Закрыть" aria-label="Закрыть меню смайлов" @click=${this.options.dismiss}>
            ${pickerIcon('close')}
          </button>
        </header>
        <div class="body">
          <div class="sources" role="group" aria-label="Источники смайлов">
            ${emoteProviders.map(provider => this.sourceButton(provider, settings, !needle && provider === this.provider))}
            <button class="source twitch" type="button" title="Открыть штатные смайлы Twitch" aria-label="Смайлы Twitch"
              data-provider="twitch" @click=${this.openTwitch}>
              ${pickerIcon('twitch')}
            </button>
          </div>
          <div class="catalog" id="tcl-menu-catalog" aria-label="Наборы смайлов">
            ${groups.length ? repeat(groups, group => group.id, group => this.group(group, settings.animatedEmotes))
              : html`<p class="empty" role="status">${emptyMessage}</p>`}
          </div>
        </div>
      </div>
    `, this.shadow);
  }

  focusSearch(): void {
    this.shadow.querySelector<HTMLInputElement>('input')?.focus({ preventScroll: true });
  }

  private visibleGroups(needle: string): readonly EmoteGroup[] {
    const groups = this.options.catalog().groups;
    if (!needle) return groups.filter(group => group.provider === this.provider);
    return emoteProviders.flatMap(provider => groups.filter(group => group.provider === provider).map(group => ({
      ...group,
      emotes: group.emotes.filter(emote => emote.code.toLowerCase().includes(needle)),
    })).filter(group => group.emotes.length));
  }

  private sourceButton(provider: EmoteProvider, settings: Settings, selected: boolean) {
    const name = emoteProviderNames[provider];
    const label = settings[provider] ? name : name + ' выключен';
    return html`
      <button class="source" type="button" data-provider=${provider} title=${label} aria-label=${label}
        aria-controls="tcl-menu-catalog" aria-pressed=${String(selected)} ?disabled=${!settings[provider]}
        @click=${() => this.selectProvider(provider)}>
        ${pickerIcon(provider)}
      </button>
    `;
  }

  private group(group: EmoteGroup, animated: boolean) {
    const limit = this.limits.get(group.id) ?? GROUP_PAGE_SIZE;
    return html`
      <section aria-label=${group.title} data-group=${group.id}>
        <h3>${pickerIcon(group.scope)}${group.title}</h3>
        ${group.emotes.length ? html`
          <div class="grid">
            ${repeat(group.emotes.slice(0, limit), emote => emote.code, emote => this.emote(emote, animated))}
          </div>
          ${group.emotes.length > limit ? html`
            <button class="more" type="button" aria-label=${'Показать ещё · ' + group.title}
              @click=${() => this.showMore(group.id, limit)}>Показать ещё</button>` : nothing}
        ` : html`<p class="empty">Смайлы пока недоступны</p>`}
      </section>
    `;
  }

  private emote(emote: Emote, animated: boolean) {
    return html`
      <button class="emote" type="button" title=${emote.code} aria-label=${emote.code}
        @click=${(event: MouseEvent) => { if (event.isTrusted) this.options.insert(emote.code); }}>
        <img src=${emoteSource(emote, animated)} alt="" width=${emote.width} height=${emote.height}
          decoding="async" loading="lazy" referrerpolicy="no-referrer" data-tcl-code=${emote.code}>
      </button>
    `;
  }

  private selectProvider(provider: EmoteProvider): void {
    this.provider = provider;
    this.setQuery('');
  }

  private setQuery(query: string): void {
    this.query = query;
    this.limits.clear();
    this.refresh();
    this.shadow.querySelector('.catalog')?.scrollTo(0, 0);
  }

  private showMore(group: EmoteGroup['id'], limit: number): void {
    this.limits.set(group, limit + GROUP_PAGE_SIZE);
    this.refresh();
    this.shadow.querySelector(`[data-group="${group}"]`)?.querySelectorAll<HTMLButtonElement>('.emote')[limit]?.focus();
  }

  private readonly onSearch = (event: Event) => this.setQuery((event.target as HTMLInputElement).value);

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

  private readonly openTwitch = (event: MouseEvent) => {
    if (event.isTrusted) this.options.openTwitch();
  };
}
