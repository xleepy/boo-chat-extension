import { tabId } from './tab-model';
import type { TabsOptions } from './tab-model';

// Keep the list and panels in the same DOM tree for their ARIA references.
export function TabPanels<Id extends string>({ items, active }: TabsOptions<Id>) {
  return items.map(({ id, content, focusable }) => {
    let tabIndex: number | undefined;
    if (focusable) {
      tabIndex = 0;
    }
    return (
      <section
        key={id}
        id={id}
        role="tabpanel"
        aria-labelledby={tabId(id)}
        tabIndex={tabIndex}
        hidden={id !== active}
      >
        {content}
      </section>
    );
  });
}
