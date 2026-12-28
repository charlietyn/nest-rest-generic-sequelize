# @charlietyn/nest-rest-sequelize

> Generic NestJS base classes (**Model / Service / Controller**) for building advanced REST CRUD APIs with **Sequelize** (`sequelize-typescript`).
> TypeScript port of the Laravel package [`rest-generic-class`](https://github.com/charlietyn/rest-generic-class) — same HTTP contract, same feature set.

Build a fully-featured CRUD endpoint (dynamic filtering, eager relations, ordering, pagination, hierarchical trees, transactions, versioned caching and human-friendly DB errors) in **three small files**.

> New to the library? Start with the hands-on onboarding guide (Spanish):
> [`docs/GUIA-JUNIOR.md`](https://github.com/charlietyn/nest-rest-generic-sequelize/blob/main/docs/GUIA-JUNIOR.md).

---

## ✨ Features

- Filters (`oper`) with nested AND/OR, relations at any depth and JSON columns; ordering, projection, aggregates.
- Relations a model declares, and only those: loaded in batches, so they never multiply rows or change totals.
- Offset and cursor pagination, trees with ancestors and descendants, soft delete and restore.
- Bulk writes in one transaction, relation routes with attach, detach, sync, toggle and pivot updates.
- Several connections, with relations between them.
- Versioned cache invalidated after the commit, field rules by role, hidden columns, Excel and PDF exports.
- The answers and errors of the Laravel package, checked against recorded ones on four databases.

---

## 📦 Installation

Package name: **`@charlietyn/nest-rest-sequelize`**. Install it from npm, or use
`npm pack` to build a local `.tgz` for testing in your application.

```bash
npm install @charlietyn/nest-rest-sequelize
# peer deps (already in a typical Nest + Sequelize project)
npm install @nestjs/common@12 @nestjs/core@12 @nestjs/sequelize@12 sequelize@6 sequelize-typescript@2 reflect-metadata rxjs
# For an existing NestJS 11 app, keep common/core/sequelize integration on @11.
# Also install the Sequelize driver for your database (e.g. pg + pg-hstore).
```

### Required dependency security configuration

ExcelJS must be **4.4 or later**. Until Sequelize and ExcelJS adopt patched UUID releases, merge these overrides
into the **application's root** `package.json`, then run `npm install` and commit
its lockfile:

```json
{
  "overrides": {
    "sequelize": { "uuid": "11.1.1" },
    "exceljs": { "uuid": "11.1.1", "unzipper": "0.12.5" }
  }
}
```

The ExcelJS override is needed only when that optional peer is installed.
These overrides address [GHSA-w5hq-g745-h8pq](https://github.com/advisories/GHSA-w5hq-g745-h8pq) (uuid) and
[GHSA-2756-j7rr-9464](https://github.com/advisories/GHSA-2756-j7rr-9464) (unzipper, which ExcelJS uses to read files).
UUID 11.1.1 supports CommonJS; the compatibility suite verifies Sequelize UUID
defaults/transactions and ExcelJS extended conditional formatting. npm does
**not** inherit overrides from installed libraries. Installing this package alone
therefore does not eliminate those audit warnings. Adding UUID as a
direct dependency is not a substitute for replacing the nested copies.

Verify your application's complete dependency tree with `npm audit`; its database
driver and other packages may require separate updates. The repository also
overrides Istanbul's `js-yaml` to 4.3.2 to remove the vulnerable `sprintf-js` chain
from development tools; applications do not need that override unless they use
the affected tooling themselves.

---

## Requirements and compatibility

- NestJS **12 or 11**, with matching `@nestjs/common` and `@nestjs/core` majors.
  Use `@nestjs/sequelize@12` with Nest 12, or `@nestjs/sequelize@11` with Nest 11.
- Sequelize **6.37+**, `sequelize-typescript` **2.1.6+**, RxJS 7.8+ and
  `reflect-metadata` 0.2.2+. The application chooses its database driver.
- Runtime: **Node 22.12+ on 22.x, or Node 24+**. Development and Nest 12 Jest tests:
  **Node 24.9+**. Node 20 and Nest 9/10 are outside this package's supported range.
- TypeScript consumers: 5.9+ recommended, `module` and `moduleResolution` set to
  `NodeNext`, `experimentalDecorators: true`, `emitDecoratorMetadata: true`, and
  `useDefineForClassFields: false` for Sequelize models.

One CommonJS artifact is emitted with declarations. It supports both
`require('@charlietyn/nest-rest-sequelize')` and native ESM named imports from
`'@charlietyn/nest-rest-sequelize'`; it does not start a server or connect to a
database when imported. Internal `dist/*` subpaths are deliberately not exported.
Nest 12's own packages are ESM and rely on modern Node's `require(esm)` when called
from CommonJS. [Nest migration guide](https://docs.nestjs.com/migration-guide).

### Databases

PostgreSQL is the reference. The suite also runs on MySQL 8, SQL Server 2022 and SQLite. They answer alike except for:

| | MySQL | SQL Server | SQLite |
|---|---|---|---|
| `NULL` when sorting ascending | first | first | first |
| Decimals of an average | 4 | 6 | as computed |
| `error.code` of a database error | MySQL's | SQL Server's | SQLite's |
| `regexp` | yes | 400 | 400 |
| `ilikeu` (ignores accents) | yes | yes | 400 |
| `like` | as the column's collation, which usually ignores case | as the column's collation, which usually ignores case | ignores ASCII case |
| Decimals | exact | exact | stored as floating point |

- Dates are written and read in UTC: an instance with another `timezone` is refused. As in Laravel, the offset of
  a date in a request is dropped, not converted. Writes keep milliseconds.
- `bigint` values beyond 2^53 are answered as text, decimals always are.
- `mysql2` 3.27 and later refuse `caching_sha2_password` logins without TLS. Use TLS; `allowPublicKeyRetrieval`
  in `dialectOptions` is only for a server on the same machine.
- PostgreSQL text cannot hold a NUL character: a request that writes one answers 422.

## 🚀 Quick start (3-file pattern)

### 1. Model — extend `BaseModel`, declare the whitelist

```typescript
import { Table, Column, DataType, ForeignKey, BelongsTo } from 'sequelize-typescript';
import { BaseModel } from '@charlietyn/nest-rest-sequelize';
import { Category } from './category.model';

@Table({ tableName: 'products' })
export class Product extends BaseModel {
  static readonly MODEL = 'product';
  static readonly RELATIONS = ['category'] as const; // security whitelist

  @Column({ type: DataType.INTEGER, primaryKey: true, autoIncrement: true }) id!: number;
  @Column(DataType.STRING) name!: string;
  @Column(DataType.DECIMAL(10, 2)) price!: number;
  @ForeignKey(() => Category) @Column(DataType.INTEGER) category_id!: number;
  @BelongsTo(() => Category, 'category_id') category!: Category;
}
```

### 2. Service — extend `BaseService<M>`

```typescript
import { Injectable, Inject, Optional } from '@nestjs/common';
import { InjectModel } from '@nestjs/sequelize';
import { BaseService, REST_GENERIC_CONFIG, RestGenericConfig, DEFAULT_CONFIG, RgcCacheService } from '@charlietyn/nest-rest-sequelize';
import { Product } from './product.model';

@Injectable()
export class ProductService extends BaseService<Product> {
  constructor(
    @InjectModel(Product) model: typeof Product,
    @Optional() @Inject(REST_GENERIC_CONFIG) config?: RestGenericConfig,
    @Optional() cache?: RgcCacheService,
  ) {
    super(model, config ?? DEFAULT_CONFIG, cache);
  }
}
```

### 3. Controller — extend `RestController<M>`

```typescript
import { Controller } from '@nestjs/common';
import { RestController } from '@charlietyn/nest-rest-sequelize';
import { Product } from './product.model';
import { ProductService } from './product.service';

@Controller('products')
export class ProductController extends RestController<Product> {
  constructor(service: ProductService) { super(service); }
}
```

### 4. Wire it up

```typescript
import { Module } from '@nestjs/common';
import { SequelizeModule } from '@nestjs/sequelize';
import { GenericRestModule } from '@charlietyn/nest-rest-sequelize';
import { Product } from './product.model';
import { Category } from './category.model';
import { ProductService } from './product.service';
import { ProductController } from './product.controller';

@Module({
  imports: [
    SequelizeModule.forRoot({ /* ...dialect, models... */ }),
    GenericRestModule.forRoot({ config: { cache: { enabled: true } } }), // once, in the root module
    SequelizeModule.forFeature([Product, Category]),
  ],
  providers: [ProductService],
  controllers: [ProductController],
})
export class AppModule {}
```

And in the bootstrap:

```typescript
import { RestExceptionFilter, useLaravelBodies } from '@charlietyn/nest-rest-sequelize';

const app = await NestFactory.create(AppModule);
useLaravelBodies(app); // unreadable JSON bodies answer 406, after the guards
app.useGlobalFilters(new RestExceptionFilter()); // errors in the contract's shape, without driver detail
await app.listen(3000);
```

The application owns authentication: set `request.user` in a guard. You now have:

```
GET    /products                  list: filter, sort, paginate, relations, tree, aggregates
GET    /products/one              first match
GET    /products/:id              one record
GET    /products/export-excel     GET /products/export-pdf
POST   /products                  create one, or many with {"product": [...]}
POST   /products/validate         validate without writing
POST   /products/bulk-update      update many
PUT    /products/:id              PATCH works too
DELETE /products/:id              DELETE /products/delete-by-id with {"ids": [...]}
POST   /products/:id/restore      POST /products/restore          (soft-deletable models)
DELETE /products/:id/force-delete DELETE /products/force-delete   (soft-deletable models)
```

### 5. Relation routes

None is served until the controller configures it:

```typescript
@Controller('products')
export class ProductController extends RestController<Product> {
  protected override readonly oneToManyConfig = {
    reviews: { relatedModel: Review, parentModel: Product, foreignKey: 'product_id' },
  };
  protected override readonly manyToManyConfig = {
    tags: {
      relatedModel: Tag, parentModel: Product, pivotModel: ProductTag,
      parentKey: 'product_id', relatedKey: 'tag_id',
      mutation: { dataKey: ['tags'], deleteRelated: false },
    },
  };
  constructor(service: ProductService) { super(service); }
}
```

```
GET    /products/:parent_id/reviews            GET /products/:parent_id/reviews/:id
POST   /products/:parent_id/reviews            POST .../bulk
PUT    /products/:parent_id/reviews/:id        PUT .../bulk
DELETE /products/:parent_id/reviews/:id        DELETE .../bulk
GET    /products/:parent_id/reviews/export/excel        and /pdf
POST   /products/:parent_id/tags/attach        POST .../attach/bulk, .../sync, .../toggle
PUT    /products/:parent_id/tags/:id/pivot     PUT .../pivot/bulk
DELETE /products/:parent_id/tags/detach/:id    DELETE .../detach/bulk
```

Records of another parent are never read, changed or deleted, one by one or in bulk. An update cannot move a
record to another parent unless the relation sets `reparent: true`.

---

## 🧩 Models

| Static | `@RestModel` option | Meaning |
|---|---|---|
| `MODEL` | `model` | key of the model in bulk bodies |
| `RELATIONS` | `relations` | relations a client may load, filter and sort by; dotted paths open deeper ones |
| `HIDDEN` | `hidden` | columns never returned; 400 in filters, sorting and aggregates |
| `AGGREGATES` | `aggregates` | column → functions a client may ask for |
| `HIERARCHY_FIELD_ID` | `hierarchy` | column that points to the parent record |
| `CACHE_INVALIDATES` | `cacheInvalidates` | models whose cached reads a write makes stale |
| `FIELD_KEY_UPDATE` | `fieldKeyUpdate` | column that identifies the record on update |
| `FIELDS_BY_ROLE` | `fieldsByRole` | role → columns only it may write |

Names in the API are the **column** names (`field`), not the attributes: an `underscored` model with `createdAt`
answers `created_at`. Conventions may use either.

- **Default scopes are ignored**, as every condition must be visible in the request. The columns a default scope
  excludes are treated as hidden, so a password left out there does not appear.
- **`paranoid` models** are soft-deletable. Trashed rows are left out of lists, relations, filters and totals.
- **Hooks, setters and validators run** on every write. Links of a many-to-many relation run the bulk hooks
  (`beforeBulkCreate`, `beforeBulkUpdate`, `beforeBulkDestroy`) of the pivot model.
- `@RestPivot({ as: 'product_tags', columns: ['position'] })` on a `@BelongsToMany` chooses the key and the
  columns under which a link is answered. By default, `pivot` and every column but the timestamps.

### Several connections

Give each Sequelize instance a `name` and keep the models apart. A model always runs on its own instance, and so
does its transaction. Between two connections declare the relation with `@CrossConnectionRelation`:

```typescript
@CrossConnectionRelation({ kind: 'hasMany', target: () => AuditNote, localKey: 'id', foreignKey: 'product_id' })
declare notes: AuditNote[];
```

It can be loaded and filtered by. Sorting and aggregates across connections answer 400. **There is no distributed
transaction**: an operation on two connections can leave the first committed if the second fails to commit.

---

## 🔎 Query language

### `oper` — dynamic filtering

Conditions are strings `"field|operator|value"` grouped by `and` / `or` blocks. Blocks nest, and any other key is a **relation filter** (Eloquent `whereHas`), which becomes an `EXISTS`.

```jsonc
// price >= 50 AND status = active
?oper={"and":["price|>=|50","status|=|active"]}

// name = iPhone OR name = Pixel
?oper={"or":["name|=|iPhone","name|=|Pixel"]}

// nested: active AND (price<100 OR featured=true)
?oper={"and":["status|=|active",{"or":["price|<|100","featured|=|true"]}]}

// relation filter (whereHas): products whose category name is "Phones"
?oper={"category":{"and":["name|=|Phones"]}}

// nested relation path
?oper={"user.roles":{"and":["name|=|admin"]}}

// inside a JSON column
?oper={"and":["metadata->size->width|=|10"]}
```

**Operators:** `=`, `!=`, `<`, `>`, `<=`, `>=`, `like`, `not like`, `ilike`, `not ilike`,
`ilikeu`, `in`, `not in`, `between`, `not between`, `null`, `not null`, `date`, `not date`, `regexp`, `not regexp`.
Comma-separated values become arrays (`status|in|active,pending`).

### `relations` — eager loading + field selection

```jsonc
?relations=["category"]                      // load association
?relations=["category:id,name"]              // select association attributes
?relations=["user.roles:id,name"]            // nested + fields
?relations=all                               // every declared relation
?relations=["reviews"]&_nested=true          // relation filters of `oper` also apply to the loaded rows
```

### `orderby`

```jsonc
?orderby=[{"price":"desc"},{"name":"asc"}]
?orderby=[{"category.name":"asc"}]           // order by association field
```

### `select`

```jsonc
?select=["id","name","price"]
```

### `pagination`

```jsonc
?pagination={"page":1,"pageSize":20}                         // offset
?pagination={"infinity":true,"pageSize":20,"cursor":"123"}  // keyset / infinite scroll
```

### `hierarchy` (adjacency list)

Declare `static HIERARCHY_FIELD_ID = 'parent_id'` on the model.

```jsonc
?hierarchy=true
?hierarchy={"filter_mode":"with_descendants","children_key":"children","max_depth":3}
```

Filter modes: `match_only`, `with_ancestors`, `with_descendants`, `full_branch`, `root_filter`.

### Aggregates

```jsonc
?aggregate=[{"function":"sum","column":"price","as":"total"}]
?with_aggregates=[{"relation":"reviews","function":"avg","column":"rating","as":"stars"}]
```

Only what the model lists in `AGGREGATES` can be asked for.

`soft_delete` is accepted and has no effect, and `template` cannot choose a PDF template, as decided for all the
NestJS libraries. Replace `exporter` in the module options to use your own templates.

---

## 🧠 Caching

Versioned, logical invalidation — no key scanning. Enable via config and (optionally) plug a `cache-manager` store:

```typescript
GenericRestModule.forRoot({
  config: { cache: { enabled: true, ttlByMethod: { list_all: 120 } } },
  cacheStore: myCacheManagerStore, // optional; defaults to in-memory
});
```

- `?cache=false` disables caching for one request.
- `?cache_ttl=300` overrides TTL for one request.
- Every write makes the cached reads of its model stale after the commit, whichever service or relation made it.
- After a write made outside the library call `rgcCacheService.invalidate(Product)`.

### Redis (store-agnostic, like Laravel's `Cache::store()`)

The store is fully async, so out-of-process backends like **Redis** invalidate
correctly (the per-model version is read back from the store on every request).
Plug a Redis-backed `cache-manager` store via the bundled `CacheManagerCacheStore`
adapter, which also bridges the TTL unit (this library speaks **seconds**,
cache-manager speaks **milliseconds**). Build the store first, then pass the
adapter to `forRoot`:

```typescript
// cache.provider.ts
// This example uses cache-manager v5 and cache-manager-ioredis-yet.
// Newer cache-manager/Keyv versions have a different setup API.
import { caching } from 'cache-manager';
import { redisStore } from 'cache-manager-ioredis-yet';
import { CacheManagerCacheStore } from '@charlietyn/nest-rest-sequelize';

export async function createRedisRgcStore() {
  const cache = await caching(await redisStore({ host: 'localhost', port: 6379 }));
  return new CacheManagerCacheStore(cache); // seconds → ms handled here
}
```

```typescript
const cacheStore = await createRedisRgcStore();

@Module({
  imports: [
    GenericRestModule.forRoot({
      config: { cache: { enabled: true } },
      cacheStore, // ← Redis-backed; versioned invalidation works across processes
    }),
  ],
})
export class AppModule {}
```

Any object implementing `RgcCacheStore` (`get` and `set`, sync **or** async) is
accepted, so you can also wrap a raw `ioredis` client directly:

```typescript
import Redis from 'ioredis';
const redis = new Redis();
const cacheStore = {
  get: async (k) => { const v = await redis.get(k); return v ? JSON.parse(v) : undefined; },
  set: async (k, val, ttl) => { ttl ? await redis.set(k, JSON.stringify(val), 'EX', ttl) : await redis.set(k, JSON.stringify(val)); },
};
```

---

## ⚙️ Configuration (`GenericRestModule.forRoot`)

The `config` option, with its defaults:

```typescript
{
  filtering: {
    maxDepth: 5,
    maxConditions: 100,
    maxRelationDepth: 5,                // levels of a path in `relations`; a deeper one answers 400
    maxPageSize: null,                  // most rows of a list or export, paginated or not; more answers 400
    strictRelations: true,
    rejectInvalidJson: true,
  },
  aggregations: { maxMetrics: 10 },
  hierarchy: { maxNodes: 10_000 },
  cache: {
    enabled: false,
    prefix: 'rgc:v2',
    ttl: 60,
    ttlByMethod: { list_all: 60, get_one: 30 },
    cacheableMethods: ['list_all', 'get_one'],
    varyHeaders: ['Accept-Language', 'X-Tenant-Id'],
  },
  relations: { batchSize: 500 },        // keys per query when loading a relation
  crossConnection: { maxKeys: 5_000 },  // a filter across connections that needs more answers 400
  errors: { envelope: 'host', debug: false },
}
```

Besides `config`, the module takes `connections`, `cacheStore`, `validator`, `exporter`, `fieldWriteMode`,
`userModel`, `requestContext` and `instrumentation`. `GenericRestModule.forRootAsync({ imports, inject, useFactory })`
builds them from other providers. `src/core/README.md` in the repository documents each one.

---

## 📤 Exports (Excel / PDF)

Real file generation over the query. `exceljs` and `pdfkit` are **optional** —
install them only if you use the export endpoints:

```bash
npm install exceljs pdfkit
```

```
GET /products/export-excel?select=["id","name","price"]&oper={"and":["price|>=|50"]}
GET /products/export-pdf?orderby=[{"price":"desc"}]
```

```typescript
const { buffer, filename, mimeType } = await productService.exportExcel({ select: ['id', 'name'] });
```

Columns come from `?columns=`, then `?select=`, then the model. Override `exportData(params)` in the service to add,
rename or format them. Formulas are written as text.

## 🔐 Role-based access & field restriction

The NestJS equivalent of the original Spatie integration (`fieldsByRole` +
`FilterRequestByRole`).

**Endpoint protection** — `@Roles()` + `RolesGuard` (reads `request.user`, set it
with your auth guard first; a `is_superuser` user bypasses all checks):

```typescript
import { Roles, RolesGuard } from '@charlietyn/nest-rest-sequelize';

@Controller('products')
@UseGuards(AuthGuard('jwt'), RolesGuard)
export class ProductController extends RestController<Product> {
  constructor(service: ProductService) { super(service); }
}
```

**Field-level write restriction** — declare on the model which roles may write a field. From anyone else it is dropped
before validation, in lists and relation routes too:

```typescript
static override readonly FIELDS_BY_ROLE = { admin: ['status', 'is_featured'], editor: ['status'] };
```

`fieldWriteMode`, in the module options or in the fourth argument of a service, changes that: `'strict'` answers 403 and
`'off'` disables the rule. Services called without a request are not restricted. Roles are read from `request.user` as `roles: string[]`,
`roles: [{name}]` or `role`.

## 🧱 Architecture

```mermaid
flowchart LR
    C["HTTP client"] --> RC["Your controller<br/>extends RestController"]
    RC --> CORE
    subgraph CORE["src/core · the contract"]
        RS["ResourceService<br/>RelationService"]
    end
    CORE -- "plans" --> AD["SequelizeAdapter<br/>src/adapter"]
    AD --> ORM["Sequelize"] --> DB[("PostgreSQL<br/>MySQL<br/>SQL Server")]
    DB -. "rows" .-> CORE

    classDef own fill:#d1fae5,stroke:#059669,color:#064e3b
    classDef lib fill:#e0e7ff,stroke:#4f46e5,color:#1e1b4b
    class RC own
    class RS,AD lib
```

A write and its relations share one transaction, and the cache is invalidated after the commit:

```mermaid
sequenceDiagram
    participant C as Client
    participant K as Core
    participant A as Adapter
    participant D as Database
    C->>K: POST /products
    K->>K: validates, drops columns not allowed
    K->>A: plan of the write
    A->>D: BEGIN
    A->>D: INSERT
    A->>D: links of the relations
    A->>D: COMMIT
    A-->>K: stored row
    K->>K: invalidates the cache
    K-->>C: 200 · JSON
```

The core decides what to read or write; the adapter turns each plan into one statement. Names come from the
metadata and are quoted, values are bound. Relations load one query per level and batch, never one per row.
`src/core` is authored in `nest-rest-generic-typeorm` and copied: `npm run core:check` fails if it was edited here.

---

## 🧪 Testing

```bash
npm ci
npm run validate  # lint, types, tests, build, package/consumer checks and audit
```

`npm test` runs on SQLite. `TEST_DIALECT=postgres|mysql|mssql` with `HOMOL_DB_PASSWORD` runs the contract, query
count, security and transaction tests on the disposable servers named in `test/contract/database.ts`.
The actual
tarball is installed in an independent temporary project by `npm run test:package`,
which checks CommonJS/ESM imports, TypeScript declarations, module DI, missing
optional dependencies, installed Excel/PDF exports and consumer dependency auditing.
Registry access is needed. `npm run test:dependencies` verifies UUID bounds checks,
SQLite transactions, Excel conditional formatting and Istanbul YAML loading.
`npm run test:cov` exercises Jest coverage with the updated YAML dependency.

Repository and mitigated consumer audits reject every reported vulnerability.
The separate unmitigated consumer probe explicitly reports the known upstream UUID
advisory; any unrelated advisory fails that probe. JSON reports are saved under
`.artifacts/audit/` (or `AUDIT_REPORT_DIR`) and retained as CI artifacts. CI runs
weekly as well as on pushes and pull requests; Dependabot checks updates weekly.

## Public API

Import everything from the package root. `src/index.ts` is the public contract.

| Area | Exports |
|---|---|
| Base classes | `BaseModel`, `BaseService`, `RestController`, `getStatic`, `getDeclaredRelations` |
| Module and configuration | `GenericRestModule`, `RestGenericConfig`, `REST_GENERIC_CONFIG`, `DEFAULT_CONFIG`, `mergeConfig`, `createRestRuntime`, `RgcCacheService` |
| Declarations | `RestModel`, `RestPivot`, `CrossConnectionRelation`, `RestEndpoint`, `UserRelationRoutes` |
| HTTP | `RestExceptionFilter`, `useLaravelBodies`, `injectParams`, `Roles`, `RolesGuard` |
| Relations | `OneToManyConfigMap`, `ManyToManyConfigMap`, `RelationMutationConfig` |
| Extension points | `RequestValidator`, `DatabaseRules`, `ExportRenderer`, `CacheStore`, `CacheManagerCacheStore`, `MemoryCacheStore` |
| Adapter | `SequelizeAdapter`, `SequelizeRegistry` and its ports |

The whole core is exported as well.

Types/interfaces are compile-time exports, not JavaScript runtime objects.
The only additional subpath is `@charlietyn/nest-rest-sequelize/package.json`.

## Errors and validation

With `RestExceptionFilter`, invalid filters and undeclared relations answer 400, missing rows 404, validation 406,
duplicates 409 and other data the database refuses 422. The table, the constraint, the values and the statement stay
in the log.

Validation is a `RequestValidator` given to the module. Its scenario comes from the handler, never from the request.
Sequelize's own validators answer 406 too, except for its `notNull` rule, which is left to the database. A generic body
is a record, so a global `ValidationPipe` cannot infer a DTO: override the handler to use one.

## Migrating from 1.0

The HTTP contract now follows the Laravel package exactly, and the engine is shared by the three NestJS libraries.
`BaseModel`, `BaseService`, `RestController`, `GenericRestModule`, `mergeConfig` and `injectParams` keep their names.

1. **Bootstrap**: add `useLaravelBodies(app)` and `app.useGlobalFilters(new RestExceptionFilter())`. Controllers no
   longer translate errors themselves.
2. **exceljs**: update to `^4.4.0`.
3. **Routes**:

   | 1.0 | Now |
   |---|---|
   | `GET get/one` | `GET one` |
   | `PUT update/multiple` | `POST bulk-update` |
   | `DELETE delete/by-id` | `DELETE delete-by-id` |
   | `GET export/excel`, `export/pdf` | `GET export-excel`, `export-pdf` |
   | `GET export/data` | removed: use the list |

4. **Services** answer plain rows, not Sequelize instances: `result.model.price`, not `result.model.get('price')`.
   The arguments changed: `show(id, params)` and `update(id, values)`. A bulk update that names a missing record
   answers 404 and saves nothing. A bulk create answers `{ success, 0: {...}, 1: {...} }`. The controller calls `list`, `getOne`,
   `updateMany` and `destroyMany`; `list_all`, `get_one`, `update_multiple` and `destroybyid` remain as aliases, but
   overriding them no longer changes the routes.
5. **Names** in requests and answers are column names. An `underscored` model answers `created_at`.
6. **`FIELDS_BY_ROLE`** still drops the fields, now before validation: a required field the caller may not write answers
   406. It covers relation routes as well.
7. **Hidden columns**: list them in `HIDDEN`. Default scopes no longer filter rows.
8. **Aggregates** need `AGGREGATES`.
9. **Cache**: `CacheManagerStore` is `CacheManagerCacheStore`, `InMemoryCacheStore` is `MemoryCacheStore`, and
   `cacheStore` is a module option instead of the `RGC_CACHE_STORE` token. `bumpVersion(name)` is `invalidate(Model)`.
   The `cacheable*` fields of a service are the `cache` option of its constructor.
10. **Validation**: `actionValidate` and `@Scenario()` give way to the `validator` option. `_scenario` in a request only
    selects how relations are attached.
11. **Removed**, now internal or in the core: `SequelizeQueryTranslator`, `parseConditionString`, `decodeValue`,
    `toBetweenArray`, `maybeJson`, `parseRelationWithFields`, `normalizeRelations`, `RelationManager`,
    `resolveRelationConfig`, `extractMutationData`, `isBulkScenario`, `RelationName`, `RELATION_PARAM`,
    `HierarchyEngine`, `ExportService`, `DatabaseErrorParser`, `getDeniedFieldsForUser`, `extractUserRoles`,
    `isSuperuser`, `stripDeniedFields`, `filtering.allowedOperators`, and the types `FilterParams` (`ReadParams`),
    `DataResult`, `PaginatedResult`, `CursorPaginatedResult` and `WriteResult`.

## Build and release

```sh
npm run build        # clean dist + TypeScript declarations
npm pack             # builds and creates a local .tgz
npm run release -- --dry-run
npm run release -- current      # the version package.json already has
npm run release                 # patch by default
npm run release -- patch
npm run release -- minor
npm run release -- major
```

All release modes require a clean `main` synchronized with the actual remote.
Synchronization is checked before expensive validation and again afterwards.
Dry run validates and previews without
version changes, commits, tags, publication or push. A real invocation also checks
npm authentication, an unused version/tag and synchronization with `origin/main`,
then bumps the real package version, commits/tags, publishes the inspected tarball
with public access, and pushes only the release commit/tag. A failed push after
publication is reported explicitly and must be recovered without republishing.

CI only validates; local release is the single publishing mechanism. See
[CONTRIBUTING](https://github.com/charlietyn/nest-rest-generic-sequelize/blob/main/CONTRIBUTING.md)
for requirements, SemVer, OIDC rationale and failure recovery, and
[SECURITY](https://github.com/charlietyn/nest-rest-generic-sequelize/blob/main/SECURITY.md)
for security boundaries. Review [CHANGELOG](CHANGELOG.md) before releasing.

## License

MIT © Charlietyn
