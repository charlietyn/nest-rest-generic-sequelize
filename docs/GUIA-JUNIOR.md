# Guía para juniors — `@charlietyn/nest-rest-sequelize`

> Esta guía enseña a **usar** la librería. El `README.md` es la referencia rápida
> (tabla de features + sintaxis); `CLAUDE.md` son las reglas para **modificar**
> la librería. Si sólo vas a construir endpoints, te basta con este documento.

---

## 1. El problema que resuelve

Un CRUD REST "de verdad" no es sólo `findAll()`. Tus clientes acaban pidiendo:

filtrar por varios campos con AND/OR, ordenar por una columna de una relación,
traer relaciones anidadas, paginar (y también scroll infinito), árboles de
categorías, exportar a Excel, que la escritura sea transaccional, que un error
de clave foránea no devuelva un stacktrace de Postgres, y que todo eso vaya
cacheado.

Escribir eso a mano en cada entidad son ~400 líneas repetidas por modelo. Esta
librería lo pone en tres clases base que heredas:

```
Sin la librería          Con la librería
─────────────────        ─────────────────
~400 líneas/entidad  →   ~30 líneas/entidad (modelo + servicio + controlador)
```

Es un **port** del paquete Laravel `rest-generic-class`, con el mismo contrato HTTP. El servicio
expone `list`, `getOne`, `show`, `create`, `update`, `updateMany`, `destroy`, `destroyMany`…
Los nombres antiguos (`list_all`, `get_one`, `update_multiple`) siguen como alias, pero el
controlador ya no los llama: si quieres cambiar un endpoint, sobrescribe los nuevos.

---

## 2. Modelo mental: el viaje de una petición

Interioriza este diagrama y el 80 % de la librería te resultará obvio:

```
  GET /products?oper={...}&relations=["category"]
        │
        ▼
  ┌──────────────────┐
  │  RestController  │  fusiona query + body y crea el contexto de la petición
  └────────┬─────────┘
           ▼
  ┌──────────────────┐  valida nombres contra el modelo, aplica reglas y caché,
  │   BaseService    │  y decide QUÉ leer o escribir (el núcleo, `src/core`)
  └────────┬─────────┘
           │  planes
           ▼
  ┌──────────────────┐  convierte cada plan en UNA sentencia: nombres entre
  │ SequelizeAdapter │  comillas, valores enlazados, transacción por conexión
  └────────┬─────────┘
           ▼
      Base de datos
```

Y si algo revienta, `RestExceptionFilter` convierte el error de la BD en una respuesta del
contrato (409 por un duplicado, 422 por un dato inválido) sin enseñar la tabla ni el SQL.

**La idea clave:** tú nunca escribes la query. Escribes el *modelo* y declaras
qué está permitido; el cliente compone la consulta desde la URL.

---

## 3. Tu primer CRUD, paso a paso

### Paso 1 — El modelo

```typescript
import { Table, Column, DataType, ForeignKey, BelongsTo } from 'sequelize-typescript';
import { BaseModel } from '@charlietyn/nest-rest-sequelize';
import { Category } from './category.model';

@Table({ tableName: 'products' })
export class Product extends BaseModel {
  static readonly MODEL = 'product';                  // ← clave de caché y de bulk
  static readonly RELATIONS = ['category'] as const;  // ← lista blanca de seguridad

  @Column({ type: DataType.INTEGER, primaryKey: true, autoIncrement: true }) id!: number;
  @Column(DataType.STRING) name!: string;
  @Column(DataType.DECIMAL(10, 2)) price!: number;

  @ForeignKey(() => Category) @Column(DataType.INTEGER) category_id!: number;
  @BelongsTo(() => Category, 'category_id') category!: Category;
}
```

> **Error nº 1 de junior:** olvidar `RELATIONS`. Si no está, `?relations=["category"]`
> devuelve un `400`. **No es un bug, es la
> defensa**: sin lista blanca, cualquiera podría pedir `?relations=["user"]` y
> sacar datos de otra tabla.

### Paso 2 — El servicio

```typescript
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

Sí: el cuerpo está vacío. Todo se hereda. Sólo escribes aquí cuando necesitas
lógica de negocio propia.

### Paso 3 — El controlador

```typescript
@Controller('products')
export class ProductController extends RestController<Product> {
  constructor(service: ProductService) { super(service); }
}
```

Los decoradores de ruta (`@Get()`, `@Post()`, …) están declarados en
`RestController` y **se heredan** al poner `@Controller` en la subclase.

### Paso 4 — Registrarlo

```typescript
@Module({
  imports: [
    SequelizeModule.forRoot({ /* dialect, models... */ }),
    GenericRestModule.forRoot({ config: { cache: { enabled: true } } }),
    SequelizeModule.forFeature([Product]),
  ],
  providers: [ProductService],
  controllers: [ProductController],
})
export class AppModule {}
```

Y en el arranque de la aplicación:

```typescript
useLaravelBodies(app);                           // cuerpos JSON ilegibles → 406
app.useGlobalFilters(new RestExceptionFilter()); // errores con la forma del contrato
```

### Lo que acabas de conseguir

| Método | Ruta | Qué hace |
|---|---|---|
| GET | `/products` | listar (filtros, orden, paginación, relaciones, árbol) |
| GET | `/products/one` | primer registro que cumpla el filtro |
| GET | `/products/:id` | un registro |
| POST | `/products` | crear (uno, o varios con `{product:[...]}`) |
| PUT | `/products/:id` | actualizar |
| POST | `/products/bulk-update` | actualizar en lote |
| DELETE | `/products/:id` | borrar |
| DELETE | `/products/delete-by-id` | borrar varios (`{ids:[1,2,3]}`) |
| POST | `/products/validate` | validar sin persistir |
| GET | `/products/export-excel` | descarga `.xlsx` |
| GET | `/products/export-pdf` | descarga `.pdf` |

---

## 4. Las constantes del modelo

Toda la magia se configura con `static` en el modelo (o con el decorador `@RestModel`), sin
sobrescribir métodos:

| Constante | Para qué sirve | Si no la pones |
|---|---|---|
| `MODEL` | Clave del payload bulk (`{product:[...]}`) | Se usa el nombre de la clase |
| `RELATIONS` | Lista blanca de relaciones cargables/filtrables | Ninguna relación se puede pedir (con `strictRelations: true`, el valor por defecto) |
| `HIERARCHY_FIELD_ID` | Columna padre para árboles (p. ej. `'parent_id'`) | `?hierarchy=true` no hace nada |
| `CACHE_INVALIDATES` | Otros modelos cuya caché se invalida al escribir en éste | Sólo se invalida este modelo |
| `FIELD_KEY_UPDATE` | Columna usada por `PUT /:id` en vez de la PK (p. ej. `'uuid'`) | Se usa la clave primaria |
| `FIELDS_BY_ROLE` | Qué roles pueden **escribir** qué campos | Todos los campos son escribibles |
| `HIDDEN` | Columnas que nunca se devuelven ni sirven para filtrar u ordenar | Todas las columnas son visibles |
| `AGGREGATES` | Qué agregados puede pedir un cliente (`{ price: ['sum', 'avg'] }`) | Ninguno |

```typescript
export class Product extends BaseModel {
  static readonly MODEL = 'product';
  static readonly RELATIONS = ['category', 'tags'] as const;
  static readonly CACHE_INVALIDATES = [Category];       // al tocar Product, caduca Category
  static readonly FIELDS_BY_ROLE = {
    admin:  ['status', 'is_featured'],
    editor: ['status'],
  };
}
```

---

## 5. El lenguaje de consulta

Es la parte que más vas a usar. Todos los parámetros valen tanto en `query
string` como en el `body` (el controlador los fusiona).

### `oper` — filtros

Una condición es un **string** con tres partes: `"campo|operador|valor"`.
Se agrupan en bloques `and` / `or`, y los bloques **anidan** sin límite práctico:

```jsonc
// precio >= 50 Y estado = activo
?oper={"and":["price|>=|50","status|=|active"]}

// nombre = iPhone O nombre = Pixel
?oper={"or":["name|=|iPhone","name|=|Pixel"]}

// activo Y (precio < 100 O destacado)
?oper={"and":["status|=|active",{"or":["price|<|100","featured|=|true"]}]}
```

**Operadores disponibles:** `=` `!=` `<` `>` `<=` `>=` `like` `not like`
`ilike` `not ilike` `in` `not in` `between` `not between` `null` `not null`
`date` `not date` `regexp` `not regexp`.

Los nombres son los de las **columnas** (`created_at`), no los de los atributos (`createdAt`).

Los valores separados por coma se convierten en array automáticamente:
`status|in|active,pending`.

#### Filtros sobre relaciones (el `whereHas` de Laravel)

**Regla de oro:** dentro de `oper`, cualquier clave que **no sea** `and` ni `or`
es el nombre de una relación.

```jsonc
// productos cuya categoría se llama "Phones"
?oper={"category":{"and":["name|=|Phones"]}}&relations=["category"]

// ruta anidada
?oper={"user.roles":{"and":["name|=|admin"]}}
```

Por dentro esto genera un `EXISTS`: **filtra** el resultado sin repetir filas. Para cargar la
relación tienes que pedirla además en `relations`.

### `relations` — carga y selección

```jsonc
?relations=["category"]              // cargar la asociación
?relations=["category:id,name"]      // cargar sólo esas columnas
?relations=["user.roles:id,name"]    // anidada + columnas
?relations=all                       // todas las de la lista blanca
                                     // máximo 5 niveles (`filtering.maxRelationDepth`); más responde 400
```

### `orderby`, `select`, `pagination`

```jsonc
?orderby=[{"price":"desc"},{"name":"asc"}]
?orderby=[{"category.name":"asc"}]    // ordenar por columna de una relación

?select=["id","name","price"]

?pagination={"page":1,"pageSize":20}                        // clásica
?pagination={"infinity":true,"pageSize":20,"cursor":"123"}  // scroll infinito
```

El tamaño de página por defecto es **15**.

La paginación clásica devuelve `{ current_page, data, per_page, total,
last_page, from, to }`. La `infinity` devuelve los datos y `next_cursor`: pásalo tal cual en la
petición siguiente, con el mismo orden.

### `hierarchy` — árboles

Requiere `static HIERARCHY_FIELD_ID = 'parent_id'` en el modelo.

```jsonc
?hierarchy=true
?hierarchy={"filter_mode":"with_descendants","children_key":"children","max_depth":3}
```

Los 5 modos: `match_only` (sólo lo que casa), `with_ancestors` (+ padres),
`with_descendants` (+ hijos), `full_branch` (rama completa), `root_filter`
(filtra sólo las raíces).

---

## 6. Relaciones anidadas (endpoints `/:parent_id/:relation/...`)

Si además de `/products` quieres `/products/1/tags`, declara la configuración en
el controlador. **No** hace falta que la asociación de Sequelize esté declarada:
la librería trabaja con las claves que le des.

```typescript
@Controller('products')
export class ProductController extends RestController<Product> {
  constructor(service: ProductService) { super(service); }

  // Uno-a-muchos: la tabla hija tiene una FK al padre
  protected oneToManyConfig = {
    reviews: {
      relationship: 'reviews',
      parentModel: Product,
      relatedModel: Review,
      foreignKey: 'product_id',   // columna en Review
      localKey: 'id',             // columna en Product (por defecto, la PK)
      mutation: { dataKey: ['reviews'], deleteRelated: true },
    },
  };

  // Muchos-a-muchos: hay tabla pivote
  protected manyToManyConfig = {
    tags: {
      relationship: 'tags',
      parentModel: Product,
      relatedModel: Tag,
      pivotModel: ProductTag,
      parentKey: 'product_id',    // columna del pivote → padre
      relatedKey: 'tag_id',       // columna del pivote → relacionado
      mutation: { dataKey: ['tags'], deleteRelated: false },
    },
  };
}
```

Con eso quedan activas estas rutas (`:relation` es la clave del mapa):

```
GET    /products/1/tags                    listar
GET    /products/1/tags/5                  ver uno
POST   /products/1/tags                    crear
POST   /products/1/tags/bulk               crear varios
PUT    /products/1/tags/5                  actualizar
PUT    /products/1/tags/bulk               actualizar varios
DELETE /products/1/tags/5                  borrar
DELETE /products/1/tags/bulk               borrar varios

# sólo M2M:
POST   /products/1/tags/attach             enlazar uno (+ `?_scenario=sync|toggle`)
POST   /products/1/tags/attach/bulk        enlazar varios
POST   /products/1/tags/sync               dejar exactamente estos
POST   /products/1/tags/toggle             enlazar los que faltan y quitar los que están
DELETE /products/1/tags/detach/5           desenlazar
DELETE /products/1/tags/detach/bulk        desenlazar varios
PUT    /products/1/tags/5/pivot            editar columnas del pivote
PUT    /products/1/tags/pivot/bulk         editar el pivote en lote
```

Tres cosas que conviene saber:

- **`deleteRelated`** decide si borrar la relación borra también la fila
  relacionada. En M2M casi siempre lo quieres a `false` (quitar la etiqueta de un
  producto no debería borrar la etiqueta del sistema).
- **Las columnas del pivote** son una lista blanca: las del modelo pivote, o las que elijas con
  `@RestPivot({ columns: [...] })`. Cualquier otra se descarta.
- **Todas las operaciones están acotadas al padre de la URL.** `/products/1/tags/bulk`
  no puede tocar filas de `/products/2`; los ids que no pertenezcan a la relación
  vuelven en `error.not_found_ids` y la operación reporta `success: false`.

---

## 7. Caché: invalidación por versión

Esta parte confunde a casi todo el mundo al principio, así que aquí está el
modelo mental completo.

**Lo que NO hace:** buscar y borrar claves (`DEL products:*`). Eso es lento y en
Redis directamente peligroso.

**Lo que hace:** cada modelo tiene un **contador de versión** en el almacén. Ese
número forma parte de la clave de caché:

```
clave = sha1({ operación, modelo, params, ..., version: 7 })
```

Cuando escribes, el contador pasa de 7 a 8. Todas las claves que contenían el 7
dejan de generarse: quedan huérfanas y expiran solas por TTL. **Invalidar cuesta
una sola escritura**, sin importar cuántas entradas hubiera.

```
   GET  → clave(...v7) → MISS → consulta BD → guarda
   GET  → clave(...v7) → HIT   ← servido de caché
   POST → commit       → v8
   GET  → clave(...v8) → MISS → consulta BD   ← la entrada v7 ya no se busca
```

Por defecto la caché está **desactivada** (`cache.enabled: false`), y sólo
`list_all` y `get_one` son cacheables (TTL 60 s y 30 s).

Por petición puedes ajustar:

```
?cache=false        desactiva la caché para esta petición
?cache_ttl=300      TTL propio para esta petición
```

Para Redis (o cualquier backend fuera del proceso), envuelve un store de
`cache-manager` con `CacheManagerCacheStore` — el adaptador traduce las unidades
(esta librería habla en **segundos**, cache-manager en **milisegundos**):

```typescript
const cache = await caching(await redisStore({ host: 'localhost', port: 6379 }));
GenericRestModule.forRoot({
  config: { cache: { enabled: true } },
  cacheStore: new CacheManagerCacheStore(cache),
});
```

---

## 8. Seguridad: las cuatro barreras

| Barrera | Qué protege | Dónde se configura |
|---|---|---|
| `RELATIONS` + `strictRelations` | Que nadie cargue/filtre una relación no prevista | `static RELATIONS` en el modelo |
| `RolesGuard` + `@Roles()` | Quién puede llamar al endpoint | Decoradores en el controlador |
| `FIELDS_BY_ROLE` | Qué campos puede **escribir** cada rol | `static FIELDS_BY_ROLE` en el modelo |
| `HIDDEN` | Qué columnas no salen nunca | `static HIDDEN` en el modelo |

```typescript
@Controller('products')
@UseGuards(AuthGuard('jwt'), RolesGuard)   // tu guard de auth va PRIMERO
export class ProductController extends RestController<Product> { /* ... */ }
```

Los roles se leen de `request.user` y se aceptan varias formas: `roles: string[]`,
`roles: [{name}]` o `role: 'x'`. Un usuario con `is_superuser`
salta todas las comprobaciones.

> **Ojo con `FIELDS_BY_ROLE`:** quita el campo sin avisar. Con `fieldWriteMode`, en el módulo
> o en el servicio, puedes responder 403 (`'strict'`) o desactivarlo (`'off'`). Restringe la
> **escritura**; para la lectura usa `HIDDEN`.

---

## 9. Exportar a Excel / PDF

`exceljs` y `pdfkit` son dependencias **opcionales**: la librería funciona sin
ellas y sólo las carga (`import` diferido) si usas los endpoints de exportación.

```bash
npm install exceljs pdfkit   # sólo si vas a exportar
```

```
GET /products/export-excel?select=["id","name","price"]&oper={"and":["price|>=|50"]}
GET /products/export-pdf?orderby=[{"price":"desc"}]
```

Las columnas salen de `?columns=`, de `?select=` o del modelo, en ese orden. Para añadir o
renombrar, sobrescribe `exportData(params)` en el servicio.

---

## 10. Errores frecuentes (y qué significan)

| Síntoma | Causa real | Solución |
|---|---|---|
| `400` al pedir una relación | La relación no está en `RELATIONS` | Añádela al `static RELATIONS` del modelo |
| `?relations=["cat"]` no devuelve nada anidado | La asociación de Sequelize no está declarada | Añade `@BelongsTo` / `@HasMany` en el modelo |
| El bulk `{product:[...]}` se crea como un solo registro | La clave no coincide con `MODEL` en minúsculas | `static MODEL = 'product'` → la clave del body es `product` |
| `?hierarchy=true` se ignora | Falta `HIERARCHY_FIELD_ID` | Declara la columna padre en el modelo |
| Sigo viendo datos viejos después de escribir | La caché estaba activa y la escritura no pasó por el servicio | Escribe a través del servicio, o llama a `rgcCacheService.invalidate(Modelo)` después |
| `500` por un duplicado o una clave foránea | Falta el filtro de errores | `app.useGlobalFilters(new RestExceptionFilter())` |
| `The connection ... UTC` al arrancar | La instancia de Sequelize tiene otro `timezone` | Quítalo: las fechas se guardan en UTC |
| Un campo que envío no se guarda | `FIELDS_BY_ROLE` lo está recortando para tu rol | Revisa el mapa de roles del modelo |

---

## 11. Si vas a tocar la librería (no sólo usarla)

```bash
npm run build        # tsc → dist/  (esto es lo que se publica)
npm test             # jest sobre SQLite en memoria (no hay mocks)
npm run test:cov     # con cobertura
npm run lint         # eslint
npm run core:check   # src/core es una copia: aquí no se edita
npm run test:unit -- test/base-service.spec.ts # un solo fichero
npm run test:unit -- -t "filters by"           # tests por nombre
```

Cinco reglas del repositorio:

1. **Todo lo público se re-exporta desde `src/index.ts`.** La API publicada es
   literalmente lo que exporta ese fichero.
2. **Mantén la paridad con Laravel.** `test/contract` compara con sus respuestas grabadas.
3. **El contrato vive en `src/core`**, que se edita en `nest-rest-generic-typeorm`. Aquí sólo está
   lo que depende de Sequelize.
4. **Las dependencias opcionales siguen siendo opcionales.** Import diferido +
   `peerDependenciesMeta.optional`.
5. **`dist/` no se toca a mano.** Es salida de build.

Los tests usan una base SQLite **real** en memoria, no mocks: arrancan modelos de
Sequelize de verdad y comprueban los resultados de las consultas. Si añades una
función, añade su test en `test/`.

---

## 12. Glosario

| Término | Significado aquí |
|---|---|
| **`ReadParams`** | El objeto único con todos los parámetros de consulta, tras fusionar query + body |
| **`oper`** | El árbol de filtros AND/OR de la URL |
| **Filtro de relación** | Clave dentro de `oper` que no es `and`/`or`; se traduce a un `EXISTS` |
| **Lista blanca (`RELATIONS`)** | Frontera de seguridad: relaciones que un cliente puede pedir |
| **Versión de caché** | Cambiar el contador de caché de un modelo para invalidar sus entradas |
| **Pivote** | La tabla intermedia de una relación muchos-a-muchos |
| **Escenario (`_scenario`)** | Parámetro que elige cómo se enlaza (`attach`, `bulk_attach`, `sync`, `toggle`) |
| **O2M / M2M** | Uno-a-muchos / muchos-a-muchos |
