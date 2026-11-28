# V1.3: интеграционный кандидат — 2026-11-28

## Результат и происхождение

Локальная интеграция завершена на базе опубликованного `b04bd39497d51cacc8d2dffb1885cdae2734780d` (дерево `780a3f4074f32e17e5d8f9137435403f8986a4c9`). Восстановлены выбранные файлы проверенного `a7c7c00622d1d678118998766e5cde6b95687734`, включающего M1–M3 и локальные исправления безопасности. Полного merge несвязанных историй не было. Premiere, Vault Index, Cinema Night, RU/EN, Auth/session и состояние Library сохранены. Зависимости и lockfile не изменены.

**Это локальный кандидат, не разрешение на Production-релиз или миграции.**

## Интегрировано

- Локальный каталог и точная идентичность произведений; отдельные Anime movie / TV series / season, Manga / Manhwa / Manhua. Связи личной записи с произведением и защита от дубликатов.
- TMDB movie/TV discovery, детали и рекомендации; ограничение запросов, обработка 429 без немедленного повторения; атрибуция. Проверяемые ISBN/книги/издания. Wikidata structured discovery с ограничениями и curator admission. Недоступные/неразрешённые провайдеры остаются отключены.
- Независимые главы и тома в форме, быстром редактировании, карточках, CSV и JSON; Anime movie completion как одна единица. Доступные progress bars, Enter/+/- и откат UI после неуспешного обновления.
- JSON v3, связи произведений и история прогресса, выборочный экспорт, точная идентичность восстановления и честные частичные/неопределённые результаты. CSV volume mapping с запретом дробных значений и сохранением структурной валидации.
- Owner-only данные, ограниченная public_items projection, отказ публичных фильтров от личных рейтингов, закреплённый search_path, политика изображений/метаданных, локальный SQL/HTTP security smoke.
- Переведены восстановленные формы/каталог и сообщения, сохранены текущие переключение языка, навигация и URL/scroll state. Диалоги списков удерживают фокус и безопасно восстанавливают его.

Изображения и внешние метаданные с неподтверждёнными правами скрываются при отображении/экспорте; исходные сохранённые значения не стираются. Owner edit использует исходную owner-проекцию, а не публичную/редактированную проекцию.

Не интегрированы исторические Auth/password/onboarding-прототипы и несвязанные recovery-инструменты. Существующий offline QA harness не является новой hosted V1.3 acceptance-сессией. Никакие shared catalog fixtures не создавались в Production.

## Проверки текущего кандидата

- npm ci из существующего offline cache: PASS; install scripts отключены, зависимости не обновлялись.
- Unit: **1392/1392**, 156 файлов.
- Offline QA runner: **13/13**; hosted mutation runner не запускался.
- Next typegen / TypeScript: PASS. ESLint: **0 errors, 0 warnings**.
- Production Webpack build: PASS с синтетическими loopback URL; hosted сервисы и ключи не использовались.
- PostgreSQL **17.11** + PostgREST **16.5**: **21/21 реальных локальных HTTP сценариев**, 6 projection checks, 4 timestamp checks; public profiles/lists/share, anon/owner/other, private fields, owner edits и application progress route. Все disposable ресурсы удалены по метке текущего запуска.
- Локальное обновление **7 → 24 миграции** сохранило контрольную синтетическую запись. Независимость 12/2 → 13/2 → 13/3 проверена SQL; транзакционный rollback вернул прежнее состояние. Это не доказательство восстановления Production после применения миграций.
- Браузер: **8/8** catalog/progress сценариев на 1440/390 px плюс 7 групп проверок действующих Home/Library/Item: RU/EN, точные ссылки, сортировка, поиск, пустые состояния, возврат/scroll, focus и второй синтетический аккаунт. Только локальные fixtures.

## Фактически наблюдаемая Production-схема

2026-11-28 выполнены разрешённые read-only MCP metadata reads проекта `bmixlqmelhnoksksoehb`: migration ledger и системные каталоги в READ ONLY транзакции (statement_timeout 8s, lock_timeout 1s). Пользовательские строки/Auth sessions/Storage contents не читались. Точное время первого чтения отдельно не сохранено. Restricted PostgreSQL login этим не подтверждён.

Подтверждены **7** миграций до `20261029082618`; таблицы items/list_items/lists/profiles/progress_events с RLS. Каталога/изданий/work links и `items.volume_progress` нет. `public_items`: security_barrier=true, security_invoker=false, personal rating в SELECT, notes отсутствует. `set_updated_at`: proconfig=NULL. Наблюдались широкие прямые table grants anon/authenticated; эксплуатация и полные effective privileges не проверялись.

Необходимые отсутствующие версии (порядок сохранён; это перечень разницы, **не команда к массовому применению**):

- `20261029183420_legacy_metadata_public_projection.sql`
- `20261029185821_backup_progress_event_restore.sql`
- `20261029201304_independent_local_catalog.sql`
- `20261029203952_wikidata_curator_admission.sql`
- `20261030042213_catalog_quality_curation_throttle.sql`
- `20261030045559_shared_wikidata_cooldown.sql`
- `20261030052314_private_cover_release_fence.sql`
- `20261030061008_private_cover_upload_limits.sql`
- `20261030103817_personal_independent_work_identity.sql`
- `20261030121253_owner_scoped_progress_event_identity.sql`
- `20261101214111_private_cover_upload_readiness.sql`
- `20261115113359_restrict_client_table_privileges.sql`
- `20261115143845_restrict_public_and_maintenance_privileges.sql`
- `20261122111800_catalog_book_editions.sql`
- `20261123080930_anime_format_and_volume_progress.sql`
- `20261125115343_pin_set_updated_at_search_path.sql`
- `20261125131124_limit_public_items_projection.sql`

## Production-блокеры и дальнейшие условия

1. Код требует согласования 17 отсутствующих миграций и предварительной проверки точных live definitions/preconditions, ограничений, Storage-политик и управляемых схем. Нельзя направлять текущий кандидат на существующую Production-схему.
2. Имеется только историческое свидетельство зашифрованного архива Production от 2026-11-10; полный актуальный checkpoint, Storage bytes, независимая копия и изолированный полный restore **не подтверждены**. Синтетические restore/upgrade тесты этого не заменяют.
3. Миграции forward-only; транзакционный rollback в локальном тесте не равен безопасному downgrade после новых данных. Нужны отдельно разрешённые checkpoint/restore и репетиция обновления на восстановленной копии с планом forward recovery.
4. Production содержит не тот каталог, который был в Beta: схемы и шесть curator-verified Anime/Manga works/книги/издания нельзя считать перенесёнными. Наполнение требует отдельного ограниченного решения; текущая задача ничего не seed-ит.
5. Push отдельной ветки может создать Git Preview. `autoAssignCustomDomains=false` подтверждено перед push; настройки не изменялись. Preview нельзя считать изолированным backend или использовать для записей без проверки окружения и отдельного разрешения.

Production, Hosted Beta и RC42 не изменялись. Main не обновлялся; deployment/promotion вручную не запускались. Release readiness: **NO**.
