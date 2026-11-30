import type { SettingsFields } from '../model/form';
import { SettingCheckbox } from './setting-checkbox';
import { SettingNumber } from './setting-number';
import { SettingSelect } from './setting-select';

export function MediaFields(fields: SettingsFields) {
  return (
    <>
      <SettingSelect {...fields} name="mediaMode" layout="stacked" />
      <SettingCheckbox {...fields} name="blurPreviews" />
      <SettingCheckbox {...fields} name="zoomPreviews" />
      <SettingNumber {...fields} name="imageWidth" />
      <SettingNumber {...fields} name="imageHeight" />
      <SettingCheckbox {...fields} name="hideNativeGifs" />
    </>
  );
}
