import { ranges } from './settings';
import type { SettingKey } from './settings';

const preferences = [
  { key: 'sevenTV', label: 'Смайлы 7TV' },
  { key: 'betterTTV', label: 'Смайлы BetterTTV' },
  { key: 'animatedEmotes', label: 'Анимация' },
  { key: 'zeroWidth', label: 'Наложение смайлов' },
  { key: 'unlistedEmotes', label: 'Смайлы вне каталога' },
  { key: 'emoteScale', label: 'Масштаб смайлов', step: 0.25 },
  { key: 'emoteMargin', label: 'Вертикальный отступ, rem', step: 0.1 },
  { key: 'tooltipScale', label: 'Увеличение при наведении', step: 0.25 },
  { key: 'emoteMenu', label: 'Дополнительные смайлы в меню Twitch' },
  { key: 'autocomplete', label: 'Подсказки по : и дополнение по Tab' },
  { key: 'preferEmotes', label: 'Приоритет 7TV при дополнении' },
  { key: 'insertOnRightClick', label: 'Вставка по правому клику' },
] as const satisfies readonly { key: SettingKey; label: string; step?: number }[];

export const emoteSettingKeys: ReadonlySet<SettingKey> = new Set(preferences.map(preference => preference.key));

export function addEmotePreferences(container: HTMLElement): void {
  for (const preference of preferences) {
    const { key } = preference;
    const label = document.createElement('label');
    const input = document.createElement('input');
    input.name = key;
    if ('step' in preference) {
      const [min, max] = ranges[preference.key];
      input.type = 'number';
      input.step = String(preference.step);
      input.min = String(min);
      input.max = String(max);
    } else {
      input.type = 'checkbox';
    }
    label.append(preference.label, input);
    container.append(label);
  }
}
