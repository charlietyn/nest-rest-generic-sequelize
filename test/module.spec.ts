import { Controller, Get, Req } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import {
  CacheManagerCacheStore,
  GenericRestModule,
  injectParams,
  REST_GENERIC_CONFIG,
  RgcCacheService,
} from '../src/index.js';
import type { GenericRestModuleOptions, RestGenericConfig, RgcCacheStore } from '../src/index.js';
import { Category, openShop, Product } from './support/shop.js';

@Controller('scenario')
class ScenarioController {
  @Get()
  read(@Req() req: { query: Record<string, unknown> }): Record<string, unknown> {
    return { ...req.query };
  }
}

describe('GenericRestModule', () => {
  it('completes a partial configuration', async () => {
    const module = await Test.createTestingModule({
      imports: [GenericRestModule.forRoot({ config: { cache: { enabled: true } } })],
    }).compile();
    const config = module.get<RestGenericConfig>(REST_GENERIC_CONFIG);
    expect(config.cache).toMatchObject({ enabled: true, ttl: 60 });
    expect(config.filtering.strictRelations).toBe(true);
    expect(module.get(RgcCacheService).runtime.config).toEqual(config);
    await module.close();
  });

  it('builds its options from other providers', async () => {
    const module = await Test.createTestingModule({
      imports: [
        GenericRestModule.forRootAsync({
          imports: [{ module: class Settings {}, providers: [{ provide: 'TTL', useValue: 5 }], exports: ['TTL'] }],
          inject: ['TTL'],
          useFactory: (ttl: number): GenericRestModuleOptions => ({ config: { cache: { ttl } } }),
        }),
      ],
    }).compile();
    expect(module.get<RestGenericConfig>(REST_GENERIC_CONFIG).cache.ttl).toBe(5);
    await module.close();
  });

  it('injects parameters into the getter-only query of Express 5', async () => {
    const module = await Test.createTestingModule({ controllers: [ScenarioController] }).compile();
    const app = module.createNestApplication();
    app.use(injectParams({ _scenario: 'sync' }));
    await app.listen(0, '127.0.0.1');
    const response = await fetch(`${await app.getUrl()}/scenario?existing=value&_scenario=wrong`);
    expect(await response.json()).toEqual({ existing: 'value', _scenario: 'sync' });
    await app.close();
  });
});

/** A store in another process, as Redis: every answer is a promise. */
class RemoteStore implements RgcCacheStore {
  readonly entries = new Map<string, unknown>();
  async get(key: string): Promise<unknown> {
    await Promise.resolve();
    return this.entries.get(key);
  }
  async set(key: string, value: unknown): Promise<void> {
    await Promise.resolve();
    this.entries.set(key, value);
  }
}

/** A store that answers at once. */
class LocalStore implements RgcCacheStore {
  readonly entries = new Map<string, unknown>();
  get(key: string): unknown {
    return this.entries.get(key);
  }
  set(key: string, value: unknown): void {
    this.entries.set(key, value);
  }
}

describe('cache', () => {
  it.each([
    ['asynchronous', () => new RemoteStore()],
    ['synchronous', () => new LocalStore()],
  ])('serves lists from an %s store until a write', async (_name, create) => {
    const shop = await openShop({ config: { cache: { enabled: true } }, cacheStore: create() });
    const names = async (): Promise<unknown[]> => (await shop.list('/products')).map((row) => row['name']);
    const before = await names();
    shop.statements.length = 0;
    expect(await names()).toEqual(before);
    expect(shop.statements).toEqual([]);
    // Written through the relation of another resource, not by the products themselves.
    await shop.request('POST', '/categories/1/products', { name: 'New', price: 1 });
    expect(await names()).toEqual([...before, 'New']);
    await shop.request('DELETE', '/products/1');
    expect(await names()).not.toContain('iPhone');
    // Written outside the library.
    await Product.update({ name: 'Behind' }, { where: { id: 2 } });
    expect(await names()).not.toContain('Behind');
    await shop.cache.invalidate(Product);
    expect(await names()).toContain('Behind');
    await shop.close();
  });

  it('gives cache-manager its time to live in milliseconds', async () => {
    const calls: [string, number | undefined][] = [];
    const store = new CacheManagerCacheStore({
      get: () => Promise.resolve(undefined),
      set: (key: string, _value: unknown, ttl?: number) => Promise.resolve(void calls.push([key, ttl])),
    });
    await store.set('k', 'v', 60);
    expect(calls).toEqual([['k', 60_000]]);
  });
});

describe('exports and field rules', () => {
  it('exports what an overridden exportData answers', async () => {
    const shop = await openShop();
    const response = await fetch(`${await shop.app.getUrl()}/categories/export-excel`);
    expect(response.headers.get('content-type')).toContain('spreadsheetml');
    const { Workbook } = await import('exceljs');
    const workbook = new Workbook();
    await workbook.xlsx.load(await response.arrayBuffer());
    const sheet = workbook.worksheets[0];
    expect([sheet?.getCell('A1').value, sheet?.getCell('A2').value]).toEqual(['label', '<Phones>']);
    const pdf = await fetch(`${await shop.app.getUrl()}/categories/export-pdf`);
    expect(Buffer.from(await pdf.arrayBuffer()).subarray(0, 5).toString()).toBe('%PDF-');
    await shop.close();
  }, 30_000);

  it('drops a field only an administrator may write', async () => {
    const shop = await openShop();
    await shop.request('PUT', '/products/1', { name: 'Renamed', status: 'inactive' });
    expect(await Product.findByPk(1)).toMatchObject({ name: 'Renamed', status: 'active' });
    expect(await Category.count()).toBe(2);
    await shop.close();
  });
});
