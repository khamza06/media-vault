# Media Vault — consolidated compatible candidate, 2026-11-28

Base commit `1faae959ba5d69e27004dd3e2cbfa1aaf2472bd0` is the published Premiere + Vault Index release.

## Included application changes

- Existing Sentry error sanitization from the verified V1.3 candidate. Browser/server/edge use a shared allowlist. Replay, request contexts, personal data, breadcrumbs, navigation tracing and source-map uploads are disabled. Error type and approved compiled stack coordinates remain available.
- Existing CSV import validation from the main local development copy. Invalid numeric values and unequal cell counts are excluded before import, with server-side validation retained. Logical row numbers, quoted CRLF notes, existing duplicate handling and old callers without structural metadata are preserved.
- Existing MAL import runtime validation from the main local development copy. Malformed input is rejected before database access. Legacy optional values remain accepted.
- Library loading failure recovery adapted from the local development copy to both published Home and Library screens. Failed/partial reads cannot display empty-vault onboarding. Retry refreshes the existing route. English and Russian copy are preserved.

## Existing work inventory and disposition

| Source | Disposition |
| --- | --- |
| Published Option 1, Cinema Night, Premiere Home, Vault Index | Included through the base history. Progress activity fix and accessible card indicators are already present. |
| V1 import integration, V1.1 TMDB, V1.2 Books, V1.3 Anime/Manga | Completed local/Beta application candidates. Full catalog/edition/RPC/private Storage features require live schema and recovery evidence before Production integration. |
| M1, M2, M3, unified security and final V1.3 RC | Preserved in the main repository through `codex/preserved-v13-final`, `codex/preserved-v13-unified`, and `codex/preserved-security-data-api`. Their parents preserve milestone commits. Sentry privacy was ported independently. Volume fields, anime formats and their interfaces remain on the preserved branches. |
| SQL trigger search_path and restricted public_items projection | Preserved on the security chain. No migrations applied or included in this candidate. Public rating privacy interface remains with the schema-backed security work to avoid claiming SQL privacy from a frontend patch alone. |
| Main/API/backend/frontend dirty copies and auth-hardening copy | Preserved in place. File-level private inventory records exact hashes. These contain overlapping implementations, uncommitted changes and an English-only interface incompatible with the required RU/EN release. Import validation and load-recovery logic were adapted explicitly. Remaining unreviewed changes are excluded. |
| Checkpoint/recovery tooling and diagnostic evidence | Preserved in the original local project. Operational tooling is excluded from the application release. Hosted capture/restore assurance remains a separate requirement. |
| Design prototypes | Existing published design retained. Alternative prototypes excluded. |

The Production-based tree has 7 migration files. The full V1.3/security candidate has 24. This comparison describes local source inventories. It does not establish the current live schema. No schema/ACL/RLS, database select contracts, authentication contracts, dependencies or lockfiles changed in this candidate.

## Validation

- npm ci from existing offline cache, with lifecycle scripts disabled. Build and tests verify required native tooling.
- Vitest 784/784 tests across 87 files.
- Next.js typegen, TypeScript and ESLint passed.
- Webpack production build passed with synthetic localhost Supabase configuration and Next telemetry disabled locally.
- Reused Phase 1 local Next.js/browser harness passed all 7 reporting groups. Home, Library and Item rendered at 1440/390, EN/RU navigation and exact scroll restoration, sorting/search/empty states/keyboard focus, owner-scoped progress updates and unrelated-account isolation were tested against synthetic data. External browser traffic was blocked.
- Live RLS and new candidate authenticated hosted acceptance are not established by these local fixtures.

## Release boundary

This branch is intended for protected Preview verification. Production promotion and merging main require separate owner authorization. Git-triggered deployments previously occurred despite the API reporting disabled. Inspect the resulting branch deployment before creating another build. Keep the currently active Production deployment as the rollback target.
