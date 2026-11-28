import { createSettingsPanel } from './settings-form';
import { mountSettingsPanel } from './settings-panel';

const panel = createSettingsPanel();
document.body.append(panel);
mountSettingsPanel(panel);
