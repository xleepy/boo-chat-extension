# Zustand Best Practices

Zustand хранит состояние интерфейса, которое используют React и обработчики браузера. Настройки расширения сохраняются в Chrome Storage и синхронизируются через его события. [Zustand](https://zustand.docs.pmnd.rs/) · [Chrome Storage](https://developer.chrome.com/docs/extensions/reference/api/storage)

## Хранилища и селекторы

- Создавай хранилище через `createStore` в модели FSD-среза. Привязывай экземпляр к жизненному циклу формы, меню или редактора. Читай состояние через `useStore` в компонентах и через `getState()` в браузерных обработчиках. [createStore](https://zustand.docs.pmnd.rs/reference/apis/create-store) · [useStore](https://zustand.docs.pmnd.rs/reference/hooks/use-store)
- Подписывай компонент на нужные ему значения. Селектору предпочтительно возвращать примитив или существующую ссылку. Используй `useShallow`, если нужно выбрать несколько значений и их достаточно сравнить поверхностно. [Стабильные результаты селекторов](https://zustand.docs.pmnd.rs/reference/migrations/migrating-to-v5) · [useShallow](https://zustand.docs.pmnd.rs/reference/hooks/use-shallow)
- Обновляй состояние через `set` или `setState`. Для обновления на основе предыдущего значения передавай функцию. Вычисляй производные значения из текущих данных. [Обновление состояния](https://zustand.docs.pmnd.rs/reference/apis/create-store)
- Если состояние не изменилось, возвращай прежний объект. При сравнении учитывай и подтверждение записи. В [applySavedSettings](../../src/widgets/settings-panel/model/settings-panel-store.ts) подтверждение поля снимает отметку `unconfirmed`, даже если значение совпало. В этом случае сохрани ссылку на `settings` и замени только `unconfirmed`.
- Храни состояние отдельной кнопки рядом с компонентом. Для подписок вне React вызывай функцию отписки при закрытии или размонтировании владельца.

## Загрузка данных

- Запускай чтение или запрос асинхронным действием при открытии интерфейса или по событию пользователя. Для повтора по команде пользователя создавай новый запрос. [Обсуждение #1415](https://github.com/pmndrs/zustand/discussions/1415) · [Асинхронные действия](https://github.com/pmndrs/zustand#async-actions)
- В [loadTwitch](../../src/features/emote-picker/model/emote-palette.tsx) после `await` и **до** `setState` проверь, что панель ещё подключена и `twitchCatalog` всё ещё ссылается на объект этой загрузки. Устаревший запрос не должен менять ни данные, ни статус ошибки.
- В панели смайлов храни статус загрузки Twitch в Zustand. Синхронное обновление внешнего хранилища с `Suspense` может задержать показ готового каталога. При изменении поиска или языка сохраняй текущий запрос. Обрабатывай ожидаемую ошибку в действии и предоставляй понятный результат для интерфейса. [Подписки на внешнее хранилище](https://react.dev/reference/react/useSyncExternalStore)
