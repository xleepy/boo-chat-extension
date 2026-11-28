import type { ComponentPropsWithoutRef } from 'react';
import { Field } from './field';
import type { FieldLayout } from './field';
import { useSavedValue } from './use-saved-value';

type ValueInputProps = Omit<ComponentPropsWithoutRef<'input'>, 'value' | 'defaultValue'> & {
  label: string;
  value: string;
  layout?: FieldLayout;
};

export function InputField({ label, value, layout, ...input }: ValueInputProps) {
  const ref = useSavedValue<HTMLInputElement>(value);
  return (
    <Field label={label} layout={layout}>
      <input {...input} ref={ref} defaultValue={value} />
    </Field>
  );
}
