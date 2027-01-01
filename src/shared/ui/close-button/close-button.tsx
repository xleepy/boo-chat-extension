import type { ReactNode } from 'react';

export function CloseButton({
  label,
  dismiss,
  className,
  icon = '×',
  title,
}: {
  label: string;
  dismiss: () => void;
  className: string;
  icon?: ReactNode;
  title?: string;
}) {
  return (
    <button type="button" className={className} title={title} aria-label={label} onClick={dismiss}>
      {icon}
    </button>
  );
}
