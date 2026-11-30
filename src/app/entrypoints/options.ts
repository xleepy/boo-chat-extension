import { mountSettingsPanel } from '@/widgets/settings-panel';

mountSettingsPanel(document.body, {
  languageRoot: document.documentElement,
  showLegacyImport: true,
});
