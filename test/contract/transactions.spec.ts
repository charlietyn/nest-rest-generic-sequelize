import { startClient } from './client.js';
import type { Client } from './client.js';
import { testDialect } from './database.js';
import { AuditNotes, Products, ProductTags, Skills, Tags } from './models.js';

// All or nothing, on the connection of the model, and the cache only after the commit.

let client: Client;
beforeAll(async () => {
  client = await startClient('transactions', { config: { cache: { enabled: true } } });
}, 60_000);
afterAll(() => client.close());
beforeEach(() => client.reset());

const TAGS = '/admin/catalog/tags';
const names = async (): Promise<unknown[]> => (await client.get(TAGS)).body.data.map((row) => row['name']);

describe(`transactions on ${testDialect()}`, () => {
  it('undoes a bulk create whose last record fails', async () => {
    const before = await names();
    const { status } = await client.request('POST', TAGS, { body: { tags: [{ name: 'one' }, { name: 'two' }, { name: 'one' }] } });
    expect(status).toBe(409);
    expect(await Tags.count()).toBe(5);
    expect(await names()).toEqual(before);
  });

  it('undoes a bulk update whose last record does not exist', async () => {
    const { status } = await client.request('POST', '/admin/rgc/cached/tags/bulk-update', {
      body: { tags: [{ id: 1, name: 'renamed' }, { id: 999, name: 'ghost' }] },
    });
    expect(status).toBeGreaterThanOrEqual(400);
    expect((await Tags.findByPk(1))?.name).toBe('new');
  });

  it('undoes a sync that names an unknown record', async () => {
    const before = await ProductTags.count({ where: { productId: 1 } });
    const { status } = await client.request('POST', '/admin/rgc/products/1/tags/sync', {
      body: { tags: [{ tag_id: 4 }, { tag_id: 999 }] },
    });
    expect(status).toBe(422);
    expect(await ProductTags.count({ where: { productId: 1 } })).toBe(before);
  });

  it('undoes the related record when its link fails', async () => {
    const service = client.runtime.sequelize;
    const relation = service.metadata.describe(Products).relations['tags'];
    if (!relation) throw new Error('No tags.');
    const skills = await Skills.count();
    await expect(
      service.transactions.run('default', async (tx) => {
        await service.writes.insert(service.metadata.describe(Skills), { name: 'Rust' }, tx);
        await service.pivots.attach(relation, 999, [{ id: 1, values: {} }], tx);
      }),
    ).rejects.toThrow();
    expect(await Skills.count()).toBe(skills);
  });

  it('writes the second connection in its own transaction', async () => {
    client.database.statements.length = 0;
    const body = { audit_notes: [{ code: 'T-1', message: 'a' }, { code: 'T-1', message: 'b' }] };
    const { status } = await client.request('POST', '/admin/catalog/audit-notes', { body: [body.audit_notes[0], body.audit_notes[1]] });
    expect(status).toBe(409);
    expect(await AuditNotes.count()).toBe(4);
    const note = await client.request('POST', '/admin/catalog/audit-notes', { body: { code: 'T-2', message: 'c' } });
    expect(note.status).toBe(200);
    expect(await AuditNotes.count()).toBe(5);
  });

  it('refuses a transaction of another connection', async () => {
    const { sequelize } = client.runtime;
    const notes = sequelize.metadata.describe(AuditNotes);
    await expect(
      sequelize.transactions.run('default', (tx) => sequelize.writes.insert(notes, { code: 'Z', message: 'z' }, tx)),
    ).rejects.toThrow(/cannot be used on 'aux'/);
    await expect(
      sequelize.transactions.run('default', (tx) => sequelize.transactions.run('aux', () => Promise.resolve(), tx)),
    ).rejects.toThrow(/cannot be used on 'aux'/);
  });

  it('joins the open transaction and runs callbacks once, after the outer commit', async () => {
    const { transactions } = client.runtime.sequelize;
    const events: string[] = [];
    await transactions.run('default', async (outer) => {
      await transactions.run(
        'default',
        (inner) => {
          expect(inner.native).toBe(outer.native);
          inner.afterCommit(() => void events.push('committed'));
          return Promise.resolve();
        },
        outer,
      );
      events.push('inner done');
    });
    expect(events).toEqual(['inner done', 'committed']);
    await transactions
      .run('default', (tx) => {
        tx.afterCommit(() => void events.push('never'));
        return Promise.reject(new Error('undo'));
      })
      .catch(() => undefined);
    expect(events).toEqual(['inner done', 'committed']);
  });

  it('serves cached lists until a write commits', async () => {
    const before = await names();
    client.database.statements.length = 0;
    expect(await names()).toEqual(before);
    expect(client.database.statements).toEqual([]);
    // A change made outside the library is not seen: the answer comes from the cache.
    await Tags.update({ name: 'behind' }, { where: { id: 2 } });
    expect(await names()).toEqual(before);
    await client.request('PUT', `${TAGS}/1`, { body: { id: 1, name: 'changed' } });
    expect(await names()).toEqual(expect.arrayContaining(['changed', 'behind']));
  });

  it('keeps the cache of a write that was undone', async () => {
    const before = await names();
    await client.request('POST', TAGS, { body: [{ name: 'x' }, { name: 'x' }] });
    client.database.statements.length = 0;
    expect(await names()).toEqual(before);
    expect(client.database.statements).toEqual([]);
  });
});
