import { EmotePalette } from './emote-palette';
import type { EmoteCatalogSource } from '@/entities/emote';
import { hasEmoteProvider } from '@/entities/emote';
import type { EmoteSelection } from '@/entities/emote';
import { emptyRecentEmotes, watchRecentEmotes } from '@/entities/emote';
import type { Settings } from '@/entities/settings';
import type { LocaleStore } from '@/shared/i18n';
import { loadChannelAvatar } from '@/shared/lib/twitch';
import { loadTwitchEmoteSets, visibleTwitchPicker } from '@/shared/lib/twitch';

export const EMOTE_PICKER_BUTTON = 'button[data-a-target="emote-picker-button"]';
const MENU_WIDTH = 350;
const VIEWPORT_MARGIN = 10;
const ANCHOR_GAP = 7;

interface OpenMenu {
  opener: HTMLButtonElement;
  attributes: Record<string, string | null>;
  palette: EmotePalette;
  events: AbortController;
  placementFrame: number;
  avatarLogin?: string;
}

interface EmoteMenuOptions {
  settings: () => Settings;
  emotes: EmoteCatalogSource;
  locale: LocaleStore;
  insert: (emote: EmoteSelection) => void;
}

function placeMenu(menu: OpenMenu): void {
  const { opener, palette } = menu;
  const anchor = opener.getBoundingClientRect();
  const width = Math.min(MENU_WIDTH, window.innerWidth - 2 * VIEWPORT_MARGIN);
  const left = Math.max(
    VIEWPORT_MARGIN,
    Math.min(anchor.right - width, window.innerWidth - width - VIEWPORT_MARGIN),
  );
  const above = anchor.top - ANCHOR_GAP - VIEWPORT_MARGIN;
  const below = window.innerHeight - anchor.bottom - ANCHOR_GAP - VIEWPORT_MARGIN;
  const openAbove = above >= 340 || above >= below;

  palette.element.style.width = width + 'px';
  palette.element.style.left = left + 'px';
  palette.element.style.top = openAbove ? 'auto' : anchor.bottom + ANCHOR_GAP + 'px';
  palette.element.style.bottom = openAbove
    ? window.innerHeight - anchor.top + ANCHOR_GAP + 'px'
    : 'auto';
  palette.element.style.setProperty(
    '--tcl-menu-space',
    Math.max(0, openAbove ? above : below) + 'px',
  );
}

export class EmoteMenu {
  private menu?: OpenMenu;
  private recentEmotes = emptyRecentEmotes;

  constructor(private readonly options: EmoteMenuOptions) {
    watchRecentEmotes((history) => {
      this.recentEmotes = history;
      this.refresh();
    });
  }

  connect(root: HTMLElement, signal: AbortSignal): void {
    root.addEventListener(
      'click',
      (event) => {
        if (
          !event.isTrusted ||
          !this.options.settings().emoteMenu ||
          !(event.target instanceof Element)
        ) {
          return;
        }
        const opener = event.target.closest<HTMLButtonElement>(EMOTE_PICKER_BUTTON);
        if (!opener || opener.disabled || visibleTwitchPicker(root)) {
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
    this.refreshAvatar(menu);
  }

  private refreshAvatar(menu: OpenMenu): void {
    const login = this.options.emotes.current.channelLogin;
    if (!login || menu.avatarLogin === login || !hasEmoteProvider(this.options.settings())) return;

    menu.avatarLogin = login;
    const { signal } = menu.events;
    void loadChannelAvatar(login, signal).then((avatar) => {
      if (avatar && !signal.aborted && menu.avatarLogin === login) {
        menu.palette.showChannelAvatar(avatar);
      }
    });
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
    const events = new AbortController();
    const palette = new EmotePalette({
      ...this.options,
      recentEmotes: () => this.recentEmotes,
      insert: (emote) => {
        this.close();
        this.options.insert(emote);
      },
      dismiss: () => this.close(true),
      loadTwitch: async () => {
        try {
          return await loadTwitchEmoteSets(root, opener, events.signal);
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
      placementFrame: 0,
    };
    this.menu = menu;
    opener.setAttribute('aria-controls', palette.element.id);
    opener.setAttribute('aria-expanded', 'true');
    const container = document.fullscreenElement?.contains(opener)
      ? document.fullscreenElement
      : document.body;
    container.append(palette.element);
    placeMenu(menu);
    this.refresh();
    palette.focusSearch();

    const { signal } = menu.events;
    const dismissOutside = (event: Event) => {
      const { target } = event;
      if (
        !(target instanceof Node) ||
        opener.contains(target) ||
        palette.element.contains(target)
      ) {
        return;
      }
      this.close();
    };
    document.addEventListener('pointerdown', dismissOutside, { capture: true, signal });
    document.addEventListener('focusin', dismissOutside, { signal });
    document.addEventListener('fullscreenchange', () => this.close(), { signal });
    const schedulePlacement = (event: Event) => {
      if (event.target instanceof Node && palette.element.contains(event.target)) {
        return;
      }
      if (menu.placementFrame) {
        return;
      }
      menu.placementFrame = requestAnimationFrame(() => {
        menu.placementFrame = 0;
        if (!opener.isConnected) {
          this.close();
          return;
        }
        placeMenu(menu);
      });
    };
    window.addEventListener('resize', schedulePlacement, { passive: true, signal });
    window.addEventListener('scroll', schedulePlacement, { capture: true, passive: true, signal });
  }

  private close(focusOpener = false): void {
    const menu = this.menu;
    if (!menu) {
      return;
    }
    this.menu = undefined;
    const { opener, attributes, palette, events, placementFrame } = menu;
    events.abort();
    cancelAnimationFrame(placementFrame);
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
