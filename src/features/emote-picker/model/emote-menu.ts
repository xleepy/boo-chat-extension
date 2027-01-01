import { EmotePalette } from './emote-palette';
import type { EmoteCatalogSource } from '@/entities/emote';
import { hasEmoteProvider } from '@/entities/emote';
import type { EmoteSelection } from '@/entities/emote';
import { emptyRecentEmotes, watchRecentEmotes } from '@/entities/emote';
import type { Settings } from '@/entities/settings';
import type { LocaleStore } from '@/shared/i18n';
import {
  EMOTE_PICKER_BUTTON,
  loadChannelAvatar,
  loadTwitchEmoteSets,
  visibleTwitchPicker,
} from '@/shared/lib/twitch';

interface OpenMenu {
  opener: HTMLButtonElement;
  attributes: Record<string, string | null>;
  palette: EmotePalette;
  events: AbortController;
  avatarLogin?: string;
}

interface EmoteMenuOptions {
  settings: () => Settings;
  emotes: EmoteCatalogSource;
  locale: LocaleStore;
  prepareInsertion: (opener: HTMLButtonElement) => (emote: EmoteSelection) => void;
}

export class EmoteMenu {
  private menu?: OpenMenu;
  private recentEmotes = emptyRecentEmotes;
  private watchingHistory = false;

  constructor(private readonly options: EmoteMenuOptions) {}

  connect(root: HTMLElement, signal: AbortSignal): void {
    // History belongs to the page. Subscribe once after startup, across chat replacements.
    if (!this.watchingHistory) {
      this.watchingHistory = true;
      watchRecentEmotes((history) => {
        this.recentEmotes = history;
        this.refresh();
      });
    }
    root.addEventListener(
      'click',
      (event) => {
        if (!event.isTrusted || !this.options.settings().emoteMenu) {
          return;
        }
        if (!(event.target instanceof Element)) {
          return;
        }
        const opener = event.target.closest<HTMLButtonElement>(EMOTE_PICKER_BUTTON);
        if (!opener || opener.disabled) {
          return;
        }
        if (visibleTwitchPicker(root)) {
          return;
        }
        if (!this.toggle(root, opener)) {
          return;
        }

        event.preventDefault();
        event.stopPropagation();
      },
      { capture: true, signal },
    );
    signal.addEventListener('abort', () => this.close(), { once: true });
  }

  closeIfOpenerRemoved(root: HTMLElement): void {
    if (this.menu && !root.contains(this.menu.opener)) {
      this.close();
    }
  }

  refresh(): void {
    const menu = this.menu;
    if (!menu) {
      return;
    }
    if (!this.options.settings().emoteMenu || !menu.opener.isConnected) {
      this.close();
      return;
    }
    menu.palette.refresh();
    void this.refreshAvatar(menu);
  }

  private async refreshAvatar(menu: OpenMenu): Promise<void> {
    const login = this.options.emotes.current.channelLogin;
    if (!login || menu.avatarLogin === login) {
      return;
    }
    if (!hasEmoteProvider(this.options.settings())) {
      return;
    }

    // Keep the latest login on the open menu so earlier requests can discard
    // stale avatars. Closing the menu aborts any remaining requests.
    menu.avatarLogin = login;
    const { signal } = menu.events;
    const avatar = await loadChannelAvatar(login, signal);
    if (!avatar || signal.aborted || menu.avatarLogin !== login) {
      return;
    }
    menu.palette.showChannelAvatar(avatar);
  }

  private toggle(root: HTMLElement, opener: HTMLButtonElement): boolean {
    if (this.menu?.opener === opener) {
      this.close(true);
      return true;
    }

    try {
      this.open(root, opener);
      return true;
    } catch {
      this.close();
      return false;
    }
  }

  private open(root: HTMLElement, opener: HTMLButtonElement): void {
    this.close();
    const insert = this.options.prepareInsertion(opener);
    const events = new AbortController();
    const palette = new EmotePalette({
      ...this.options,
      recentEmotes: () => this.recentEmotes,
      insert: (emote) => {
        this.close();
        insert(emote);
      },
      dismiss: () => this.close(true),
      loadTwitch: async () => {
        try {
          const sets = await loadTwitchEmoteSets(root, opener, events.signal);
          return sets;
        } finally {
          if (!events.signal.aborted) {
            opener.setAttribute('aria-expanded', 'true');
          }
        }
      },
      openNativeTwitch: () => {
        this.close(true);
        if (!opener.isConnected || visibleTwitchPicker(root)) {
          return;
        }
        opener.click();
      },
    });
    const menu: OpenMenu = {
      opener,
      attributes: {
        'aria-controls': opener.getAttribute('aria-controls'),
        'aria-expanded': opener.getAttribute('aria-expanded'),
      },
      palette,
      events,
    };
    this.menu = menu;
    opener.setAttribute('aria-controls', palette.element.id);
    opener.setAttribute('aria-expanded', 'true');
    let container: Element = document.body;
    if (document.fullscreenElement?.contains(opener)) {
      container = document.fullscreenElement;
    }
    palette.element.popover = 'manual';
    container.append(palette.element);
    palette.element.showPopover({ source: opener });
    this.refresh();
    palette.focusSearch();

    const { signal } = menu.events;
    // Chrome moves a scrolled anchor without growing a compact popover that still fits.
    const updateSpace = (event: Event) => {
      if (event.target instanceof Node && !event.target.contains(opener)) {
        return;
      }
      const { top, bottom } = opener.getBoundingClientRect();
      const space = Math.max(top, window.innerHeight - bottom);
      palette.element.style.setProperty('--tcl-menu-space', space + 'px');
    };
    window.addEventListener('scroll', updateSpace, { capture: true, passive: true, signal });
    window.addEventListener('resize', updateSpace, { signal });

    const dismissOutside = (event: Event) => {
      const { target } = event;
      if (!(target instanceof Node)) {
        return;
      }
      if (opener.contains(target) || palette.element.contains(target)) {
        return;
      }
      this.close();
    };
    document.addEventListener('pointerdown', dismissOutside, { capture: true, signal });
    document.addEventListener('focusin', dismissOutside, { signal });
    document.addEventListener('fullscreenchange', () => this.close(), { signal });
  }

  private close(focusOpener = false): void {
    const menu = this.menu;
    if (!menu) {
      return;
    }
    this.menu = undefined;
    const { opener, attributes, palette, events } = menu;
    events.abort();
    palette.disconnect();
    palette.element.remove();
    for (const [name, value] of Object.entries(attributes)) {
      if (value === null) {
        opener.removeAttribute(name);
        continue;
      }
      opener.setAttribute(name, value);
    }
    if (focusOpener && opener.isConnected) {
      opener.focus({ preventScroll: true });
    }
  }
}
