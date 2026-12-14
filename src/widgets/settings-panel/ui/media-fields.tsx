import { useI18n } from '@/shared/ui/i18n';
import type { SettingsFields } from '../model/form';
import { SettingCheckbox } from './setting-checkbox';
import { SettingNumber } from './setting-number';
import { SettingSelect } from './setting-select';

export function MediaFields(fields: SettingsFields) {
  const { message } = useI18n();
  const hideImages = fields.settings.mediaMode === 'hide';
  return (
    <>
      <SettingSelect {...fields} name="mediaMode" layout="stacked" />
      {hideImages && <p>{message('settingsMediaHideHint')}</p>}
      <SettingCheckbox {...fields} name="blurPreviews" />
      <SettingCheckbox {...fields} name="zoomPreviews" />
      <SettingNumber {...fields} name="imageWidth" />
      <SettingNumber {...fields} name="imageHeight" />
      <SettingCheckbox {...fields} name="hideNativeGifs" />
    </>
  );
}
