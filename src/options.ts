import { createSettingsPanel } from './settings/settings-form';
import { mountSettingsPanel } from './settings/settings-panel';

const panel = createSettingsPanel();
document.body.append(panel);
mountSettingsPanel(panel);
