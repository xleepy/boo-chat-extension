import type { CSSProperties, MouseEvent, PointerEvent } from 'react';
import { useStore } from 'zustand';
import { emoteSource } from '@/entities/emote';
import { useI18n } from '@/shared/ui/i18n';
import type { Suggestion, SuggestionStore } from '../model/suggestion';

function preserveEditorFocus(event: PointerEvent<HTMLButtonElement>): void {
  event.preventDefault();
}

export function SuggestionListView({
  listId,
  store,
  onAccept,
}: {
  listId: string;
  store: SuggestionStore;
  onAccept: (item: Suggestion, event: MouseEvent['nativeEvent']) => void;
}) {
  const shown = useStore(store, (state) => state.shown);
  const { message } = useI18n();
  if (!shown) {
    return null;
  }
  const { items, selected, animated } = shown;

  return (
    <div
      className="tcl-palette tcl-palette-list"
      id={listId}
      role="listbox"
      aria-label={message('emoteSuggestions')}
    >
      {items.map((item, index) => (
        <button
          key={item.code}
          type="button"
          className="tcl-palette-emote"
          id={listId + '-' + index}
          tabIndex={-1}
          title={item.code}
          role="option"
          aria-label={item.code}
          aria-selected={index === selected}
          onPointerDown={preserveEditorFocus}
          onClick={(event) => onAccept(item, event.nativeEvent)}
        >
          <img
            className="tcl-emote-image"
            src={emoteSource(item, animated)}
            alt={item.code}
            data-tcl-code={item.code}
            width={item.width}
            height={item.height}
            decoding="async"
            referrerPolicy="no-referrer"
            style={
              {
                '--tcl-asset-width': String(item.width),
                '--tcl-asset-height': String(item.height),
              } as CSSProperties
            }
          />
        </button>
      ))}
    </div>
  );
}
