import { useState } from 'react';
import { useI18n } from '@/shared/ui/i18n';

export function GifToggle({
  description,
  onToggle,
}: {
  description: string;
  onToggle: (expanded: boolean) => void;
}) {
  const { language, message } = useI18n();
  const [expanded, setExpanded] = useState(false);
  let label = description;
  let lang: string | undefined;
  if (!label) {
    label = message('chatShowGif');
    lang = language;
  }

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
