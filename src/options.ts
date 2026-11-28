import { interfaceLanguage } from './shared/i18n';
import { mountSettingsPanel } from './settings/settings-panel';

document.documentElement.lang = interfaceLanguage;
mountSettingsPanel(document.body);
