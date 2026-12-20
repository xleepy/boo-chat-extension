import { use } from 'react';
import { defaults } from '@/entities/settings';
import type { Settings } from '@/entities/settings';
import type { ChatPauseFieldValue } from '../model/chat-pause';
import type { SettingsTab } from '../model/form';
import { ChatFields } from './chat-fields';
import { EmoteFields } from './emote-fields';
import { FilterFields } from './filter-fields';
import { GeneralFields } from './general-fields';
import { MediaFields } from './media-fields';

const tabFields = {
  general: GeneralFields,
  emotes: EmoteFields,
  media: MediaFields,
  chat: ChatFields,
  filters: FilterFields,
};

export function SettingsTabFields({
  tab,
  initialSettings,
  settings,
  chatPause,
}: {
  tab: Exclude<SettingsTab, 'about'>;
  initialSettings: Promise<Settings | undefined>;
  settings?: Settings;
  chatPause: ChatPauseFieldValue;
}) {
  const saved = use(initialSettings);
  const Fields = tabFields[tab];
  return (
    <Fields settings={settings ?? saved ?? defaults} disabled={!saved} chatPause={chatPause} />
  );
}
