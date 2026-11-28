import type { SettingsFields } from '../model/form';
import { SettingCheckbox } from './setting-checkbox';
import { SettingNumber } from './setting-number';
import { SettingSelect } from './setting-select';

export function MediaFields(fields: SettingsFields) {
  const { message } = useI18n();
  return (
    <>
      <SettingSelect
        {...fields}
        label={message('settingsMediaMode')}
        name="mediaMode"
        labels={{
          both: message('settingsMediaBoth'),
          links: message('settingsMediaLinks'),
          preview: message('settingsMediaPreview'),
          hide: message('settingsMediaHide'),
        }}
        layout="stacked"
      />
      <SettingCheckbox {...fields} label={message('settingsBlurPreviews')} name="blurPreviews" />
      <SettingCheckbox {...fields} label={message('settingsZoomPreviews')} name="zoomPreviews" />
      <SettingNumber {...fields} label={message('settingsImageWidth')} name="imageWidth" />
      <SettingNumber {...fields} label={message('settingsImageHeight')} name="imageHeight" />
      <SettingCheckbox
        {...fields}
        label={message('settingsHideNativeGifs')}
        name="hideNativeGifs"
      />
    </>
  );
}
import { useI18n } from '@/shared/ui/i18n';
