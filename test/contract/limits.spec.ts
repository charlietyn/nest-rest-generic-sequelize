import { startClient } from './client.js';
import type { Client } from './client.js';
import { testDialect } from './database.js';

// Decision D27: a read has a depth, and may have a number of rows.

const TREE = '/admin/catalog/categories';
const levels = (count: number): string => Array.from({ length: count }, () => 'parent').join('.');

describe(`limits of a read on ${testDialect()}`, () => {
  let client: Client;
  beforeAll(async () => {
    client = await startClient('limits', { config: { filtering: { maxPageSize: 3 } } });
  }, 60_000);
  afterAll(() => client.close());

  const measure = async (path: string, query: Record<string, unknown>) => {
    client.database.statements.length = 0;
    const answer = await client.get(path, query);
    return { answer, reads: client.database.statements.filter((sql) => /\bcategories\b/.test(sql)) };
  };

  it.each([TREE, `${TREE}/3`, `${TREE}/1/categories`])('sends nothing for a sixth level: %s', async (path) => {
    const oper = path === TREE ? { oper: { and: ['id|in|1,2,3'] } } : {};
    const allowed = await measure(path, { ...oper, relations: [levels(5)] });
    expect(allowed.answer.status).toBe(200);
    expect(allowed.reads.length).toBeGreaterThan(0);
    const refused = await measure(path, { ...oper, relations: [levels(6)] });
    expect(refused.answer.status).toBe(400);
    expect(refused.answer.text).toContain('Maximum relation depth (5) exceeded.');
    expect(refused.reads).toEqual([]);
  });

  it('answers 400 over maxPageSize, never part of the rows', async () => {
    const tooWide = await measure(TREE, { pagination: { page: 1, pageSize: 4 } });
    expect(tooWide.answer.status).toBe(400);
    expect(tooWide.reads).toEqual([]);
    for (const query of [{}, { hierarchy: true }]) {
      const { answer } = await measure(TREE, query);
      expect(answer.status).toBe(400);
      expect(answer.text).toContain('Maximum rows (3) exceeded.');
    }
  });

  it('answers a list that fits', async () => {
    const page = await client.get(TREE, { pagination: { page: 1, pageSize: 3 } });
    expect(page.status).toBe(200);
    expect(page.body.data).toHaveLength(3);
    const exact = await client.get(TREE, { oper: { and: ['id|in|1,2,3'] } });
    expect(exact.body.data).toHaveLength(3);
  });
});
