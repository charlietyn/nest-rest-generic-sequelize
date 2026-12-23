import { startClient } from './client.js';
import type { Client } from './client.js';
import { testDialect } from './database.js';
import { Products, Reviews, Tags, Users } from './models.js';

// What a hostile client may try, over HTTP and against a real database.

let client: Client;
beforeAll(async () => {
  client = await startClient('security');
}, 60_000);
afterAll(() => client.close());
beforeEach(() => client.reset());

const PRODUCTS = '/admin/catalog/products';
const USERS = '/admin/catalog/users';
const PAYLOADS = ["' OR 1=1 --", '"; DROP TABLE products; --', '`id`', '$1', 'id) OR (1=1', '\\', "1' UNION SELECT password FROM users --"];

const seededProducts = (): Promise<number> => Products.unscoped().count({ paranoid: false });

describe(`security on ${testDialect()}`, () => {
  describe('injection', () => {
    it.each(PAYLOADS)('binds %j as a value', async (payload) => {
      for (const operator of ['=', 'like', 'ilike', 'in']) {
        const answer = await client.get(PRODUCTS, { oper: { and: [`name|${operator}|${payload}`] } });
        expect(answer.status).toBe(200);
        expect(answer.body.data).toEqual([]);
      }
      expect(await seededProducts()).toBe(12);
    });

    it.each(PAYLOADS)('refuses %j as a name', async (payload) => {
      const requests: Record<string, unknown>[] = [
        { oper: { and: [`${payload}|=|1`] } },
        { oper: { and: [`id|${payload}|1`] } },
        { orderby: [{ [payload]: 'asc' }] },
        { relations: [payload] },
        { oper: { [payload]: { and: ['id|=|1'] } } },
        { aggregate: [{ function: 'sum', column: payload, as: 'x' }] },
        { aggregate: [{ function: payload, column: 'id', as: 'x' }] },
        { aggregate: [{ function: 'count', column: 'id', as: payload }] },
        { with_aggregates: [{ relation: payload, function: 'count', column: '*', as: 'x' }] },
      ];
      for (const query of requests) {
        const { status, text } = await client.get(PRODUCTS, query);
        expect([JSON.stringify(query), status]).toEqual([JSON.stringify(query), 400]);
        // The message may repeat the name it refuses, never a statement or the driver's complaint.
        expect(text).not.toMatch(/SELECT .* FROM (?!users --)|syntax/);
      }
      expect(await seededProducts()).toBe(12);
    });

    it.each(PAYLOADS)('reads %j as an ascending direction', async (payload) => {
      const answer = await client.get(PRODUCTS, { orderby: [{ id: payload }], select: ['id'] });
      expect(answer.body.data.map((row) => row['id'])).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10]);
    });

    it('binds the segments of a JSON path', async () => {
      const { status } = await client.get(PRODUCTS, { oper: { and: [`metadata->x' OR '1'='1|=|1`] } });
      expect([200, 400]).toContain(status);
      expect(await seededProducts()).toBe(12);
    });

    it('binds ids', async () => {
      for (const id of ["1' OR '1'='1", '1 OR 1=1', '1;DROP TABLE tags']) {
        const answer = await client.request('DELETE', `/admin/catalog/tags/${encodeURIComponent(id)}`);
        expect(answer.status).toBe(422);
      }
      expect(await Tags.count()).toBe(5);
    });
  });

  it('writes no column the request may not set', async () => {
    const { body } = await client.request('POST', PRODUCTS, {
      body: { id: 99, sku: 'X-1', name: 'X', price: 1, deleted_at: '2020-01-01', created_at: '1999-01-01', evil: 1 },
    });
    const created = body as unknown as { model: { id: number } };
    expect(created.model.id).toBe(13);
    const row = await Products.findByPk(13);
    expect(row?.get('deletedAt')).toBeNull();
    expect(new Date(row?.get('createdAt') as string).getFullYear()).toBeGreaterThan(2024);
  });

  it('never shows or uses a hidden column', async () => {
    for (const query of [
      { oper: { and: ['password|like|$2y%'] } },
      { orderby: [{ password: 'asc' }] },
      { attr: { password: 'x' } },
      { aggregate: [{ function: 'max', column: 'password', as: 'p' }] },
    ]) {
      expect((await client.get(USERS, query)).status).toBe(400);
    }
    expect((await client.get(PRODUCTS, { oper: { reviews: { and: [], user: { and: ['password|like|$2%'] } } } })).status).toBe(400);
    for (const query of [{}, { select: ['id', 'password'] }, { relations: ['reviews'] }]) {
      expect((await client.get(USERS, query)).text).not.toMatch(/password|\$2y\$/);
    }
    const nested = await client.get('/admin/catalog/reviews', { relations: ['user:id,password'] });
    expect(nested.text).not.toMatch(/password|\$2y\$/);
  });

  it('keeps the records of another parent out of reach', async () => {
    const foreign = await Reviews.findOne({ where: { productId: 2 } });
    const path = `${PRODUCTS}/1/reviews/${foreign?.id}`;
    expect((await client.get(path)).status).toBe(404);
    expect((await client.request('PUT', path, { body: { comment: 'stolen' } })).status).toBe(404);
    expect((await client.request('DELETE', path)).status).toBe(404);
    const bulk = await client.request('PUT', `${PRODUCTS}/1/reviews/bulk`, {
      body: { reviews: [{ id: foreign?.id, comment: 'stolen' }] },
    });
    expect(bulk.body).toMatchObject({ success: false });
    // `or` in a filter cannot widen the parent's scope.
    const list = await client.get(`${PRODUCTS}/1/reviews`, { oper: { or: ['id > 0', 'product_id = 2'] } });
    expect(new Set(list.body.data.map((row) => row['product_id']))).toEqual(new Set([1]));
    expect((await Reviews.findByPk(foreign?.id))?.comment).toBe(foreign?.comment);
  });

  it('does not move a record to another parent', async () => {
    const [review] = await Reviews.findAll({ where: { productId: 1 } });
    const { status } = await client.request('PUT', `/admin/catalog/categories/1/categories/2`, { body: { parent_id: 5 } });
    expect(status).toBeLessThan(500);
    expect((await client.get('/admin/catalog/categories/2')).body).toMatchObject({ parent_id: 1 });
    expect(review?.productId).toBe(1);
  });

  it('is not fooled by prototype keys', async () => {
    const polluted = '{"name":"proto","__proto__":{"polluted":true},"constructor":{"prototype":{"polluted":true}}}';
    await client.request('POST', '/admin/catalog/tags', { rawBody: polluted });
    expect(({} as Record<string, unknown>)['polluted']).toBeUndefined();
    for (const name of ['__proto__', 'constructor', 'toString', 'hasOwnProperty']) {
      expect((await client.get(PRODUCTS, { relations: [name] })).status).toBe(400);
      expect((await client.get(PRODUCTS, { oper: { and: [`${name}|=|1`] } })).status).toBe(400);
      expect((await client.get(`${PRODUCTS}/1/${name}`)).status).toBeLessThan(500);
    }
  });

  it('bounds the size of a request', async () => {
    const conditions = Array.from({ length: 101 }, (_value, index) => `id|=|${index}`);
    expect((await client.get(PRODUCTS, { oper: { or: conditions } })).status).toBe(400);
    let deep: Record<string, unknown> = { and: ['id|=|1'] };
    for (let level = 0; level < 8; level += 1) deep = { and: [deep] };
    expect((await client.get(PRODUCTS, { oper: deep })).status).toBe(400);
  });

  it('tells nothing about the database when a statement fails', async () => {
    const { status, text } = await client.request('POST', USERS, {
      body: { name: 'x'.repeat(5), email: 'new@example.test', password: 'secret-value', is_active: 'maybe' },
    });
    expect(status).toBeGreaterThanOrEqual(400);
    const failure = await client.request('POST', PRODUCTS, { body: { sku: 'E-1', name: 'E', price: 'not-a-price' } });
    expect(failure.status).toBe(422);
    for (const answer of [text, failure.text]) expect(answer).not.toMatch(/INSERT|SELECT|sequelize|node_modules|secret-value|not-a-price/i);
    expect(await Users.unscoped().count()).toBe(4);
  });
});
