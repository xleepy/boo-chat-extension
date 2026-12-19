import { applyAppearance } from '@/features/chat-appearance';
import { ChannelPointCollector } from '@/features/channel-points';
import { ChatRows, chatMutationTarget, OWNED } from '@/widgets/chat-messages';
import { EmoteComposer } from '@/widgets/chat-composer';
import { EmoteCatalogLoader } from './emote-catalog-loader';
import { installChatSettingsEntry } from '@/widgets/settings-panel';
import { defaults, readLegacySettings, watchSettings } from '@/entities/settings';
import type { Settings } from '@/entities/settings';
import { watchPreviewSites } from '@/entities/preview-site';
import { createLocaleStore } from '@/shared/i18n';
import { CHAT_ROOT, ROW, chatRoute, watchTwitchChatRewards } from '@/shared/lib/twitch';
import type { ChatRoute } from '@/shared/lib/twitch';

function containsChatRoot(node: Node): boolean {
  if (!(node instanceof Element)) {
    return false;
  }
  return node.matches(CHAT_ROOT) || node.querySelector(CHAT_ROOT) !== null;
}

class Chat {
  private root?: HTMLElement;
  private route: ChatRoute = { key: '' };
  private settings = defaults;
  private readonly locale = createLocaleStore(defaults.language);
  private readonly catalog = new EmoteCatalogLoader((change) => {
    if (change === 'status') {
      this.composer.refreshCatalog();
      return;
    }
    this.composer.refresh();
    if (change === 'messages') {
      this.rows.invalidate();
    }
  });
  private readonly composer: EmoteComposer;
  private readonly points = new ChannelPointCollector();
  private readonly rows: ChatRows;
  private readonly hostObserver = new MutationObserver((records) => {
    if (this.root?.isConnected) {
      return;
    }
    if (this.root) {
      this.syncRoot();
      return;
    }
    const chatAdded = records.some((record) => record.addedNodes.values().some(containsChatRoot));
    if (chatAdded) {
      this.syncRoot();
    }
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
    const settings = await initial;
    this.updateSettings(settings);
    watchPreviewSites((patch) => this.rows.updatePreviewSites(patch));

    this.syncRoot();
    installChatSettingsEntry(this.locale);
    this.hostObserver.observe(document.body, { childList: true, subtree: true });
    window.navigation?.addEventListener('currententrychange', () => this.syncRoot());
    window.addEventListener('popstate', () => this.syncRoot());
    window.addEventListener('languagechange', () => {
      if (this.settings.language === 'auto') {
        this.locale.getState().setLanguage('auto');
      }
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
    if (patch.language !== undefined) {
      this.locale.getState().setLanguage(patch.language);
    }
    applyAppearance(this.settings);
    this.rows.updateSettings(patch);
    if ('autoClaimBonus' in patch) {
      this.points.mount(this.root, this.settings.autoClaimBonus);
    }

    const catalogChanged = this.catalog.updateSettings(this.settings);
    if (!catalogChanged) {
      this.composer.updateSettings(patch);
    }
  }

  private onChatChange(records: MutationRecord[]): void {
    this.composer.syncEditor(records);
    for (const record of records) {
      const element = chatMutationTarget(record);
      if (!element) {
        continue;
      }
      if (record.attributeName === 'data-a-target' && element instanceof HTMLElement) {
        this.rows.updateRowBoundary(element);
      }
      const row = element.closest<HTMLElement>(ROW);
      if (record.attributeName === 'title' && row) {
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
        this.rows.enqueueWithin(node);

        if (!row && this.settings.autoClaimBonus) {
          this.points.discover(node);
        }
      }
      for (const node of record.removedNodes) {
        if (node instanceof Element) {
          this.rows.releaseRemoved(node);
        }
      }
    }
  }
}

export function startTwitchChat(): Promise<void> {
  return new Chat().start();
}
