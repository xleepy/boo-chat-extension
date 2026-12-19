import { useLayoutEffect, useRef } from 'react';
import { Field } from './field';

export function CheckboxField({
  label,
  name,
  disabled,
  checked,
}: {
  label: string;
  name: string;
  disabled: boolean;
  checked: boolean;
}) {
  const ref = useRef<HTMLInputElement>(null);
  useLayoutEffect(() => {
    const control = ref.current;
    if (control && control.checked !== checked) {
      control.checked = checked;
    }
  }, [checked]);
  return (
    <Field label={label}>
      <input ref={ref} type="checkbox" name={name} defaultChecked={checked} disabled={disabled} />
    </Field>
  );
}
