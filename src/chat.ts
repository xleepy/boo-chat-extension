import { applyAppearance } from './chat/appearance';
import { ChannelPointCollector } from './chat/channel-points';
import { ChatRows, isOwnMutation, OWNED } from './chat/chat-rows';
import { EmoteComposer } from './emotes/composer/composer';
import { EmoteCatalogLoader } from './emotes/emote-catalog-loader';
import { installChatSettingsEntry } from './settings/chat-settings';
import { emoteSettingKeys } from './settings/emote-preferences';
import { readLegacySettings } from './settings/legacy-settings';
import { watchPreviewSites } from './settings/preview-sites';
import { defaults, watchSettings } from './settings/settings';
import type { Settings, SettingKey } from './settings/settings';
import { setInterfaceLanguage } from './shared/i18n';
import { CHAT_ROOT, EDITOR, ROW, chatRoute } from './twitch/twitch-dom';
import type { ChatRoute } from './twitch/twitch-dom';

type ChatViews = typeof import('./chat/lit-views');

class Chat {
  private root?: HTMLElement;
  private route: ChatRoute = { key: '' };
  private settings = defaults;
  private readonly catalog = new EmoteCatalogLoader(({ catalogChanged }) => {
    if (catalogChanged) this.composer.refresh();
    this.rows.invalidate();
  });
  private readonly composer: EmoteComposer;
  private readonly points = new ChannelPointCollector();
  private readonly rows: ChatRows;
  private readonly hostObserver = new MutationObserver(records => {
    if (this.root?.isConnected) return;
    if (this.root || records.some(record => Array.from(record.addedNodes).some(node =>
      node instanceof Element && (node.matches(CHAT_ROOT) || node.querySelector(CHAT_ROOT))))) this.syncRoot();
  });
  private readonly rowObserver = new MutationObserver(records => this.onChatChange(records));

  constructor(private readonly views?: ChatViews) {
    this.composer = new EmoteComposer(() => this.settings, () => this.catalog.current.catalog, views);
    this.rows = new ChatRows(() => ({
      settings: this.settings,
      emotes: this.catalog.current.catalog.byCode,
      channelLogin: this.catalog.current.channelLogin,
    }), views?.createPreviewRenderer);
  }

  async start(): Promise<void> {
    const { initial } = watchSettings(patch => this.updateSettings(patch));
    this.updateSettings(await initial);
    watchPreviewSites(sites => this.rows.updatePreviewSites(sites));

    this.syncRoot();
    installChatSettingsEntry(this.views?.openSettingsDialog);
    this.hostObserver.observe(document.body, { childList: true, subtree: true });
    window.navigation?.addEventListener('currententrychange', () => this.syncRoot());
    window.addEventListener('popstate', () => this.syncRoot());
    window.addEventListener('languagechange', () => {
      if (this.settings.language === 'auto') this.updateSettings({ language: 'auto' });
    });

    try {
      const legacy = readLegacySettings(window.localStorage);
      if (Object.keys(legacy).length) await chrome.runtime.sendMessage({ type: 'import-settings', settings: legacy });
    } catch {
      // Chrome can restrict site storage in embedded or private contexts.
    }
  }

  private syncRoot(): void {
    const route = chatRoute(location.pathname);
    if (this.root?.isConnected && this.route.key === route.key) {
      return;
    }

    const next = document.querySelector<HTMLElement>(CHAT_ROOT);
    if (!next && !this.root) {
      return;
    }
    this.rowObserver.disconnect();
    // Twitch may reuse the editor between channels. Dismiss the previous channel's picker.
    if (next === this.root) {
      this.composer.mount(undefined);
    }
    this.root = next ?? undefined;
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
        attributeFilter: ['data-a-target', 'data-a-user', 'href', 'aria-label', 'alt', 'src'],
      });
      this.rows.invalidate();
    }
    this.catalog.mount(this.root, route);
  }

  private updateSettings(patch: Partial<Settings>): void {
    this.settings = { ...this.settings, ...patch };
    const languageChanged = patch.language !== undefined && setInterfaceLanguage(patch.language);
    applyAppearance(this.settings);
    this.rows.updateSettings(patch);
    if (languageChanged) this.rows.refreshLabels();
    if ('autoClaimBonus' in patch) this.points.mount(this.root, this.settings.autoClaimBonus);

    const catalogChanged = this.catalog.updateSettings(this.settings);
    const keys = Object.keys(patch) as SettingKey[];
    if (!catalogChanged && (languageChanged || keys.some(key => emoteSettingKeys.has(key)))) this.composer.refresh();
  }

  private onChatChange(records: MutationRecord[]): void {
    let editorChanged = false;
    for (const record of records) {
      if (isOwnMutation(record)) {
        continue;
      }
      const element = record.target instanceof Element ? record.target : record.target.parentElement;
      const row = element?.closest<HTMLElement>(ROW);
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
    if (editorChanged) {
      this.composer.mount(this.root);
    }
  }
}

async function startChat(): Promise<void> {
  // A page can disallow the Trusted Types policy Lit needs for its templates.
  const views = await import('./chat/lit-views').catch((error: unknown) => {
    const policyDenied = error instanceof TypeError && error.message.includes('TrustedTypePolicyFactory')
      && error.message.includes('lit-html');
    if (!policyDenied) console.warn('Boo Chat Extension: Could not load chat templates', error);
    return undefined;
  });
  await new Chat(views).start();
}

void startChat().catch(error => console.warn('Boo Chat Extension:', error));
