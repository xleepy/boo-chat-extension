import { memo, useState } from 'react';
import type { MouseEvent } from 'react';
import type { Translate } from '@/shared/i18n';
import { useI18n } from '@/shared/ui/i18n';
import type { EmoteSelection } from '@/entities/emote';
import { emoteProviderNames, emoteSource } from '@/entities/emote';
import type { PageEnd, PickerEmote, PickerGroup } from '../model/palette-types';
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

export function createPageEndWatcher(onPageEnds: (pages: readonly PageEnd[]) => void) {
  const targets = new Map<Element, PageEnd>();
  let observer: IntersectionObserver | undefined;
  return (target: HTMLDivElement, page: PageEnd) => {
    const catalog = target.closest('.catalog');
    if (!catalog) {
      return;
    }
    observer ??= new IntersectionObserver(
      (entries) => {
        if (!catalog.isConnected) {
          return;
        }
        const visible: PageEnd[] = [];
        for (const entry of entries) {
          const current = targets.get(entry.target);
          if (current && entry.isIntersecting && catalog.contains(entry.target)) {
            visible.push(current);
          }
        }
        if (visible.length) {
          onPageEnds(visible);
        }
      },
      { root: catalog, rootMargin: '0px 0px 72px' },
    );
    targets.set(target, page);
    observer.observe(target);
    return () => {
      targets.delete(target);
      observer?.unobserve(target);
      if (!targets.size) {
        observer?.disconnect();
        observer?.takeRecords();
      }
    };
  };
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
  query,
  limit,
  animated,
  onInsert,
  watchPageEnd,
}: {
  group: PickerGroup;
  query: string;
  limit: number;
  animated: boolean;
  onInsert: (emote: EmoteSelection) => void;
  watchPageEnd: ReturnType<typeof createPageEndWatcher>;
}) {
  const { message } = useI18n();
  const [watch] = useState(createThumbnailWatcher);
  const title = groupTitle(group, message);
  // Keep each button under the same parent when live updates move it across page boundaries.
  const emotes = group.emotes.slice(0, limit);
  // Different searches can share a group and offset. Give only the marker a new
  // identity so a queued observation cannot advance another search or move focus.
  function observeEnd(target: HTMLDivElement | null) {
    if (target) {
      return watchPageEnd(target, { group: group.id, offset: limit });
    }
  }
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
        <div key={`${query}:${limit}`} ref={observeEnd} className="page-end" aria-hidden="true" />
      )}
      {!emotes.length && <p className="empty">{message('emoteUnavailable')}</p>}
    </section>
  );
}
