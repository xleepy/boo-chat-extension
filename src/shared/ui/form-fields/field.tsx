import type { ReactNode } from 'react';

export type FieldLayout = 'inline' | 'stacked';

export function Field({
  label,
  children,
  layout = 'inline',
}: {
  label: string;
  children: ReactNode;
  layout?: FieldLayout;
}) {
  return (
    <label className="boo-field" data-layout={layout}>
      {label}
      {children}
    </label>
  );
}
