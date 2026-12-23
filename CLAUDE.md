# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## What this is

A publishable NestJS library (`nest-rest-generic-sequelize`) providing generic
base classes — **Model / Service / Controller** — for building advanced REST CRUD
APIs over `sequelize-typescript`. It is a TypeScript port of the Laravel package
`rest-generic-class` and intentionally preserves its HTTP contract, query grammar,
and snake_case method names (camelCase aliases are added alongside).

The consumer-facing contract (query language, endpoints, config keys, caching) is
documented in `README.md`. Read it before changing public behavior — the parity
with the Laravel original is a deliberate constraint, not an accident.

## Commands

```bash
npm run build        # dist/, the published artifact
npm test             # jest on SQLite, dependency and release tests
npm run lint
npm run core:check   # src/core is a copy: this fails if it was edited here
npm run test:unit -- test/base-service.spec.ts     # one file
TEST_DIALECT=postgres npm run test:unit -- test/contract   # needs the disposable servers
```

Tests use a real in-memory SQLite database (`sqlite3` dev dep), not mocks — they
boot actual Sequelize models and assert on query results. Specs live in `test/`
(not `src/`), matched by `.*\.spec\.ts$`.

## Architecture

```
HTTP ─▶ RestController ─▶ ResourceService / RelationService (src/core) ─▶ SequelizeAdapter (src/adapter) ─▶ DB
```

- **`src/core`** holds the contract: parsing, whitelists, planning, cache, serialisation, errors. It is authored in
  `nest-rest-generic-typeorm` and copied with `scripts/core-sync.mjs`. Never edit it here. Read `src/core/README.md`.
- **`src/adapter`** implements its ports:
  - `registry.ts` names the Sequelize instances. A model always runs on its own instance.
  - `metadata.ts` turns models and associations into contract definitions. Contract names are column names.
  - `query-compiler.ts` turns a plan into one statement; `dialects.ts` has what differs between engines.
  - `reads.ts` runs it with `sequelize.query`, never with finders: scopes, `paranoid` and includes would change the plan.
  - `writes.ts` and `pivots.ts` go through models, so hooks and validators run.
- **`src/base`**, **`src/relations`**, **`src/module`**, **`src/runtime`** are the façade consumers extend.
- `src/example` is a reference and a test fixture; it is not published.

Invariants, each with tests in `test/contract`: names are resolved and quoted, values bound; the number of statements
does not grow with the rows; every row is reached through its parent; the cache changes only after the commit.

## Conventions when extending

- **Everything public must be re-exported from `src/index.ts`** (the barrel). The
  published API is whatever this file exports.
- Keep the Laravel parity: `test/contract/fixtures/golden.json` holds its recorded answers.
- What an engine answers differently is listed, with the reason, in `test/contract/engine-differences.ts`.
- Optional dependencies (`exceljs`, `pdfkit`, `cache-manager`) must stay optional —
  guard their use behind lazy imports and `peerDependenciesMeta.optional`.
- `dist/` is the published output (`main`/`types` point there); never edit it by
  hand and don't commit ad-hoc files into it.
