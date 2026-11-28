import { html, nothing } from 'lit';
import type { TemplateResult } from 'lit';
import type { Translate } from '../shared/i18n';
import { closeButton } from '../ui/close-button';
import { checkboxField, colorField, field, fieldGroup, numberField, selectField } from '../ui/form-fields';
import type { FieldLayout } from '../ui/form-fields';
import { tabs } from '../ui/tabs';
import { emotePreferences } from './emote-preferences';
import { previewSiteList } from './preview-site-list';
import { languageNames, ranges } from './settings';
import type { SettingKey, Settings } from './settings';

const manifest = chrome.runtime.getManifest();
const settingsTabs = [
  { id: 'general', label: 'settingsTabGeneral' },
  { id: 'emotes', label: undefined },
  { id: 'media', label: 'settingsTabLinks' },
  { id: 'chat', label: 'settingsTabChat' },
  { id: 'filters', label: 'settingsTabFilters' },
  { id: 'about', label: 'settingsTabAbout' },
] as const;

export type SettingsTab = (typeof settingsTabs)[number]['id'];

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
  onChange: (event: Event) => void;
  forgetSite: (site: string) => void;
  dismiss?: () => void;
}

export function inputValue(name: SettingKey, value: Settings[SettingKey]): string {
  return name === 'stripeColor' && value === '' ? '#352b44' : String(value);
}

function checkbox({ settings, disabled }: Fields, label: string, name: CheckboxSetting): TemplateResult {
  return checkboxField({ label, name, disabled, checked: settings[name] });
}

function number({ settings, disabled }: Fields, label: string, name: keyof typeof ranges, step?: number): TemplateResult {
  const [min, max] = ranges[name];
  return numberField({ label, name, disabled, value: settings[name], min, max, step });
}

function color({ settings, disabled }: Fields, label: string, name: 'stripeColor' | 'highlightColor'): TemplateResult {
  return colorField({ label, name, disabled, value: inputValue(name, settings[name]) });
}

function select(
  { settings, disabled }: Fields,
  label: string,
  name: 'language' | 'mediaMode' | 'chatSide' | 'deletedMode',
  options: Record<string, string>,
  layout?: FieldLayout,
): TemplateResult {
  return selectField({
    label, name, disabled, layout, value: settings[name],
    options: Object.entries(options).map(([value, label]) => ({
      value, label, language: name === 'language' && value !== 'auto' ? value : undefined,
    })),
  });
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
    }, 'stacked'),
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
    ${fieldGroup(message('settingsAppearance'), html`
      ${field(message('settingsFontFamily'), html`
        <input type="text" name="fontFamily" maxlength="80" placeholder=${message('settingsTwitchDefault')}
          .value=${settings.fontFamily} ?disabled=${disabled}>
      `, 'stacked')}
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
    `)}
    ${fieldGroup(message('settingsMessages'), html`
      ${checkbox(state, message('settingsReplies'), 'showReplies')}
      ${checkbox(state, message('settingsPinned'), 'showPinned')}
      ${checkbox(state, message('settingsCommunity'), 'showCommunity')}
      ${checkbox(state, message('settingsAutoClaimBonus'), 'autoClaimBonus')}
      ${checkbox(state, message('settingsCopyMessages'), 'copyMessages')}
      ${select(state, message('settingsDeletedMode'), 'deletedMode', {
        twitch: message('settingsTwitchDefault'), show: message('settingsDeletedShow'), highlight: message('settingsDeletedHighlight'), hide: message('settingsDeletedHide'),
      }, 'stacked')}
      ${checkbox(state, message('settingsDimDeleted'), 'dimDeleted')}
    `)}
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
    ${field(message('settingsHideRules'), rules('hideRules'), 'stacked')}
    ${field(message('settingsHighlightRules'), rules('highlightRules'), 'stacked')}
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
  const { list, panels } = tabs({
    label: message('settings'),
    items: settingsTabs.map(({ id, label }) => ({
      id,
      label: label ? message(label) : '7TV',
      content: fields[id],
      focusable: id === 'about',
    })),
    active: view.tab,
    onSelect: view.selectTab,
  });

  return html`
    <main>
      <header>
        <h1 id="settings-title">${manifest.name}</h1>
        <output id="status" role="status" aria-live="polite">${view.status}</output>
        ${view.dismiss ? closeButton({
          label: message('settingsClose'), dismiss: view.dismiss, className: 'settings-close', autofocus: true,
        }) : nothing}
      </header>
      ${list}
      <form @change=${view.onChange} @submit=${onSubmit}>${panels}</form>
    </main>
  `;
}
