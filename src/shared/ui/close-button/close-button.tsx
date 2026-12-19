import type { ReactNode } from 'react';

export function CloseButton({
  label,
  dismiss,
  className,
  icon = '×',
  title,
  autoFocus,
}: {
  label: string;
  dismiss: () => void;
  className: string;
  icon?: ReactNode;
  title?: string;
  autoFocus?: boolean;
}) {
  return (
    <button
      type="button"
      className={className}
      title={title}
      aria-label={label}
      autoFocus={autoFocus}
      onClick={dismiss}
    >
      {icon}
    </button>
  );
}
