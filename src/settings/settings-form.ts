import { html, nothing } from 'lit';
import type { TemplateResult } from 'lit';
import type { Translate } from '../shared/i18n';
import { emotePreferences } from './emote-preferences';
import { previewSiteList } from './preview-site-list';
import { languageNames, ranges } from './settings';
import type { SettingKey, Settings } from './settings';

const manifest = chrome.runtime.getManifest();
const tabLabelKeys = {
  general: 'settingsTabGeneral',
  emotes: undefined,
  media: 'settingsTabLinks',
  chat: 'settingsTabChat',
  filters: 'settingsTabFilters',
  about: 'settingsTabAbout',
} as const;

export type SettingsTab = keyof typeof tabLabelKeys;
export const settingsTabs = Object.keys(tabLabelKeys) as SettingsTab[];

type CheckboxSetting = {
  [Key in SettingKey]: Settings[Key] extends boolean ? Key : never;
}[SettingKey];

interface Fields {
  settings: Settings;
  disabled: boolean;
  message: Translate;
}

interface SettingsView extends Fields {
  tab: SettingsTab;
  status: string;
  previewSites: readonly string[];
  selectTab: (tab: SettingsTab) => void;
  onTabKey: (tab: SettingsTab, event: KeyboardEvent) => void;
  onChange: (event: Event) => void;
  forgetSite: (site: string) => void;
  dismiss?: () => void;
}

export function inputValue(name: SettingKey, value: Settings[SettingKey]): string {
  return name === 'stripeColor' && value === '' ? '#352b44' : String(value);
}

function field(label: string, control: TemplateResult, stacked = false): TemplateResult {
  return html`<label class=${stacked ? 'stack' : nothing}>${label}${control}</label>`;
}

function checkbox({ settings, disabled }: Fields, label: string, name: CheckboxSetting): TemplateResult {
  return field(label, html`<input type="checkbox" name=${name} .checked=${settings[name]} ?disabled=${disabled}>`);
}

function number({ settings, disabled }: Fields, label: string, name: keyof typeof ranges, step = 1): TemplateResult {
  const [min, max] = ranges[name];
  return field(label, html`
    <input type="number" name=${name} min=${min} max=${max} step=${step} .value=${String(settings[name])} ?disabled=${disabled}>
  `);
}

function color({ settings, disabled }: Fields, label: string, name: 'stripeColor' | 'highlightColor'): TemplateResult {
  return field(label, html`
    <input type="color" name=${name} .value=${inputValue(name, settings[name])} ?disabled=${disabled}>
  `);
}

function select(
  { settings, disabled }: Fields,
  label: string,
  name: 'language' | 'mediaMode' | 'chatSide' | 'deletedMode',
  options: Record<string, string>,
  stacked = false,
): TemplateResult {
  return field(label, html`
    <select name=${name} ?disabled=${disabled}>
      ${Object.entries(options).map(([value, text]) => html`
        <option value=${value} lang=${name === 'language' && value !== 'auto' ? value : nothing}
          .selected=${settings[name] === value}>${text}</option>
      `)}
    </select>
  `, stacked);
}

function generalFields(state: Fields): TemplateResult {
  const { message } = state;
  return select(state, message('settingsLanguage'), 'language', {
    auto: message('settingsBrowserLanguage'),
    ...languageNames,
  });
}

function emoteFields(state: Fields): TemplateResult[] {
  const { message } = state;
  return emotePreferences.map(preference => 'step' in preference
    ? number(state, message(preference.labelKey), preference.key, preference.step)
    : checkbox(state, message(preference.labelKey), preference.key));
}

function mediaFields(state: Fields): TemplateResult[] {
  const { message } = state;
  return [
    select(state, message('settingsMediaMode'), 'mediaMode', {
      both: message('settingsMediaBoth'), links: message('settingsMediaLinks'), preview: message('settingsMediaPreview'), hide: message('settingsMediaHide'),
    }, true),
    checkbox(state, message('settingsBlurPreviews'), 'blurPreviews'),
    checkbox(state, message('settingsZoomPreviews'), 'zoomPreviews'),
    number(state, message('settingsImageWidth'), 'imageWidth'),
    number(state, message('settingsImageHeight'), 'imageHeight'),
    checkbox(state, message('settingsHideNativeGifs'), 'hideNativeGifs'),
  ];
}

function chatFields(state: Fields): TemplateResult {
  const { settings, disabled, message } = state;
  return html`
    <fieldset>
      <legend>${message('settingsAppearance')}</legend>
      ${field(message('settingsFontFamily'), html`
        <input type="text" name="fontFamily" maxlength="80" placeholder=${message('settingsTwitchDefault')}
          .value=${settings.fontFamily} ?disabled=${disabled}>
      `, true)}
      ${number(state, message('settingsFontSize'), 'fontSize')}
      ${number(state, message('settingsChatWidth'), 'chatWidth')}
      ${select(state, message('settingsChatSide'), 'chatSide', { right: message('settingsChatRight'), left: message('settingsChatLeft') })}
      ${checkbox(state, message('settingsReverseChat'), 'reverseChat')}
      ${checkbox(state, message('settingsStripeChat'), 'stripeChat')}
      ${color(state, message('settingsStripeColor'), 'stripeColor')}
      ${checkbox(state, message('settingsNameColors'), 'showNameColors')}
      ${checkbox(state, message('settingsLocalizedNames'), 'showLocalizedNames')}
      ${checkbox(state, message('settingsBadges'), 'showBadges')}
      ${checkbox(state, message('settingsVodTimestamps'), 'showVodTimestamps')}
    </fieldset>
    <fieldset>
      <legend>${message('settingsMessages')}</legend>
      ${checkbox(state, message('settingsReplies'), 'showReplies')}
      ${checkbox(state, message('settingsPinned'), 'showPinned')}
      ${checkbox(state, message('settingsCommunity'), 'showCommunity')}
      ${checkbox(state, message('settingsAutoClaimBonus'), 'autoClaimBonus')}
      ${checkbox(state, message('settingsCopyMessages'), 'copyMessages')}
      ${select(state, message('settingsDeletedMode'), 'deletedMode', {
        twitch: message('settingsTwitchDefault'), show: message('settingsDeletedShow'), highlight: message('settingsDeletedHighlight'), hide: message('settingsDeletedHide'),
      }, true)}
      ${checkbox(state, message('settingsDimDeleted'), 'dimDeleted')}
    </fieldset>
  `;
}

function filterHelp(message: Translate): (TemplateResult | string)[] {
  const examples = new Map([
    ['{username}', message('settingsFilterUsername')],
    ['{badge}', message('settingsFilterBadge')],
    ['{exactText}', message('settingsFilterExactText')],
    ['{channel}', message('settingsFilterChannel')],
  ]);
  return message('settingsFilterHelp', [...examples.keys()]).split(/(\{\w+\})/g).map(part => {
    const example = examples.get(part);
    return example === undefined ? part : html`<code>${example}</code>`;
  });
}

function filterFields(state: Fields): TemplateResult {
  const { settings, disabled, message } = state;
  const rules = (name: 'hideRules' | 'highlightRules') => html`
    <textarea name=${name} rows="4" maxlength="12000" aria-describedby="filter-help"
      .value=${settings[name]} ?disabled=${disabled}></textarea>
  `;
  return html`
    <p id="filter-help">${filterHelp(message)}</p>
    ${field(message('settingsHideRules'), rules('hideRules'), true)}
    ${field(message('settingsHighlightRules'), rules('highlightRules'), true)}
    ${color(state, message('settingsHighlightColor'), 'highlightColor')}
    ${number(state, message('settingsHighlightOpacity'), 'highlightOpacity', 5)}
  `;
}

function aboutProject(message: Translate): TemplateResult {
  const { icons, version } = manifest;
  const icon = icons?.['128'];
  return html`
    <div class="settings-about">
      ${icon ? html`<img src=${chrome.runtime.getURL(icon)} alt="" width="64" height="64" loading="lazy">` : nothing}
      <div>
        <p>${message('extensionDescription')}</p>
        <p class="settings-version">${message('settingsVersion', version)}</p>
        <a href="https://github.com/xleepy/boo-chat-extension/issues" target="_blank" rel="noopener noreferrer">${message('settingsGitHub')}</a>
      </div>
    </div>
  `;
}

function onSubmit(event: SubmitEvent): void {
  event.preventDefault();
  if (event.currentTarget instanceof HTMLFormElement) event.currentTarget.querySelector<HTMLElement>(':focus')?.blur();
}

export function settingsPanelTemplate(view: SettingsView): TemplateResult {
  const { message } = view;
  const fields = {
    general: generalFields(view),
    emotes: emoteFields(view),
    media: html`${mediaFields(view)}${previewSiteList(view.previewSites, view.forgetSite, message)}`,
    chat: chatFields(view),
    filters: filterFields(view),
    about: aboutProject(message),
  };

  return html`
    <main>
      <header>
        <h1 id="settings-title">${manifest.name}</h1>
        <output id="status" role="status" aria-live="polite">${view.status}</output>
        ${view.dismiss ? html`
          <button type="button" class="settings-close" aria-label=${message('settingsClose')} autofocus @click=${view.dismiss}>×</button>
        ` : nothing}
      </header>
      <nav role="tablist" aria-label=${message('settings')}>
        ${settingsTabs.map(tab => {
          const label = tabLabelKeys[tab];
          return html`
            <button id=${'tab-' + tab} type="button" role="tab" aria-controls=${tab}
              aria-selected=${String(tab === view.tab)} tabindex=${tab === view.tab ? 0 : -1}
              @click=${() => view.selectTab(tab)} @keydown=${(event: KeyboardEvent) => view.onTabKey(tab, event)}>
              ${label ? message(label) : '7TV'}
            </button>
          `;
        })}
      </nav>
      <form @change=${view.onChange} @submit=${onSubmit}>
        ${settingsTabs.map(tab => html`
          <section id=${tab} role="tabpanel" aria-labelledby=${'tab-' + tab}
            tabindex=${tab === 'about' ? 0 : nothing} ?hidden=${tab !== view.tab}>${fields[tab]}</section>
        `)}
      </form>
    </main>
  `;
}
