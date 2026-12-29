import { memo, useState } from 'react';
import type { MouseEvent } from 'react';
import type { Translate } from '@/shared/i18n';
import { useI18n } from '@/shared/ui/i18n';
import type { EmoteSelection } from '@/entities/emote';
import { emoteProviderNames, emoteSource } from '@/entities/emote';
import type { PickerEmote, PickerGroup } from '../model/palette-types';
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

type ThumbnailListener = (visible: boolean) => void;

function createThumbnailWatcher() {
  const listeners = new WeakMap<Element, ThumbnailListener>();
  let observer: IntersectionObserver | undefined;
  return (button: HTMLButtonElement, onChange: ThumbnailListener) => {
    observer ??= new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          listeners.get(entry.target)?.(entry.isIntersecting);
        }
      },
      { root: button.closest('.catalog'), rootMargin: '100px 0px' },
    );
    listeners.set(button, onChange);
    observer.observe(button);
    return () => {
      observer?.unobserve(button);
      listeners.delete(button);
    };
  };
}

interface TileOptions {
  emote: PickerEmote;
  animated: boolean;
  onInsert: (emote: EmoteSelection) => void;
  watch: ReturnType<typeof createThumbnailWatcher>;
}

// Paging rebuilds the list of elements. Skip buttons whose emote and controls have not changed.
const EmoteTile = memo(function EmoteTile({ emote, animated, onInsert, watch }: TileOptions) {
  const { message } = useI18n();
  const [visible, setVisible] = useState(true);
  // Only release the image. Keep the button in the grid and keyboard navigation order.
  function observe(button: HTMLButtonElement | null) {
    if (button) {
      return watch(button, setVisible);
    }
  }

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
      ref={observe}
      className="emote"
      type="button"
      title={label}
      aria-label={label}
      disabled={emote.locked}
      onClick={insert}
    >
      {visible && (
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
      )}
      {emote.locked && <PickerIcon name="lock" />}
    </button>
  );
});

export function CatalogPage({
  group,
  limit,
  animated,
  onInsert,
}: {
  group: PickerGroup;
  limit: number;
  animated: boolean;
  onInsert: (emote: EmoteSelection) => void;
}) {
  const { message } = useI18n();
  const [watch] = useState(createThumbnailWatcher);
  const title = groupTitle(group, message);
  // Keep each button under the same parent when live updates move it across page boundaries.
  const emotes = group.emotes.slice(0, limit);
  return (
    <section aria-label={title} data-group={group.id}>
      <h3>
        <PickerIcon name={group.scope} />
        {title}
      </h3>
      {emotes.length > 0 && (
        <div className="grid">
          {emotes.map((emote) => (
            <EmoteTile
              key={emote.code}
              emote={emote}
              animated={animated}
              onInsert={onInsert}
              watch={watch}
            />
          ))}
        </div>
      )}
      {group.emotes.length > limit && (
        <div
          className="page-end"
          data-next-group={group.id}
          data-next-offset={limit}
          aria-hidden="true"
        />
      )}
      {!emotes.length && <p className="empty">{message('emoteUnavailable')}</p>}
    </section>
  );
}
