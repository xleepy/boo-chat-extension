# Zustand Best Practices

Zustand хранит состояние интерфейса, которое используют React и обработчики браузера. Настройки расширения сохраняются в Chrome Storage и синхронизируются через его события. [Zustand](https://zustand.docs.pmnd.rs/) · [Chrome Storage](https://developer.chrome.com/docs/extensions/reference/api/storage)

## Хранилища и селекторы

- Создавай хранилище через `createStore` в модели FSD-среза. Привязывай экземпляр к жизненному циклу формы, меню или редактора. Читай состояние через `useStore` в компонентах и через `getState()` в браузерных обработчиках. [createStore](https://zustand.docs.pmnd.rs/reference/apis/create-store) · [useStore](https://zustand.docs.pmnd.rs/reference/hooks/use-store)
- Подписывай компонент на нужные ему значения. Селектору предпочтительно возвращать примитив или существующую ссылку. Используй `useShallow`, если нужно выбрать несколько значений и их достаточно сравнить поверхностно. [Стабильные результаты селекторов](https://zustand.docs.pmnd.rs/reference/migrations/migrating-to-v5) · [useShallow](https://zustand.docs.pmnd.rs/reference/hooks/use-shallow)
- Обновляй состояние через `set` или `setState`. Создавай новую ссылку при изменении вложенного объекта, массива, `Map` или `Set`. Для обновления на основе предыдущего значения передавай функцию. Вычисляй производные значения из текущих данных. [Обновление состояния](https://zustand.docs.pmnd.rs/reference/apis/create-store)
- Храни состояние отдельной кнопки рядом с компонентом. Для подписок вне React вызывай функцию отписки при закрытии или размонтировании владельца. [useStore](https://zustand.docs.pmnd.rs/reference/hooks/use-store) · [createStore](https://zustand.docs.pmnd.rs/reference/apis/create-store)

## Загрузка данных

- Запускай чтение или запрос асинхронным действием при открытии интерфейса или по событию пользователя. После `await` обновляй хранилище через `set` и проверяй, что действие относится к текущему экземпляру или запросу. Для повторного запуска создавай новый запрос по действию пользователя. Подход с асинхронными действиями предложил сопровождающий Zustand в ответе на вопрос о загрузке данных. [Обсуждение #1415](https://github.com/pmndrs/zustand/discussions/1415) · [Асинхронные действия](https://github.com/pmndrs/zustand#async-actions)
- Передавай в читающий компонент один промис на попытку. Используй `use` внутри локальной границы `Suspense`. При изменении поиска или языка обновляй состояние, пока тот же промис продолжает выполняться. Обрабатывай ожидаемую ошибку в действии и предоставляй понятный результат для интерфейса. [React use](https://react.dev/reference/react/use) · [Подписки на внешнее хранилище](https://react.dev/reference/react/useSyncExternalStore)
- Публикуй независимые наборы 7TV и BetterTTV по мере получения. Запускай загрузку превью после согласия пользователя и проверяй видимость сообщения. Модель запроса отвечает за отмену и освобождение URL изображения. [Suspense](https://react.dev/reference/react/Suspense)
