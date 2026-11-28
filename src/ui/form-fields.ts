import { html, nothing } from 'lit';
import type { TemplateResult } from 'lit';

export type FieldLayout = 'inline' | 'stacked';

interface FieldOptions {
  label: string;
  name: string;
  disabled: boolean;
}

interface SelectOption {
  value: string;
  label: string;
  language?: string;
}

export function field(label: string, control: TemplateResult, layout: FieldLayout = 'inline'): TemplateResult {
  return html`<label class="boo-field" data-layout=${layout}>${label}${control}</label>`;
}

export function fieldGroup(label: string, content: TemplateResult): TemplateResult {
  return html`<fieldset class="boo-field-group"><legend>${label}</legend>${content}</fieldset>`;
}

export function checkboxField({ label, name, disabled, checked }: FieldOptions & { checked: boolean }): TemplateResult {
  return field(label, html`<input type="checkbox" name=${name} .checked=${checked} ?disabled=${disabled}>`);
}

export function numberField({ label, name, disabled, value, min, max, step = 1 }: FieldOptions & {
  value: number;
  min: number;
  max: number;
  step?: number;
}): TemplateResult {
  return field(label, html`
    <input type="number" name=${name} min=${min} max=${max} step=${step} .value=${String(value)} ?disabled=${disabled}>
  `);
}

export function colorField({ label, name, disabled, value }: FieldOptions & { value: string }): TemplateResult {
  return field(label, html`<input type="color" name=${name} .value=${value} ?disabled=${disabled}>`);
}

export function selectField({ label, name, disabled, value, options, layout }: FieldOptions & {
  value: string;
  options: readonly SelectOption[];
  layout?: FieldLayout;
}): TemplateResult {
  return field(label, html`
    <select name=${name} ?disabled=${disabled}>
      ${options.map(option => html`
        <option value=${option.value} lang=${option.language ?? nothing}
          .selected=${value === option.value}>${option.label}</option>
      `)}
    </select>
  `, layout);
}
