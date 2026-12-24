import { randomUUID } from 'node:crypto';
import { BeforeCreate, Column, DataType, DefaultScope, Table } from 'sequelize-typescript';
import { BaseModel, BaseService, createRestRuntime, RgcCacheService, ValidationFailedException } from '../../src/index.js';
import type { ReadParams, RestRuntime, Row } from '../../src/index.js';
import { openConnections, testDialect } from './database.js';

// Values as JSON answers them, whatever the driver returns for each type.

const dialect = testDialect();
const id = { type: DataType.INTEGER, primaryKey: true, autoIncrement: true };

@Table({ tableName: 'samples', underscored: true, timestamps: true })
class Sample extends BaseModel {
  static override readonly AGGREGATES = { '*': ['count'], price: ['sum', 'avg', 'min'], big: ['max'], seenAt: ['max'], day: ['min'] };

  @Column(id) declare id: number;
  @Column(DataType.BIGINT) declare big: number | string | null;
  @Column(DataType.DECIMAL(20, 4)) declare price: string | null;
  @Column(DataType.DOUBLE) declare ratio: number | null;
  @Column(DataType.BOOLEAN) declare active: boolean | null;
  @Column(DataType.DATEONLY) declare day: string | null;
  @Column(DataType.DATE(3)) declare seenAt: Date | null;
  @Column(DataType.JSON) declare extra: unknown;
  @Column(DataType.UUID) declare token: string | null;
  @Column({ type: DataType.STRING, field: 'cost$center' }) declare costCenter: string | null;
  @Column({ type: DataType.STRING, field: 'first name', validate: { len: [2, 10] } }) declare firstName: string | null;
  @Column(DataType.VIRTUAL) declare computed: string;

  @BeforeCreate
  static mark(sample: Sample): void {
    if (sample.firstName === 'hook') sample.firstName = 'from hook';
  }
}

/** A default scope and a paranoid column that must not change what the library reads. */
@DefaultScope(() => ({ where: { kind: 'shown' }, order: [['id', 'DESC']], attributes: { exclude: ['secret'] } }))
@Table({ tableName: 'scoped', timestamps: true, paranoid: true, deletedAt: 'removedAt', updatedAt: false, createdAt: false })
class Scoped extends BaseModel {
  static override readonly HIDDEN = ['innerCode'];

  @Column(id) declare id: number;
  @Column(DataType.STRING) declare kind: string;
  @Column(DataType.STRING) declare secret: string;
  @Column({ type: DataType.STRING, field: 'inner_code' }) declare innerCode: string;
  @Column({ type: DataType.DATE, field: 'removed_at' }) declare removedAt: Date | null;
}

@Table({ tableName: 'lists', timestamps: false })
class List extends BaseModel {
  @Column(id) declare id: number;
  @Column(DataType.ARRAY(DataType.TEXT)) declare words: string[] | null;
}

class ListService extends BaseService<List> {}
class SampleService extends BaseService<Sample> {}
class ScopedService extends BaseService<Scoped> {}

let database: Awaited<ReturnType<typeof open>>;
let runtime: RestRuntime;
let samples: SampleService;
let scoped: ScopedService;
const open = () => openConnections({ main: dialect === 'postgres' ? [Sample, Scoped, List] : [Sample, Scoped] }, 'types');

beforeAll(async () => {
  database = await open();
  runtime = createRestRuntime({ connections: { default: database.connections.main } });
  samples = new SampleService(Sample, runtime.config, new RgcCacheService(runtime));
  scoped = new ScopedService(Scoped, runtime.config, new RgcCacheService(runtime));
}, 60_000);
beforeEach(async () => {
  const { main } = database.connections;
  if (dialect !== 'mssql') {
    await Promise.all([Sample.sync({ force: true }), Scoped.sync({ force: true })]);
    return;
  }
  // Sequelize cannot create a JSON column in SQL Server, where JSON is kept as text.
  await main.query(`DROP TABLE IF EXISTS samples; CREATE TABLE samples (
    id int IDENTITY(1,1) PRIMARY KEY, big bigint, price decimal(20, 4), ratio float, active bit, day date,
    seen_at datetimeoffset(3), extra nvarchar(max), token char(36), [cost$center] nvarchar(255),
    [first name] nvarchar(255), created_at datetimeoffset NOT NULL, updated_at datetimeoffset NOT NULL)`);
  await Scoped.sync({ force: true });
});
afterAll(() => database.connections.main.close());

const rows = async (service: BaseService, params: ReadParams): Promise<Row[]> =>
  (await service.list(params))['data'] as Row[];
const ids = async (service: BaseService, ...oper: string[]): Promise<unknown[]> =>
  (await rows(service, { oper: { and: oper }, orderby: [{ id: 'asc' }] })).map((row) => row['id']);

describe(`values on ${dialect}`, () => {
  const token = randomUUID();
  const full = {
    big: '9007199254740993',
    // SQLite keeps decimals as floating point.
    price: dialect === 'sqlite' ? '1234567.8912' : '1234567890123456.7891',
    ratio: 0.1,
    active: false,
    day: '2024-02-29',
    seen_at: '2024-02-29 23:59:59.123',
    extra: { list: [1, 'two', null], deep: { on: true, none: null, n: 5 } },
    token,
    cost$center: 'CC-1',
    'first name': 'Ada',
  };

  it('answers what it stored, exactly', async () => {
    const { model } = (await samples.create(full)) as { model: Row };
    const expected = { ...full, id: 1, seen_at: '2024-02-29T23:59:59.123000Z', day: '2024-02-29T00:00:00.000000Z' };
    expect(await samples.show(1)).toMatchObject(expected);
    expect(model).toMatchObject(expected);
    expect(Object.keys(await samples.show(1)).sort()).toEqual(
      [...Object.keys(full), 'id', 'created_at', 'updated_at'].sort(),
    );
  });

  it('answers null for every type', async () => {
    const empty = Object.fromEntries(Object.keys(full).map((name) => [name, null]));
    await samples.create(empty);
    expect(await samples.show(1)).toMatchObject(empty);
  });

  it('filters by each type', async () => {
    await samples.create([full, { ...full, big: 5, price: '10.50', active: true, day: '2024-03-01', extra: { deep: { n: 7 } } }]);
    expect(await ids(samples, 'big|=|9007199254740993')).toEqual([1]);
    expect(await ids(samples, 'big|in|5,6')).toEqual([2]);
    expect(await ids(samples, 'price|<|11')).toEqual([2]);
    expect(await ids(samples, 'active|=|false')).toEqual([1]);
    expect(await ids(samples, 'active|=|1')).toEqual([2]);
    expect(await ids(samples, 'day|>|2024-02-29')).toEqual([2]);
    expect(await ids(samples, 'seen_at|date|2024-02-29')).toEqual([1, 2]);
    expect(await ids(samples, 'seen_at|=|2024-02-29T23:59:59.123Z')).toEqual([1, 2]);
    expect(await ids(samples, 'cost$center|=|CC-1', 'first name|like|A%')).toEqual([1, 2]);
    expect(await ids(samples, `token|=|${token}`)).toEqual([1, 2]);
  });

  it('filters inside JSON', async () => {
    await samples.create([full, { extra: { deep: { n: 7, on: false } } }, { extra: null }]);
    expect(await ids(samples, 'extra->deep->n|=|5')).toEqual([1]);
    expect(await ids(samples, 'extra->deep->on|=|true')).toEqual([1]);
    expect(await ids(samples, 'extra->deep->on|=|false')).toEqual([2]);
    expect(await ids(samples, 'extra->list->1|=|two')).toEqual([1]);
    expect(await ids(samples, 'extra->deep->none|null|')).toEqual([1, 2, 3]);
    expect(await rows(samples, { select: ['id', 'extra->deep->n as n'], orderby: [{ id: 'asc' }] })).toMatchObject([
      { n: '5' },
      { n: '7' },
      { n: null },
    ]);
  });

  it.each(['1abc', '1 OR 1=1', '1.5', ''])('refuses the id %j instead of reading record 1', async (value) => {
    await samples.create(full);
    const answer: unknown = await samples.show(value).catch((error: unknown) => error);
    expect(answer).toBeInstanceOf(Error);
  });

  it('aggregates without losing decimals', async () => {
    await samples.create([
      { price: '0.10', big: '9007199254740993', seen_at: '2024-01-02 03:04:05', day: '2024-01-02' },
      { price: '0.20', big: 1, seen_at: '2023-01-02 03:04:05', day: '2023-01-02' },
    ]);
    const [column, count] = [(fn: string, name: string) => ({ function: fn, column: name, as: `${fn}_${name}` }), '*'];
    const { data } = await samples.list({
      aggregate: [
        column('sum', 'price'),
        column('avg', 'price'),
        column('min', 'price'),
        column('max', 'big'),
        column('max', 'seen_at'),
        column('min', 'day'),
        { function: 'count', column: count, as: 'total' },
      ],
    });
    expect(data).toMatchObject({
      sum_price: '0.3000',
      min_price: '0.1000',
      max_big: '9007199254740993',
      max_seen_at: '2024-01-02 03:04:05',
      min_day: '2023-01-02',
      total: 2,
    });
    expect(Number((data as Row)['avg_price'])).toBeCloseTo(0.15, 10);
  });

  it('takes the wall clock of a date with an offset, as Laravel', async () => {
    const { model } = (await samples.create({ seen_at: '2024-06-01T12:00:00+02:00' })) as { model: Row };
    expect(model['seen_at']).toBe('2024-06-01T12:00:00.000000Z');
  });
});

(dialect === 'postgres' ? describe : describe.skip)('PostgreSQL arrays', () => {
  it('stores, answers and filters a list', async () => {
    const { main } = database.connections;
    await main.query('DROP TABLE IF EXISTS lists; CREATE TABLE lists (id serial PRIMARY KEY, words text[])');
    const lists = new ListService(List, runtime.config, new RgcCacheService(runtime));
    await lists.create([{ words: ['a', 'b, "c"'] }, { words: [] }, { words: null }]);
    expect(await rows(lists, { orderby: [{ id: 'asc' }] })).toEqual([
      { id: 1, words: ['a', 'b, "c"'] },
      { id: 2, words: [] },
      { id: 3, words: null },
    ]);
    expect(await ids(lists, 'words->0|=|a')).toEqual([1]);
  });
});

describe(`models on ${dialect}`, () => {
  it('runs the hooks and validators of the model', async () => {
    await samples.create({ 'first name': 'hook' });
    expect(await samples.show(1)).toMatchObject({ 'first name': 'from hook' });
    const failure: unknown = await samples.create({ 'first name': 'x' }).catch((error: unknown) => error);
    expect(failure).toBeInstanceOf(ValidationFailedException);
  });

  it('updates only what changes', async () => {
    await samples.create({ price: '1.0000', big: 1 });
    const { model } = await samples.update(1, { big: 2 });
    expect(model).toMatchObject({ id: 1, big: 2, price: '1.0000' });
  });

  it('ignores the default scope and hides what it excludes', async () => {
    await scoped.create([{ kind: 'shown', secret: 's', inner_code: 'x' }, { kind: 'other' }]);
    expect(await rows(scoped, { orderby: [{ id: 'asc' }] })).toEqual([
      { id: 1, kind: 'shown', removed_at: null },
      { id: 2, kind: 'other', removed_at: null },
    ]);
    for (const name of ['secret', 'inner_code']) {
      await expect(rows(scoped, { oper: { and: [`${name}|=|s`] } })).rejects.toMatchObject({ status: 400 });
      expect(await rows(scoped, { select: ['id', name] })).toEqual([{ id: 1 }, { id: 2 }]);
    }
  });

  it('soft deletes, restores and removes with the paranoid column', async () => {
    await scoped.create([{ kind: 'a' }, { kind: 'b' }]);
    await scoped.destroy(1);
    expect((await rows(scoped, {})).map((row) => row['id'])).toEqual([2]);
    await expect(scoped.update(1, { kind: 'z' })).rejects.toMatchObject({ status: 404 });
    expect((await scoped.restore(1)).model).toMatchObject({ id: 1, removed_at: null });
    await scoped.destroy(1);
    await scoped.forceDelete(1);
    expect(await Scoped.unscoped().count({ paranoid: false })).toBe(1);
  });
});
