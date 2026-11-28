import type { ComponentPropsWithoutRef } from 'react';
import { Field } from './field';
import { useSavedValue } from './use-saved-value';

type TextareaProps = Omit<ComponentPropsWithoutRef<'textarea'>, 'value' | 'defaultValue'> & {
  label: string;
  value: string;
};

export function TextareaField({ label, value, ...textarea }: TextareaProps) {
  const ref = useSavedValue<HTMLTextAreaElement>(value);
  return (
    <Field label={label} layout="stacked">
      <textarea {...textarea} ref={ref} defaultValue={value} />
    </Field>
  );
}
