import type { SettingKey } from './settings';

function element<Tag extends keyof HTMLElementTagNameMap>(tag: Tag, attributes: Record<string, string> = {}, ...children: (Node | string)[]): HTMLElementTagNameMap[Tag] {
  const node = document.createElement(tag);
  for (const [name, value] of Object.entries(attributes)) node.setAttribute(name, value);
  node.append(...children);
  return node;
}

function field(label: string, control: HTMLElement, stacked = false): HTMLLabelElement {
  return element('label', stacked ? { class: 'stack' } : {}, label, control);
}

function checkbox(label: string, name: SettingKey): HTMLLabelElement {
  return field(label, element('input', { type: 'checkbox', name }));
}

function number(label: string, name: SettingKey, step = '1'): HTMLLabelElement {
  return field(label, element('input', { type: 'number', name, step }));
}

function color(label: string, name: SettingKey): HTMLLabelElement {
  return field(label, element('input', { type: 'color', name }));
}

function select(label: string, name: SettingKey, options: Record<string, string>, stacked = false): HTMLLabelElement {
  const items = Object.entries(options).map(([value, text]) => element('option', { value }, text));
  return field(label, element('select', { name }, ...items), stacked);
}

function mediaFields(): HTMLElement[] {
  return [
    select('Ссылки на картинки', 'mediaMode', {
      both: 'Ссылка и превью', links: 'Только ссылка', preview: 'Только превью', hide: 'Скрыть ссылки на картинки',
    }, true),
    checkbox('Размывать до наведения', 'blurPreviews'),
    checkbox('Увеличивать при наведении', 'zoomPreviews'),
    number('Макс. ширина превью, px', 'imageWidth'),
    number('Макс. высота превью, px', 'imageHeight'),
    checkbox('Сворачивать встроенные GIF Twitch', 'hideNativeGifs'),
  ];
}

function chatFields(): HTMLElement[] {
  return [
    element('fieldset', {},
      element('legend', {}, 'Оформление'),
      field('Шрифт', element('input', { type: 'text', name: 'fontFamily', maxlength: '80', placeholder: 'По умолчанию Twitch' }), true),
      number('Размер шрифта, px (0 — Twitch)', 'fontSize'),
      number('Ширина чата, px (0 — Twitch)', 'chatWidth'),
      select('Сторона чата', 'chatSide', { right: 'Справа', left: 'Слева' }),
      checkbox('Новые сообщения сверху', 'reverseChat'),
      checkbox('Чередовать фон строк', 'stripeChat'),
      color('Цвет полос', 'stripeColor'),
      checkbox('Цвета имён', 'showNameColors'),
      checkbox('Локализованные имена', 'showLocalizedNames'),
      checkbox('Значки пользователей', 'showBadges'),
      checkbox('Метки времени в записях', 'showVodTimestamps'),
    ),
    element('fieldset', {},
      element('legend', {}, 'Сообщения'),
      checkbox('Ответы', 'showReplies'),
      checkbox('Закреплённые сообщения', 'showPinned'),
      checkbox('Карточки сообщества', 'showCommunity'),
      checkbox('Автосбор бонусных баллов', 'autoClaimBonus'),
      checkbox('Кнопка копирования', 'copyMessages'),
      select('Удалённые сообщения', 'deletedMode', {
        twitch: 'По умолчанию Twitch', show: 'Показывать виденный текст', highlight: 'Подсвечивать виденный текст', hide: 'Скрывать',
      }, true),
      checkbox('Приглушать удалённые сообщения', 'dimDeleted'),
    ),
  ];
}

function filterFields(): HTMLElement[] {
  const help = element('p', { id: 'filter-help' }, 'Одно правило на строку. Вводи слово или фразу, ',
    element('code', {}, '@ник'), ', ', element('code', {}, '#значок'), ' или ', element('code', {}, '!точный текст'),
    '. Префикс ', element('code', {}, '[канал]'), ' ограничивает правило одним каналом.');
  const rules = (name: SettingKey) => element('textarea', { name, rows: '4', maxlength: '12000', 'aria-describedby': help.id });
  return [help,
    field('Скрывать сообщения', rules('hideRules'), true),
    field('Подсвечивать сообщения', rules('highlightRules'), true),
    color('Цвет подсветки', 'highlightColor'),
    number('Непрозрачность подсветки, %', 'highlightOpacity', '5'),
  ];
}

function aboutProject({ description, icons, version }: chrome.runtime.Manifest): HTMLElement {
  const details = element('div', {},
    element('p', { class: 'settings-version' }, `Версия ${version}`),
    element('a', {
      href: 'https://github.com/xleepy/twitch-7tv-lite/issues',
      target: '_blank',
      rel: 'noopener noreferrer',
    }, 'Обратная связь на GitHub'),
  );
  if (description) {
    details.prepend(element('p', {}, description));
  }

  const about = element('div', { class: 'settings-about' }, details);
  const icon = icons?.['128'];
  if (icon) {
    about.prepend(element('img', {
      src: chrome.runtime.getURL(icon), alt: '', width: '64', height: '64', loading: 'lazy',
    }));
  }
  return about;
}

export function createSettingsPanel(): HTMLElement {
  const manifest = chrome.runtime.getManifest();
  const header = element('header', {},
    element('h1', { id: 'settings-title' }, manifest.name),
    element('output', { id: 'status', role: 'status', 'aria-live': 'polite' }),
  );
  const tabs = element('nav', { role: 'tablist', 'aria-label': 'Настройки' });
  const form = element('form');
  const sections = [
    ['emotes', '7TV', []],
    ['media', 'Ссылки', mediaFields()],
    ['chat', 'Чат', chatFields()],
    ['filters', 'Фильтры', filterFields()],
    ['about', 'О проекте', [aboutProject(manifest)]],
  ] as const;

  for (const [index, [id, label, fields]] of sections.entries()) {
    const selected = index === 0;
    const tabId = 'tab-' + id;
    tabs.append(element('button', { id: tabId, type: 'button', role: 'tab', 'aria-controls': id,
      'aria-selected': String(selected), tabindex: selected ? '0' : '-1' }, label));
    const section = element('section', { id, role: 'tabpanel', 'aria-labelledby': tabId }, ...fields);
    if (id === 'about') {
      section.tabIndex = 0;
    }
    section.hidden = !selected;
    form.append(section);
  }
  return element('main', {}, header, tabs, form);
}
