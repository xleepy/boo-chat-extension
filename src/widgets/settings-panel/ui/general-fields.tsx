import type { SettingsFields } from '../model/form';
import { SettingSelect } from './setting-select';

export function GeneralFields(fields: SettingsFields) {
  return <SettingSelect {...fields} name="language" />;
}
