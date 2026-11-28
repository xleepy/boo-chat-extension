import { html, nothing } from 'lit';
import type { TemplateResult } from 'lit';

interface CloseButtonOptions {
  label: string;
  dismiss: () => void;
  className: string;
  icon?: TemplateResult;
  title?: string;
  autofocus?: boolean;
}

export function closeButton({ label, dismiss, className, icon, title, autofocus }: CloseButtonOptions): TemplateResult {
  return html`
    <button type="button" class=${className} title=${title ?? nothing} aria-label=${label}
      ?autofocus=${autofocus} @click=${dismiss}>${icon ?? '×'}</button>
  `;
}
