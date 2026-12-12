import { useI18n } from '@/shared/ui/i18n';

export function GifToggle({
  description,
  expanded,
  onToggle,
}: {
  description: string;
  expanded: boolean;
  onToggle: () => void;
}) {
  const { language, message } = useI18n();
  let label = description;
  let lang: string | undefined;
  if (!label) {
    label = message('chatShowGif');
    lang = language;
  }

  return (
    <button
      type="button"
      className="tcl-native-gif-toggle"
      aria-expanded={expanded}
      lang={lang}
      onClick={onToggle}
    >
      {label}
    </button>
  );
}
