import { html, nothing } from 'lit';
import type { TemplateResult } from 'lit';

interface Tab<Id extends string> {
  id: Id;
  label: string;
  content: TemplateResult | readonly TemplateResult[];
  focusable?: boolean;
}

interface TabsOptions<Id extends string> {
  label: string;
  items: readonly Tab<Id>[];
  active: Id;
  onSelect: (id: Id) => void;
}

// Render the list and panels in the same DOM tree so their ARIA references resolve.
export function tabs<Id extends string>({ label, items, active, onSelect }: TabsOptions<Id>) {
  const tabId = (id: Id) => 'tab-' + id;

  function onTabKey(event: KeyboardEvent, index: number): void {
    const { length } = items;
    const targets: Record<string, number> = {
      ArrowLeft: (index - 1 + length) % length,
      ArrowRight: (index + 1) % length,
      Home: 0,
      End: length - 1,
    };
    const nextIndex = targets[event.key];
    const target = items[nextIndex];
    if (!target) return;

    event.preventDefault();
    const list = (event.currentTarget as HTMLButtonElement).parentElement;
    onSelect(target.id);
    list?.querySelectorAll<HTMLButtonElement>('[role="tab"]')[nextIndex]?.focus();
  }

  return {
    list: html`
      <nav class="boo-tabs" role="tablist" aria-label=${label}>
        ${items.map(({ id, label }, index) => html`
          <button id=${tabId(id)} type="button" role="tab" aria-controls=${id}
            aria-selected=${String(id === active)} tabindex=${id === active ? 0 : -1}
            @click=${() => onSelect(id)} @keydown=${(event: KeyboardEvent) => onTabKey(event, index)}>${label}</button>
        `)}
      </nav>
    `,
    panels: items.map(({ id, content, focusable }) => html`
      <section id=${id} role="tabpanel" aria-labelledby=${tabId(id)}
        tabindex=${focusable ? 0 : nothing} ?hidden=${id !== active}>${content}</section>
    `),
  };
}
