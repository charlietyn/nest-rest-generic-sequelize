# Changelog

## 2.0.0

First stable version of the 2.x contract. Against 1.x, it has the changes of the two candidates below, which
were never on npm.

- `npm run release -- current` publishes the version `package.json` already has.

## 2.0.0-rc.2 - 2026-12-24

- Answer 404, not 405, to a route that does not exist when the application mounts a middleware on every path (`*`)
  with a method. Paths that exist with other verbs still answer 405.

## 2.0.0-rc.1 - 2026-12-24

Breaking. The migration steps are in the README.

- Answer as the Laravel package does: routes, statuses, bodies and errors, checked with its recorded answers on
  PostgreSQL, MySQL, SQL Server and SQLite.
- Use the core shared with the TypeORM and MikroORM libraries. Sequelize is an adapter of it (`src/adapter`).
- Load relations in batches instead of joins: they no longer multiply rows, break limits or change totals.
- Stop applying default scopes to reads. Columns they exclude are hidden.
- Implement `_nested`. Ignore `soft_delete` and `template`, as the contract decides.
- Answer decimals and long integers as text without losing digits, and dates alike on every engine.
- Refuse a value its column cannot hold (422) on engines that convert it in silence: `1abc` no longer reads, or
  deletes, record 1 on MySQL and SQLite.
- Add relations between connections, aggregates, restore, force delete, composite keys, hidden columns and cursor
  pagination over any order.
- Invalidate the cache after the commit, and not after a rollback.
- `FIELDS_BY_ROLE` also covers lists and relation routes, before validation. `fieldWriteMode` can answer 403 instead
  (`strict`) or turn it off (`off`).
- Limit the depth of loaded relations (`filtering.maxRelationDepth`, 5) and, if set, the rows of a list or export
  (`filtering.maxPageSize`).
- Export `RestExceptionFilter` and `useLaravelBodies`.
- Require `exceljs` ^4.4.0. The previous peer, ^3.4.0, made generated projects fail to install.

## 1.0.1 - 2026-10-22

- Mitigate UUID and sprintf-js advisories with scoped, compatibility-tested
  overrides; document the required UUID overrides in consuming applications.
- Reject reported vulnerabilities in repository and mitigated consumer audits,
  retain JSON evidence, and monitor upstream/default consumers separately.
- Test UUID bounds/defaults, transaction rollback, Excel round-trips/conditional
  formatting, Istanbul YAML and optional peer exports; schedule weekly CI checks.
- Check remote synchronization before release validation, including dry runs,
  and recheck afterwards to detect changes during validation.
- Introduce the scoped package `@charlietyn/nest-rest-sequelize`.
- Support NestJS 12 and 11 with a single CommonJS build consumable from native ESM.
- Add explicit public exports, strict type checking, clean builds, a package
  allowlist, consumer tarball tests, CI and a guarded local release command.
- Fix `GenericRestModule.forRoot` types to accept partial configuration sections.
- Fix `injectParams` for Express 5's getter-only `request.query`.
- Give `Scenario` an explicit Nest 11/12 shared declaration, avoiding leaked
  Nest 12-only types in consumers using Nest 11.
- Keep the existing CRUD/query contract, relation operations and cache behavior.
- Require Node 22.12+ on the 22.x line or Node 24+; use Node 24.9+ for development
  tests with NestJS 12. NestJS 9/10 are outside the supported peer range.
- Add `LICENSE` containing the MIT terms already declared by package.json and
  README; no license change.
