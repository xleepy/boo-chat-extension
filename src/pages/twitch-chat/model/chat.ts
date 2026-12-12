import { applyAppearance } from '@/features/chat-appearance';
import { ChannelPointCollector } from '@/features/channel-points';
import { ChatRows, isOwnMutation, OWNED } from '@/widgets/chat-messages';
import { EmoteComposer } from '@/widgets/chat-composer';
import { EmoteCatalogLoader } from './emote-catalog-loader';
import { installChatSettingsEntry } from '@/widgets/settings-panel';
import { emoteSettingKeys } from '@/entities/settings';
import { readLegacySettings } from '@/entities/settings';
import { watchPreviewSites } from '@/entities/preview-site';
import { defaults, watchSettings } from '@/entities/settings';
import type { Settings, SettingKey } from '@/entities/settings';
import { createLocaleStore } from '@/shared/i18n';
import {
  CHAT_ROOT,
  EDITOR,
  NATIVE_GIF,
  ROW,
  chatRoute,
  watchTwitchChatRewards,
} from '@/shared/lib/twitch';
import type { ChatRoute } from '@/shared/lib/twitch';

class Chat {
  private root?: HTMLElement;
  private route: ChatRoute = { key: '' };
  private settings = defaults;
  private readonly locale = createLocaleStore(defaults.language);
  private readonly catalog = new EmoteCatalogLoader(({ catalogChanged, channelChanged }) => {
    if (catalogChanged) this.composer.refresh();
    else this.composer.refreshMenu();
    if (catalogChanged || channelChanged) this.rows.invalidate();
  });
  private readonly composer: EmoteComposer;
  private readonly points = new ChannelPointCollector();
  private readonly rows: ChatRows;
  private readonly hostObserver = new MutationObserver((records) => {
    if (this.root?.isConnected) return;
    if (
      this.root ||
      records.some((record) =>
        Array.from(record.addedNodes).some(
          (node) =>
            node instanceof Element && (node.matches(CHAT_ROOT) || node.querySelector(CHAT_ROOT)),
        ),
      )
    )
      this.syncRoot();
  });
  private readonly rowObserver = new MutationObserver((records) => this.onChatChange(records));

  constructor() {
    this.composer = new EmoteComposer({
      settings: () => this.settings,
      emotes: this.catalog,
      locale: this.locale,
    });
    this.rows = new ChatRows(this.locale, () => ({
      settings: this.settings,
      emotes: this.catalog.current.catalog.byCode,
      channelLogin: this.catalog.current.channelLogin,
    }));
  }

  async start(): Promise<void> {
    const { initial } = watchSettings((patch) => this.updateSettings(patch));
    this.updateSettings(await initial);
    watchPreviewSites('image', (sites) => this.rows.updatePreviewSites('image', sites));
    watchPreviewSites('link', (sites) => this.rows.updatePreviewSites('link', sites));
    watchPreviewSites('headers', (sites) => this.rows.updatePreviewSites('headers', sites));
    watchPreviewSites('background', (sites) => this.rows.updatePreviewSites('background', sites));

    this.syncRoot();
    installChatSettingsEntry(this.locale);
    this.hostObserver.observe(document.body, { childList: true, subtree: true });
    window.navigation?.addEventListener('currententrychange', () => this.syncRoot());
    window.addEventListener('popstate', () => this.syncRoot());
    window.addEventListener('languagechange', () => {
      if (this.settings.language === 'auto') this.locale.getState().setLanguage('auto');
    });

    if (window === window.top) {
      try {
        const legacy = readLegacySettings(window.localStorage);
        if (Object.keys(legacy).length) {
          await chrome.runtime.sendMessage({ type: 'stage-legacy-settings', settings: legacy });
        }
      } catch {
        // Chrome can restrict site storage in private contexts.
      }
    }
  }

  private syncRoot(): void {
    const route = chatRoute(location.pathname);
    if (this.root?.isConnected && this.route.key === route.key) {
      return;
    }

    const next = document.querySelector<HTMLElement>(CHAT_ROOT) ?? undefined;
    watchTwitchChatRewards(next);
    if (!next && !this.root) {
      return;
    }
    this.rowObserver.disconnect();
    // Twitch may reuse the editor between channels. Dismiss the previous channel's picker.
    if (next === this.root) {
      this.composer.mount(undefined);
    }
    this.root = next;
    this.route = route;
    this.rows.mount(this.root);
    this.composer.mount(this.root);
    this.points.mount(this.root, this.settings.autoClaimBonus);
    if (this.root) {
      this.rowObserver.observe(this.root, {
        childList: true,
        subtree: true,
        characterData: true,
        attributes: true,
        attributeFilter: [
          'data-a-target',
          'data-a-user',
          'href',
          'aria-label',
          'alt',
          'src',
          'srcset',
          'title',
        ],
      });
      this.rows.invalidate();
    }
    this.catalog.mount(this.root, route);
  }

  private updateSettings(patch: Partial<Settings>): void {
    this.settings = { ...this.settings, ...patch };
    if (patch.language !== undefined) this.locale.getState().setLanguage(patch.language);
    applyAppearance(this.settings);
    this.rows.updateSettings(patch);
    if ('autoClaimBonus' in patch) this.points.mount(this.root, this.settings.autoClaimBonus);

    const catalogChanged = this.catalog.updateSettings(this.settings);
    const keys = Object.keys(patch) as SettingKey[];
    if (!catalogChanged && keys.some((key) => emoteSettingKeys.has(key))) this.composer.refresh();
  }

  private onChatChange(records: MutationRecord[]): void {
    let editorChanged = false;
    for (const record of records) {
      if (isOwnMutation(record)) {
        continue;
      }
      const element =
        record.target instanceof Element ? record.target : record.target.parentElement;
      if (record.attributeName === 'srcset' && !element?.matches(NATIVE_GIF)) {
        continue;
      }
      const row = element?.closest<HTMLElement>(ROW);
      const titleChanged = record.attributeName === 'title';
      if (titleChanged && element?.getAttribute('title') === '') {
        continue;
      }
      if (titleChanged && row) {
        this.rows.updateReplyTooltip(row);
        continue;
      }
      if (row) {
        this.rows.enqueue(row);
      }

      for (const node of record.addedNodes) {
        if (!(node instanceof HTMLElement) || node.closest(OWNED)) {
          continue;
        }
        if (node.matches(ROW)) {
          this.rows.enqueue(node);
        } else if (!row) {
          this.rows.enqueueWithin(node);
        }

        if (row) {
          continue;
        }
        if (node.matches(EDITOR) || node.querySelector(EDITOR)) {
          editorChanged = true;
        }
        if (this.settings.autoClaimBonus) {
          this.points.discover(node);
        }
      }
      for (const node of record.removedNodes) {
        if (node instanceof Element) {
          this.rows.releaseRemoved(node);
        }
      }
      if (!row && record.removedNodes.length) {
        editorChanged = true;
      }
    }
    if (editorChanged || this.composer.needsRemount) {
      this.composer.mount(this.root);
    }
  }
}

export function startTwitchChat(): Promise<void> {
  return new Chat().start();
}
