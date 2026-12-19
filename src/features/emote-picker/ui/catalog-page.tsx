import type { MouseEvent } from 'react';
import type { Translate } from '@/shared/i18n';
import { useI18n } from '@/shared/ui/i18n';
import type { EmoteSelection } from '@/entities/emote';
import { emoteProviderNames, emoteSource } from '@/entities/emote';
import type { PickerEmote, PickerGroup, PickerPage } from '../model/palette-types';
import { groupTitleKeys } from './group-title-keys';
import { PickerIcon } from './picker-icons';

function groupTitle(group: PickerGroup, message: Translate): string {
  if (!group.provider) {
    return message(groupTitleKeys[group.scope]);
  }
  let scope: string;
  if (group.scope === 'channel') {
    scope = group.channelLogin ?? message('emoteChannel');
  } else {
    scope = message('emoteGlobal');
  }
  return `${emoteProviderNames[group.provider]} · ${scope}`;
}

function EmoteTile({
  emote,
  animated,
  onInsert,
}: {
  emote: PickerEmote;
  animated: boolean;
  onInsert: (emote: EmoteSelection) => void;
}) {
  const { message } = useI18n();
  let label = emote.code;
  if (emote.locked) {
    label = message('emoteLocked', emote.code);
  }

  function insert(event: MouseEvent<HTMLButtonElement>): void {
    if (event.isTrusted) {
      onInsert(emote);
    }
  }

  return (
    <button
      className="emote"
      type="button"
      title={label}
      aria-label={label}
      disabled={emote.locked}
      onClick={insert}
    >
      <img
        src={emoteSource(emote, animated)}
        alt=""
        width={emote.width}
        height={emote.height}
        decoding="async"
        loading="lazy"
        referrerPolicy="no-referrer"
        data-tcl-code={emote.code}
      />
      {emote.locked && <PickerIcon name="lock" />}
    </button>
  );
}

export function CatalogPage({
  page,
  animated,
  onInsert,
}: {
  page: PickerPage;
  animated: boolean;
  onInsert: (emote: EmoteSelection) => void;
}) {
  const { message } = useI18n();
  const title = groupTitle(page, message);
  const hasEmotes = page.emotes.length > 0;
  const hasNextPage = hasEmotes && page.nextOffset !== undefined;
  return (
    <section aria-label={title} data-group={page.id}>
      <h3>
        <PickerIcon name={page.scope} />
        {title}
      </h3>
      {hasEmotes && (
        <div className="grid">
          {page.emotes.map((emote) => (
            <EmoteTile key={emote.code} emote={emote} animated={animated} onInsert={onInsert} />
          ))}
        </div>
      )}
      {hasNextPage && (
        <div
          className="page-end"
          data-next-group={page.id}
          data-next-offset={page.nextOffset}
          aria-hidden="true"
        />
      )}
      {!hasEmotes && <p className="empty">{message('emoteUnavailable')}</p>}
    </section>
  );
}
