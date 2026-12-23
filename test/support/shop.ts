import 'reflect-metadata';
import { Controller, Injectable, Inject } from '@nestjs/common';
import type { INestApplication } from '@nestjs/common';
import { getModelToken, SequelizeModule } from '@nestjs/sequelize';
import { Test } from '@nestjs/testing';
import { Column, DataType, Sequelize, Table } from 'sequelize-typescript';
import { Category } from '../../src/example/category.model.js';
import { ProductModule } from '../../src/example/product.module.js';
import { Product } from '../../src/example/product.model.js';
import {
  BaseModel,
  BaseService,
  GenericRestModule,
  REST_GENERIC_CONFIG,
  RestController,
  RestExceptionFilter,
  RgcCacheService,
  useLaravelBodies,
} from '../../src/index.js';
import type { GenericRestModuleOptions, RestGenericConfig } from '../../src/index.js';

// An application written as generated ones are: models with static conventions, services that take
// the configuration and the cache, controllers with relation maps, and one relation in another database.

@Table({ tableName: 'tags', timestamps: false })
export class Tag extends BaseModel {
  static override readonly MODEL = 'tag';
  @Column({ type: DataType.INTEGER, primaryKey: true, autoIncrement: true }) declare id: number;
  @Column(DataType.STRING) declare name: string;
}

@Table({ tableName: 'product_tags', timestamps: false })
export class ProductTag extends BaseModel {
  static override readonly MODEL = 'product_tag';
  @Column({ type: DataType.INTEGER, primaryKey: true, autoIncrement: true }) declare id: number;
  @Column(DataType.INTEGER) declare product_id: number;
  @Column(DataType.INTEGER) declare tag_id: number;
  @Column(DataType.STRING) declare note: string | null;
}

@Table({ tableName: 'notes', timestamps: false })
export class Note extends BaseModel {
  static override readonly MODEL = 'note';
  @Column({ type: DataType.INTEGER, primaryKey: true, autoIncrement: true }) declare id: number;
  @Column(DataType.INTEGER) declare category_id: number;
  @Column(DataType.STRING) declare text: string;
}

@Injectable()
export class CategoryService extends BaseService<Category> {
  constructor(
    @Inject(getModelToken(Category)) model: typeof Category,
    @Inject(REST_GENERIC_CONFIG) config: RestGenericConfig,
    cache: RgcCacheService,
  ) {
    super(model, config, cache);
  }

  override async exportData(
    params: Parameters<BaseService<Category>['exportData']>[0],
  ): Promise<{ data: Record<string, unknown>[]; columns: string[] }> {
    const { data } = await super.exportData(params);
    return { data: data.map(({ name }) => ({ label: `<${String(name)}>` })), columns: ['label'] };
  }
}

@Injectable()
export class TaggedService extends BaseService<Product> {
  constructor(
    @Inject(getModelToken(Product)) model: typeof Product,
    @Inject(REST_GENERIC_CONFIG) config: RestGenericConfig,
    cache: RgcCacheService,
  ) {
    super(model, config, cache);
  }
}

@Controller('categories')
class CategoryController extends RestController<Category> {
  protected override readonly oneToManyConfig = {
    products: {
      relationship: 'products',
      relatedModel: Product,
      parentModel: Category,
      foreignKey: 'category_id',
      localKey: 'id',
      mutation: { dataKey: ['products'], deleteRelated: true },
    },
    notes: { relatedModel: Note, parentModel: Category, foreignKey: 'category_id', mutation: { deleteRelated: true } },
  };

  constructor(service: CategoryService) {
    super(service);
  }
}

@Controller('tagged-products')
class TaggedController extends RestController<Product> {
  protected override readonly manyToManyConfig = {
    tags: {
      relationship: 'tags',
      relatedModel: Tag,
      parentModel: Product,
      pivotModel: ProductTag,
      parentKey: 'product_id',
      relatedKey: 'tag_id',
      mutation: { dataKey: ['tags'], deleteRelated: false },
    },
  };

  constructor(service: TaggedService) {
    super(service);
  }
}

export interface Shop {
  readonly app: INestApplication;
  readonly cache: RgcCacheService;
  readonly statements: string[];
  request(method: string, path: string, body?: unknown): Promise<{ status: number; body: Record<string, unknown> }>;
  list(path: string, query?: Record<string, unknown>): Promise<Record<string, unknown>[]>;
  close(): Promise<void>;
}

/** Categories 1 Phones and 2 Laptops; products 1 iPhone, 2 Pixel and 3 MacBook; tags 1 to 3; two notes. */
export async function openShop(options: GenericRestModuleOptions = {}): Promise<Shop> {
  const statements: string[] = [];
  const connection = {
    dialect: 'sqlite' as const,
    storage: ':memory:',
    logging: (sql: string): void => void statements.push(sql),
    retryAttempts: 0,
  };
  const module = await Test.createTestingModule({
    imports: [
      SequelizeModule.forRoot({ ...connection, models: [Product, Category, Tag, ProductTag] }),
      SequelizeModule.forRoot({ ...connection, name: 'notes', models: [Note] }),
      GenericRestModule.forRoot(options),
      SequelizeModule.forFeature([Product, Category]),
      ProductModule,
    ],
    controllers: [CategoryController, TaggedController],
    providers: [CategoryService, TaggedService],
  }).compile();
  const app = module.createNestApplication({ logger: false });
  useLaravelBodies(app);
  app.useGlobalFilters(new RestExceptionFilter());
  await app.listen(0, '127.0.0.1');
  for (const model of [Category, Product, Tag, ProductTag, Note]) await model.sync();
  await Category.bulkCreate([{ name: 'Phones' }, { name: 'Laptops' }] as never[]);
  await Product.bulkCreate([
    { name: 'iPhone', price: 999, category_id: 1 },
    { name: 'Pixel', price: 799, category_id: 1 },
    { name: 'MacBook', price: 2499, category_id: 2 },
  ] as never[]);
  await Tag.bulkCreate([{ name: 'new' }, { name: 'sale' }, { name: 'hot' }] as never[]);
  await Note.bulkCreate([
    { category_id: 1, text: 'first' },
    { category_id: 2, text: 'second' },
  ] as never[]);
  statements.length = 0;
  const baseUrl = await app.getUrl();
  const request: Shop['request'] = async (method, path, body) => {
    const response = await fetch(`${baseUrl}${path}`, {
      method,
      ...(body === undefined ? {} : { headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }),
    });
    return { status: response.status, body: (await response.json()) as Record<string, unknown> };
  };
  return {
    app,
    cache: module.get(RgcCacheService),
    statements,
    request,
    list: async (path, query = {}) => {
      const search = new URLSearchParams(Object.entries(query).map(([key, value]) => [key, JSON.stringify(value)]));
      const { body } = await request('GET', `${path}?${search.toString()}`);
      if (!Array.isArray(body['data'])) throw new Error(JSON.stringify(body));
      return body['data'] as Record<string, unknown>[];
    },
    close: () => app.close(),
  };
}

export { Category, Product, Sequelize };
