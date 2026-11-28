import type { CSSProperties, PointerEvent } from 'react';
import { useStore } from 'zustand';
import { emoteSource } from '@/entities/emote';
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
  onAccept: (item: Suggestion) => void;
}) {
  const { shown, label } = useStore(store);
  if (!shown) return null;
  const { items, selected, animated } = shown;

  return (
    <div className="tcl-palette tcl-palette-list" id={listId} role="listbox" aria-label={label}>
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
          onClick={() => onAccept(item)}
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
