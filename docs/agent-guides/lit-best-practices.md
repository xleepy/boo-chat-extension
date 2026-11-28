# Lit Best Practices

Меню смайлов и диалог настроек используют `html` и `render()` в Shadow DOM, который изолирует их разметку и стили. Страница настроек использует тот же шаблон панели. Превью и подсказки рендерятся в DOM чата, где доступны стили Twitch. Чат загружает Lit через `src/chat/lit-views.ts`. Если политика страницы запрещает Lit, контроллеры превью и подсказок используют DOM, а кнопка настроек открывает страницу расширения. [Standalone lit-html](https://lit.dev/docs/libraries/standalone-templates/) · [Shadow DOM](https://lit.dev/docs/components/shadow-dom/)

## Шаблоны

- Обновляй шаблон в существующем контейнере. Запросы, подписки и изменения состояния выполняй вне вычисления шаблона. [Rendering](https://lit.dev/docs/components/rendering/)
- Для свойств DOM используй привязки вроде `.value`, для булевых HTML-атрибутов — `?disabled`, для обработчиков — `@click`. Используй `nothing`, чтобы убрать содержимое или атрибут целиком. [Expressions](https://lit.dev/docs/templates/expressions/)
- Для списков, где элементы переупорядочиваются или должны сохранять свои DOM-узлы, используй `repeat()` со стабильным уникальным ключом. Для простых списков подходит `map()`. [Lists](https://lit.dev/docs/templates/lists/)
- Подставляй текст из чата и API через обычные выражения `html`. `unsafeHTML` допустим только для разметки под контролем разработчика. [Built-in directives](https://lit.dev/docs/templates/directives/#unsafehtml)
- Подписи, подсказки, статусы и доступные имена бери через `message()` выбранной локали из `src/shared/i18n.ts`. Словари Chrome находятся в `extension/_locales`, белорусский словарь интерфейса — в `src/shared/locales/be.json`. [Chrome i18n](https://developer.chrome.com/docs/extensions/reference/api/i18n)

## События и оформление

- Привязывай время жизни внешних обработчиков и наблюдателей к открытому экрану или меню. При закрытии отключай их через существующие `AbortController` и `disconnect()`, где они применимы. [Events](https://lit.dev/docs/components/events/)
- Для элементов внутри Twitch используй доступные CSS-переменные темы `--color-*` с запасными значениями, как в `src/emotes/picker/emote-menu-styles.ts`. Сверяй оформление и поведение с аналогичными элементами чата в светлой и тёмной темах. [Twitch о Core UI и темах](https://blog.twitch.tv/en/2019/12/03/beyond-purple/)
- При изменениях интерактивных элементов проверяй доступные имена, видимый фокус, работу с клавиатуры и возврат фокуса к кнопке, открывшей меню.
