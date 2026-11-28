import { html, render } from 'lit';
import type { CreatePreviewRenderer } from './link-previews';

export const createLitPreviewRenderer: CreatePreviewRenderer = ({ container, image, destination, actionButtons, imageHost }) =>
  ({ phase, status }) => {
    render(html`
      <span class="tcl-preview-skeleton" ?hidden=${phase === 'ready' || phase === 'failed'}>
        <span class="tcl-preview-consent">
          <strong class="tcl-preview-site">${imageHost}</strong>
          <span class="tcl-preview-actions">${actionButtons}</span>
        </span>
      </span>
      <span class="tcl-preview-picture" ?hidden=${phase !== 'ready'}>${image}</span>
      <span class="tcl-preview-status" role="status">${status}</span>
      ${destination}
    `, container);
  };
