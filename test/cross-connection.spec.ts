import { BelongsTo, Column, DataType, ForeignKey, HasMany, Sequelize, Table } from 'sequelize-typescript';
import {
  BaseModel,
  BaseService,
  createRestRuntime,
  CrossConnectionRelation,
  RgcCacheService,
  SequelizeRegistry,
} from '../src/index.js';
import type { ReadParams, Row } from '../src/index.js';

// Parent and children in different databases: read, filtered and written each through its own instance.

const id = { type: DataType.INTEGER, primaryKey: true, autoIncrement: true };

@Table({ tableName: 'owners', timestamps: false })
class Owner extends BaseModel {
  static override readonly RELATIONS = ['notes', 'pets'];
  static override readonly HIDDEN = ['pin'];
  @Column(id) declare id: number;
  @Column(DataType.STRING) declare name: string;
  @Column(DataType.STRING) declare pin: string;
  @HasMany(() => Pet, 'owner_id') declare pets: Pet[];
  @CrossConnectionRelation({ kind: 'hasMany', target: () => Note, localKey: 'id', foreignKey: 'owner_id' })
  declare notes: Note[];
}

@Table({ tableName: 'pets', timestamps: false })
class Pet extends BaseModel {
  @Column(id) declare id: number;
  @ForeignKey(() => Owner) @Column(DataType.INTEGER) declare owner_id: number;
  @BelongsTo(() => Owner, 'owner_id') declare owner: Owner;
}

@Table({ tableName: 'notes', timestamps: false })
class Note extends BaseModel {
  static override readonly RELATIONS = ['owner'];
  @Column(id) declare id: number;
  @Column(DataType.INTEGER) declare owner_id: number;
  @Column(DataType.STRING) declare text: string;
  @CrossConnectionRelation({ kind: 'belongsTo', target: () => Owner, localKey: 'owner_id', foreignKey: 'id' })
  declare owner: Owner;
}

class OwnerService extends BaseService<Owner> {}
class NoteService extends BaseService<Note> {}

const open = (models: (typeof Owner | typeof Pet | typeof Note)[]): Sequelize =>
  new Sequelize({ dialect: 'sqlite', storage: ':memory:', logging: false, models });

describe('relations across connections', () => {
  let main: Sequelize;
  let other: Sequelize;
  let owners: OwnerService;
  let notes: NoteService;

  beforeEach(async () => {
    main = open([Owner, Pet]);
    other = open([Note]);
    await main.sync();
    await other.sync();
    const runtime = createRestRuntime({ connections: { default: main, notes: other } });
    owners = new OwnerService(Owner, runtime.config, new RgcCacheService(runtime));
    notes = new NoteService(Note, runtime.config, new RgcCacheService(runtime));
    await Owner.bulkCreate([{ name: 'Ada' }, { name: 'Bo' }, { name: 'Cy' }] as never[]);
    await Note.bulkCreate([
      { owner_id: 1, text: 'a' },
      { owner_id: 1, text: 'b' },
      { owner_id: 2, text: 'c' },
      { owner_id: 99, text: 'orphan' },
    ] as never[]);
  });

  afterEach(async () => {
    await main.close();
    await other.close();
  });

  const list = async (service: BaseService, params: ReadParams): Promise<Row[]> =>
    (await service.list({ orderby: [{ id: 'asc' }], ...params }))['data'] as Row[];

  it('loads in both directions, without the hidden columns', async () => {
    expect(await list(owners, { relations: ['notes'] })).toMatchObject([
      { name: 'Ada', notes: [{ text: 'a' }, { text: 'b' }] },
      { name: 'Bo', notes: [{ text: 'c' }] },
      { name: 'Cy', notes: [] },
    ]);
    const loaded = await list(notes, { relations: ['owner'] });
    expect(loaded.map((row) => row['owner'])).toEqual([
      { id: 1, name: 'Ada' },
      { id: 1, name: 'Ada' },
      { id: 2, name: 'Bo' },
      null,
    ]);
  });

  it('filters by the related rows', async () => {
    expect(await list(owners, { oper: { notes: { and: ['text|=|c'] } } })).toMatchObject([{ name: 'Bo' }]);
    expect(await list(notes, { oper: { owner: { and: ['name|=|Ada'] } } })).toHaveLength(2);
  });

  it('knows the connection of each model', () => {
    const runtime = createRestRuntime({ connections: { default: main, notes: other } });
    expect(runtime.sequelize.metadata.describe(Note).connection).toBe('notes');
    expect(runtime.sequelize.metadata.describe(Owner).connection).toBe('default');
  });
});

describe('registry', () => {
  it('refuses a time zone that would shift the dates', () => {
    // Never connected: SQLite itself takes no other zone.
    const shifted = new Sequelize({ dialect: 'postgres', timezone: '+02:00', logging: false });
    expect(() => new SequelizeRegistry({ default: shifted })).toThrow(/UTC/);
  });

  it('refuses an unknown connection', () => {
    expect(() => new SequelizeRegistry({}).get('missing')).toThrow(/missing/);
  });
});
