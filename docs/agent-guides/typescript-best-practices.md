# TypeScript Best Practices

## Типы и данные

- Принимай внешние данные как `unknown`. Проверяй нужные поля при чтении JSON, сообщений от страницы Twitch или Chrome и сохранённых настроек. Учитывай, что `false`, `0` и пустая строка могут быть допустимыми значениями. Используй существующие функции разбора, например `normalizeSettings` для настроек. [Narrowing](https://www.typescriptlang.org/docs/handbook/2/narrowing.html)
- При поиске элемента в DOM страницы Twitch обрабатывай `null`. Сужай тип `event.target` через `instanceof`, когда нужен конкретный тип узла. [DOM Manipulation](https://www.typescriptlang.org/docs/handbook/dom-manipulation.html)
- Оставляй вывод типов там, где исходный код однозначно задаёт тип. Используй `as` и `!` только при установленной гарантии, которую компилятор не может вывести. Эти операции не проверяют значения во время выполнения. [Everyday Types](https://www.typescriptlang.org/docs/handbook/2/everyday-types.html)
- Если состояния имеют разные данные, опиши их объединением с общим полем-признаком, как `status` у загрузки смайлов Twitch. Для таблиц, которые должны покрывать набор ключей, используй `satisfies`, чтобы проверить форму и сохранить выведенный тип. [Discriminated unions](https://www.typescriptlang.org/docs/handbook/2/narrowing.html#discriminated-unions) · [`satisfies`](https://www.typescriptlang.org/docs/handbook/release-notes/typescript-4-9.html#the-satisfies-operator)

## Имена и условия

Правила оформления условий и раннего выхода относятся к логике вне React-рендера, включая обработчики событий в `.tsx`.

- Называй переменные по их роли в предметной области. Имя логической переменной должно говорить, что верно при значении `true`, например `hasPreviewPermission`.
- Условные действия и выбор значений оформляй многострочными блоками `if` и `else` с фигурными скобками, даже если в ветке одна инструкция. Переписывай тернарники и условные вызовы через `&&` или `||` в такие блоки.
- Если смысл составного условия трудно понять внутри `if`, вынеси его в именованную логическую переменную. Если проверка состоит из нескольких шагов или выражает отдельное правило, вынеси её в функцию и назови по тому, что она проверяет.
- Используй ранний `return` для предварительных проверок, например при недопустимых входных данных, отсутствии нужного значения или пустом результате. После этих проверок веди основной сценарий на верхнем уровне функции.

## Модули и проверка

- Следуй `tsconfig.json` с `strict: true` и `verbatimModuleSyntax: true`. Используй `import type` и `export type` для символов, нужных только при проверке типов. Пиши компоненты в файлах `.tsx`. [Modules](https://www.typescriptlang.org/docs/handbook/2/modules.html) · [JSX](https://www.typescriptlang.org/docs/handbook/jsx.html)
- Запускай `npm run typecheck` после изменений TypeScript. При изменениях точек входа или импортов, влияющих на сборку, проверяй `npm run build`. `tsc` проверяет типы, а esbuild собирает JavaScript расширения для Chrome.

Полный справочник по языку и дополнительные гайды доступны в [TypeScript Handbook](https://www.typescriptlang.org/docs/handbook/intro.html).
