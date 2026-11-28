import { useState } from 'react';

export function GifToggle({
  label,
  lang,
  onToggle,
}: {
  label: string;
  lang?: string;
  onToggle: (expanded: boolean) => void;
}) {
  const [expanded, setExpanded] = useState(false);

  function toggle(): void {
    const next = !expanded;
    setExpanded(next);
    onToggle(next);
  }

  return (
    <button
      type="button"
      className="tcl-native-gif-toggle"
      aria-expanded={expanded}
      lang={lang}
      onClick={toggle}
    >
      {label}
    </button>
  );
}
