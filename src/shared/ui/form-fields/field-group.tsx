import type { ReactNode } from 'react';

export function FieldGroup({ label, children }: { label: string; children: ReactNode }) {
  return (
    <fieldset className="boo-field-group">
      <legend>{label}</legend>
      {children}
    </fieldset>
  );
}
