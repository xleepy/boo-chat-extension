import { html, nothing, render } from 'lit';
import { guard } from 'lit/directives/guard.js';
import { repeat } from 'lit/directives/repeat.js';
import { emoteImage } from '../image';
import type { CreateSuggestionRenderer } from './emote-suggestions';

export const createLitSuggestionRenderer: CreateSuggestionRenderer = (list, accept) => state => {
  if (!state) {
    render(nothing, list);
    return;
  }
  const { items, selected, animated } = state;
  render(repeat(items, item => item.code, (item, index) => html`
    <button type="button" class="tcl-palette-emote" id=${list.id + '-' + index} tabindex="-1"
      title=${item.code} role="option" aria-label=${item.code} aria-selected=${String(index === selected)}
      @pointerdown=${(event: PointerEvent) => event.preventDefault()} @click=${() => accept(item)}>
      ${guard([item, animated], () => emoteImage(item, animated))}
    </button>
  `), list);
};
