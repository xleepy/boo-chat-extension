import type { KeyboardEvent } from 'react';
import { tabId } from './tab-model';
import type { TabsOptions } from './tab-model';

export function TabList<Id extends string>({
  label,
  items,
  active,
  onSelect,
}: TabsOptions<Id> & {
  label: string;
  onSelect: (id: Id) => void;
}) {
  function onTabKey(event: KeyboardEvent<HTMLButtonElement>, index: number): void {
    const { length } = items;
    const targets: Record<string, number> = {
      ArrowLeft: (index - 1 + length) % length,
      ArrowRight: (index + 1) % length,
      Home: 0,
      End: length - 1,
    };
    const nextIndex = targets[event.key];
    const target = items[nextIndex];
    if (!target) {
      return;
    }

    event.preventDefault();
    const list = event.currentTarget.parentElement;
    onSelect(target.id);
    list?.querySelectorAll<HTMLButtonElement>('[role="tab"]')[nextIndex]?.focus();
  }

  return (
    <nav className="boo-tabs" role="tablist" aria-label={label}>
      {items.map(({ id, label }, index) => {
        const selected = id === active;
        let tabIndex = -1;
        if (selected) {
          tabIndex = 0;
        }
        return (
          <button
            key={id}
            id={tabId(id)}
            type="button"
            role="tab"
            aria-controls={id}
            aria-selected={selected}
            tabIndex={tabIndex}
            onClick={() => onSelect(id)}
            onKeyDown={(event) => onTabKey(event, index)}
          >
            {label}
          </button>
        );
      })}
    </nav>
  );
}
