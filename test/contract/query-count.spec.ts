import {
  BelongsToMany,
  Column,
  DataType,
  ForeignKey,
  HasMany,
  Table,
} from 'sequelize-typescript';
import {
  BaseModel,
  BaseService,
  createRestRuntime,
  CrossConnectionRelation,
  plainRead,
  RestModel,
  RgcCacheService,
  serializeRecord,
  SYSTEM_CONTEXT,
} from '../../src/index.js';
import type { ReadParams, Row } from '../../src/index.js';
import { openConnections, testDialect } from './database.js';

// How many statements a list costs, counted where Sequelize hands them to the driver.

const id = { type: DataType.INTEGER, primaryKey: true, autoIncrement: true };
const plain = (tableName: string) => ({ tableName, timestamps: false });

@RestModel({ relations: ['chapters', 'chapters.notes', 'labels', 'events', 'viewers'] })
@Table(plain('books'))
class Book extends BaseModel {
  @Column(id) declare id: number;
  @Column(DataType.STRING) declare title: string;
  @HasMany(() => Chapter, 'book_id') declare chapters: Chapter[];
  @BelongsToMany(() => Label, () => BookLabel, 'book_id', 'label_id') declare labels: Label[];
  @CrossConnectionRelation({ kind: 'hasMany', target: () => BookEvent, localKey: 'id', foreignKey: 'book_id' })
  declare events: BookEvent[];
  /** Related rows on one connection, links on the other. */
  @CrossConnectionRelation({
    kind: 'belongsToMany',
    target: () => Label,
    localKey: 'id',
    foreignKey: 'id',
    pivot: { table: 'book_viewers', connection: 'aux', parentKey: 'book_id', relatedKey: 'viewer_id', columns: ['seen'] },
  })
  declare viewers: Label[];
}

@RestModel({ relations: ['notes'] })
@Table(plain('chapters'))
class Chapter extends BaseModel {
  @Column(id) declare id: number;
  @ForeignKey(() => Book) @Column(DataType.INTEGER) declare book_id: number;
  @HasMany(() => Note, 'chapter_id') declare notes: Note[];
}

@Table(plain('notes'))
class Note extends BaseModel {
  @Column(id) declare id: number;
  @ForeignKey(() => Chapter) @Column(DataType.INTEGER) declare chapter_id: number;
}

@Table(plain('labels'))
class Label extends BaseModel {
  @Column(id) declare id: number;
  @Column(DataType.STRING) declare name: string;
}

@Table(plain('book_labels'))
class BookLabel extends BaseModel {
  @ForeignKey(() => Book) @Column({ type: DataType.INTEGER, primaryKey: true }) declare book_id: number;
  @ForeignKey(() => Label) @Column({ type: DataType.INTEGER, primaryKey: true }) declare label_id: number;
  @Column(DataType.INTEGER) declare position: number;
}

@Table(plain('book_events'))
class BookEvent extends BaseModel {
  @Column(id) declare id: number;
  @Column(DataType.INTEGER) declare book_id: number;
}

@Table(plain('book_viewers'))
class BookViewer extends BaseModel {
  @Column({ type: DataType.INTEGER, primaryKey: true }) declare book_id: number;
  @Column({ type: DataType.INTEGER, primaryKey: true }) declare viewer_id: number;
  @Column(DataType.BOOLEAN) declare seen: boolean;
}

class BookService extends BaseService<Book> {}

const TOTAL = 1_000;
const RELATIONS = ['chapters.notes', 'labels', 'events', 'viewers'];

let database: Awaited<ReturnType<typeof open>>;
const open = () =>
  openConnections({ main: [Book, Chapter, Note, Label, BookLabel], aux: [BookEvent, BookViewer] }, 'count');

function serviceWith(batchSize?: number): BookService {
  const { main, aux } = database.connections;
  const runtime = createRestRuntime({
    connections: { default: main, aux },
    ...(batchSize === undefined ? {} : { config: { relations: { batchSize } } }),
  });
  return new BookService(Book, runtime.config, new RgcCacheService(runtime));
}

async function measure(service: BookService, params: ReadParams): Promise<{ answer: Row; queries: number }> {
  database.statements.length = 0;
  const answer = await service.list(params);
  return { answer, queries: database.statements.length };
}

beforeAll(async () => {
  database = await open();
  await database.connections.main.sync();
  await database.connections.aux.sync();
  const numbers = Array.from({ length: TOTAL }, (_value, index) => index + 1);
  const twice = numbers.flatMap((number) => [number, number]);
  const insert = async (model: { bulkCreate(rows: never[]): Promise<unknown> }, rows: object[]): Promise<void> => {
    for (let index = 0; index < rows.length; index += 500) await model.bulkCreate(rows.slice(index, index + 500) as never[]);
  };
  await insert(Book, numbers.map((number) => ({ title: `Book ${number}` })));
  await insert(Chapter, twice.map((book_id) => ({ book_id })));
  await insert(Note, twice.map((chapter_id) => ({ chapter_id })));
  await insert(Label, [{ name: 'a' }, { name: 'b' }]);
  const links = numbers.flatMap((book_id) => [
    { book_id, label_id: 1, position: 1 },
    { book_id, label_id: 2, position: 2 },
  ]);
  await insert(BookLabel, links);
  await insert(BookEvent, twice.map((book_id) => ({ book_id })));
  await insert(BookViewer, numbers.map((book_id) => ({ book_id, viewer_id: 1, seen: true })));
}, 120_000);

afterAll(async () => {
  await Promise.all(Object.values(database.connections).map((connection) => connection.close()));
});

describe(`statements per list, on ${testDialect()}`, () => {
  it('costs the same for 1, 10, 100 and 1000 rows', async () => {
    const service = serviceWith(5_000);
    const counts: Record<string, number[]> = {};
    const requests: Record<string, ReadParams> = {
      rows: {},
      hasMany: { relations: ['chapters'] },
      nested: { relations: ['chapters.notes'] },
      pivot: { relations: ['labels'] },
      'other connection': { relations: ['events'] },
      'pivot on the other connection': { relations: ['viewers'] },
      all: { relations: RELATIONS },
    };
    for (const [name, params] of Object.entries(requests)) {
      counts[name] = [];
      for (const pageSize of [1, 10, 100, TOTAL]) {
        const { answer, queries } = await measure(service, { ...params, pagination: { page: 1, pageSize } });
        expect(answer['data']).toHaveLength(pageSize);
        // The relations multiply neither the rows nor the total.
        expect(answer['total']).toBe(TOTAL);
        counts[name].push(queries);
      }
    }
    if (process.env['SHOW_COUNTS'] === '1') process.stdout.write(`COUNTS ${testDialect()} ${JSON.stringify(counts)}\n`);
    for (const measured of Object.values(counts)) expect(new Set(measured).size).toBe(1);
  }, 60_000);

  it('sends keys in batches of the configured size', async () => {
    const count = async (pageSize: number): Promise<number> =>
      (await measure(serviceWith(500), { relations: ['chapters'], pagination: { page: 1, pageSize } })).queries;
    // Page, total and one statement per 500 parents.
    expect([await count(500), await count(TOTAL)]).toEqual([3, 4]);
  });

  it('answers complete relations', async () => {
    const { answer } = await measure(serviceWith(), {
      relations: RELATIONS,
      pagination: { page: 334, pageSize: 3 },
      orderby: [{ id: 'asc' }],
    });
    const [book] = answer['data'] as Record<string, unknown[]>[];
    expect(book).toMatchObject({ id: TOTAL, title: `Book ${TOTAL}`, events: [{ book_id: TOTAL }, { book_id: TOTAL }] });
    expect(book?.['chapters']).toHaveLength(2);
    expect(book?.['labels']).toMatchObject([
      { id: 1, pivot: { book_id: TOTAL, label_id: 1, position: 1 } },
      { id: 2, pivot: { book_id: TOTAL, label_id: 2, position: 2 } },
    ]);
    expect(book?.['viewers']).toMatchObject([{ id: 1, pivot: { book_id: TOTAL, viewer_id: 1, seen: true } }]);
  });

  it('sends nothing while it serialises', async () => {
    const { reader, model } = serviceWith();
    const prepared = await reader.prepare(model, { relations: RELATIONS }, SYSTEM_CONTEXT);
    const { records } = await reader.read({ ...plainRead(model), ...prepared }, null, SYSTEM_CONTEXT);
    database.statements.length = 0;
    expect(records.map(serializeRecord)).toHaveLength(TOTAL);
    expect(database.statements).toEqual([]);
  }, 30_000);
});
