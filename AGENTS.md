# Twitch 7TV Lite

Расширение Chrome (Manifest V3) для чата Twitch. Добавляет смайлы 7TV и BetterTTV, панель выбора смайлов, превью ссылок и настройки чата. Код написан на TypeScript, панель смайлов использует Lit.

## Где искать код

- `src/chat.ts` подключает расширение к чату, `src/twitch-channel.ts` получает данные со страницы Twitch.
- `src/emotes/` содержит каталоги, панель и подсказки смайлов. В `src/settings/` находятся интерфейс и хранилище настроек.
- `src/worker.ts` — фоновый скрипт расширения. В `extension/` находятся манифест, HTML и CSS.

## Работа с кодом

- При работе над UI прочитай [Lit Best Practices](docs/agent-guides/lit-best-practices.md) и применяй подходящие рекомендации. Источник истины по Lit — [официальная документация Lit](https://lit.dev/).
- Для UI внутри Twitch следуй дизайн-паттернам текущего интерфейса Twitch. Ориентируйся на аналогичные элементы чата, их темы, отступы, поведение меню и управление с клавиатуры.
- При работе с TypeScript используй [TypeScript Best Practices и гайды](docs/agent-guides/typescript-best-practices.md). Источник истины по языку и компилятору — [официальная документация TypeScript](https://www.typescriptlang.org/).
- Установка зависимостей — `npm ci`. Проверка типов — `npm run typecheck`. Сборка для Chrome 111 и новее — `npm run build`. Результат сборки находится в `extension/generated/`.
