# V1.3: локальная стабилизация без Production-доступа

Продолжение кандидата `bf99b529671d767bdc5a173c807631f17953ba79` на ветке
`codex/v1.3-production-integration-20261128`. Premiere, Vault Index и Cinema Night
сохранены. Production, Hosted Beta и RC42 не использовались для проверки данных.

## Исправленные дефекты

- Успешный атомарный `+1` теперь инвалидирует `/library` вместе с Home и деталями.
  Регрессионный тест до исправления фиксировал отсутствие этого пути.
- На странице записи тип и статус в badges, snapshot, cover placeholder и metadata
  используют существующие RU/EN-переводы. В частности, русский интерфейс больше
  не показывает `Reading`/`Manga` вместо `Читаю`/`Манга`. Канонические значения
  в owner-компонентах, payload и базе не переводятся. Два русских теста падали
  до исправления; английское отображение оставалось рабочим.
- SQL-fixtures книг теперь создают свои синтетические Auth ID внутри откатываемой
  транзакции; больше не зависят от внешнего набора пользователей.
- После восстановления JSON ссылка «Go to Library» ведёт в `/library`, а не на
  прежнюю главную `/`. Отдельный регрессионный assert падал до исправления.
- Preview JSON больше не отбрасывает `volume_progress` при подготовке выбранной
  записи к restore. Реальный локальный round-trip обнаружил потерю томов при
  сохранённых главах. Добавлена передача поля с различением omitted/null/zero;
  исходная валидация malformed counters не обходится.

## Повторяемая локальная проверка

Существующий `scripts/run-local-security-data-api.mjs` расширен, новый QA framework
не добавлен. Все 24 миграции сохранены без изменений. Их точные SHA-256 записаны
в `scripts/sql/v13-migration-checksums.json`, первоначально сверенном с проверенным
источником. Для воспроизведения больше не нужен недостижимый исторический commit
другого локального worktree.

Требования: Node.js 24, установленные зависимости проекта, локальный Docker
`desktop-linux`, уже доступные pinned PostgreSQL 17.11 / PostgREST 16.5 images.
Для браузерной части нужен локальный Chrome. Скрипт использует `--pull=never`,
внутреннюю Docker-сеть без опубликованных портов, loopback gateway и синтетические
JWT. Функция Auth user lookup — локальный fixture, а не настоящий GoTrue; права
SQL/RLS проверяются настоящим PostgreSQL/PostgREST.

```sh
MEDIA_VAULT_LOCAL_OUTPUT="$(mktemp -d /private/tmp/mv-v13-local.XXXXXX)" \
MEDIA_VAULT_LOCAL_BROWSER=1 node scripts/run-local-security-data-api.mjs
```

Без `MEDIA_VAULT_LOCAL_BROWSER=1` сохраняется прежний SQL/HTTP режим. Выходной
каталог можно задать отдельно, чтобы не перезаписывать прежние receipts.
Удаляются только контейнеры/сеть с точной меткой текущего запуска.

## Проверяемое поведение

- Upgrade 7→24: 15 исходных записей семи типов, два аккаунта, два списка,
  14 связей и два события истории. Сравнивается точный исходный JSON snapshot
  owner-данных, а не только количество; SHA-256 сохраняется в квитанции.
- Manga/Manhwa/Manhua: независимые главы и тома, null/zero, отказ на отрицательных
  томах и томах для Book; неизменность Notes/rating/favorite и foreign-owner RLS.
- Books: ISBN, RU/EN aliases, группировка/пагинация изданий, duplicate identity,
  revoked rights, owner-only work links и целостность зависимостей.
- Public projection: anon/owner/other, закрытые profiles/lists, публичные страницы
  и legacy rating URLs. Notes, personal rating и volume progress не раскрываются.
- Экспорт: искусственный лимит PostgREST в две строки не обрезает private JSON v3,
  CSV, списки и историю. Повреждённая связь списка блокирует JSON export; затем
  только эта точная синтетическая связь удаляется через owner RLS для positive case.
- Реальные Server Actions через браузер: 12/2→13/2→13/3 после Save/Enter и reload,
  исходная Notes marker сохранена. Private JSON загружается в preview импорта
  через настоящий file chooser без запуска restore и без POST при preview.
- Отдельный локальный сценарий восстанавливает новую синтетическую Manga из JSON
  v3 вместе с точным UUID истории, главами, томами и Notes. Старые записи/списки
  сравниваются без изменений; другой аккаунт не получает доступ к новой записи.
- Home→Library→Item→Library, exact ID, возврат type/search/sort, RU/EN,
  1440/390 CSS px, отсутствие page-level overflow и критических browser/API ошибок.

Подготовительные ошибки нового smoke были в fixtures/локаторах и раннем выборе
SSR file input до гидрации. Политики, grants и проверки приложения ради тестов
не ослаблялись. Для screenshots ожидается реальный Home, не loading skeleton.

## Результаты и пределы

Unit: **1402/1402** (157 файлов). Offline QA: **13/13**. Next typegen, TypeScript,
ESLint (**0 errors, 0 warnings**) и Webpack: **PASS**. HTTP: **24/24**, браузерные
группы: **11/11**. Проверки выполняются с синтетическим loopback backend; секреты
и реальные аккаунты не нужны. Итоговая приватная квитанция содержит результаты,
checksum inventory и очищенные resources; она хранится вне Git.

Это подтверждение локального кандидата. Реальные TMDB/Wikidata/AniList запросы
не запускались: транспорты, provider identity, throttling, импорт и экспорт
покрываются offline tests и локальными каталогами. Production OAuth/session
refresh и восстановление реальных Production данных этим не доказываются.

По ранее сохранённой metadata evidence Production имел 7 миграций; разница —
17 версий, а не разрешение к их применению. Текущая Production схема заново
не читалась. Актуальный recoverable checkpoint/restore и отдельно разрешённая
live migration остаются условиями Production-релиза. Диагностика старого пароля
не продолжалась. Автоматический Git Preview не считается изолированным backend;
его данные не используются для acceptance или записей.
