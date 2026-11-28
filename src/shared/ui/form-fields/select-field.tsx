import { Field } from './field';
import type { FieldLayout } from './field';
import { useSavedValue } from './use-saved-value';

interface SelectOption {
  value: string;
  label: string;
  language?: string;
}

export function SelectField({
  label,
  name,
  disabled,
  value,
  options,
  layout,
}: {
  label: string;
  name: string;
  disabled: boolean;
  value: string;
  options: readonly SelectOption[];
  layout?: FieldLayout;
}) {
  const ref = useSavedValue<HTMLSelectElement>(value);
  return (
    <Field label={label} layout={layout}>
      <select ref={ref} name={name} disabled={disabled} defaultValue={value}>
        {options.map((option) => (
          <option key={option.value} value={option.value} lang={option.language}>
            {option.label}
          </option>
        ))}
      </select>
    </Field>
  );
}
