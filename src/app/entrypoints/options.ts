import { readLegacyImport } from '@/entities/settings';
import { mountSettingsPanel } from '@/widgets/settings-panel';

mountSettingsPanel(document.body, {
  languageRoot: document.documentElement,
  legacyImport: readLegacyImport().catch(() => undefined),
});
