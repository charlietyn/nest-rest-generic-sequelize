import { Note, openShop, Product, ProductTag, Tag } from './support/shop.js';
import type { Shop } from './support/shop.js';

// Relations configured with the maps of a controller, over HTTP. Version 1.0 tested the same rules
// on RelationManager, whose work the core does now.

let shop: Shop;
beforeEach(async () => {
  shop = await openShop();
});
afterEach(() => shop.close());

const names = async (path: string, query?: Record<string, unknown>): Promise<unknown[]> =>
  (await shop.list(path, query)).map((row) => row['name'] ?? row['text']);

describe('one to many', () => {
  it('lists the rows of the parent and filters them', async () => {
    expect(await names('/categories/1/products')).toEqual(['iPhone', 'Pixel']);
    expect(await names('/categories/1/products', { oper: { and: ['price >= 900'] } })).toEqual(['iPhone']);
  });

  it('creates rows with the key of the parent, whatever the body says', async () => {
    await shop.request('POST', '/categories/1/products', { name: 'One', price: 1, category_id: 2 });
    await shop.request('POST', '/categories/1/products/bulk', { products: [{ name: 'Two', price: 2 }] });
    expect(await names('/categories/1/products')).toEqual(['iPhone', 'Pixel', 'One', 'Two']);
  });

  it('does not update or delete a row of another parent', async () => {
    const update = await shop.request('PUT', '/categories/1/products/bulk', {
      products: [
        { id: 1, name: 'iPhone Pro' },
        { id: 3, name: 'stolen' },
      ],
    });
    expect(update.body['success']).toBe(false);
    expect(JSON.stringify(update.body['error'])).toContain('3');
    expect((await Product.findByPk(3))?.name).toBe('MacBook');
    const removal = await shop.request('DELETE', '/categories/1/products/bulk', { ids: [2, 3] });
    expect(removal.body['success']).toBe(false);
    expect(await Product.findByPk(2)).toBeNull();
    expect(await Product.findByPk(3)).not.toBeNull();
  });

  it('works when the related model lives on another connection', async () => {
    expect(await names('/categories/1/notes')).toEqual(['first']);
    const { status } = await shop.request('POST', '/categories/1/notes', { text: 'third' });
    expect(status).toBe(201);
    expect(await Note.count({ where: { category_id: 1 } })).toBe(2);
  });
});

describe('many to many', () => {
  const TAGS = '/tagged-products/1/tags';
  const linked = async (): Promise<unknown[]> => (await shop.list(TAGS)).map((row) => row['id']);

  it('attaches, synchronises and detaches, and keeps the related rows', async () => {
    await shop.request('POST', `${TAGS}/attach`, { tag_id: 1, note: 'keep', unknown: 'dropped' });
    await shop.request('POST', `${TAGS}/attach/bulk`, { tags: [{ tag_id: 2 }, { tag_id: 3 }] });
    expect(await linked()).toEqual([1, 2, 3]);
    expect((await ProductTag.findOne({ where: { product_id: 1, tag_id: 1 } }))?.note).toBe('keep');
    await shop.request('POST', `${TAGS}/sync`, { tags: [{ tag_id: 1 }, { tag_id: 2 }] });
    expect(await linked()).toEqual([1, 2]);
    // Not deleted twice: the first link keeps its data through the synchronisation.
    expect((await ProductTag.findOne({ where: { product_id: 1, tag_id: 1 } }))?.note).toBe('keep');
    await shop.request('DELETE', `${TAGS}/1`);
    expect(await linked()).toEqual([2]);
    expect(await Tag.count()).toBe(3);
  });

  it('changes only the rows linked to the parent', async () => {
    await ProductTag.bulkCreate([
      { product_id: 1, tag_id: 1 },
      { product_id: 3, tag_id: 2 },
    ] as never[]);
    const update = await shop.request('PUT', `${TAGS}/bulk`, {
      tags: [
        { id: 1, name: 'renamed' },
        { id: 2, name: 'stolen' },
      ],
    });
    expect(update.body['success']).toBe(false);
    expect((await Tag.findByPk(1))?.name).toBe('renamed');
    expect((await Tag.findByPk(2))?.name).toBe('sale');
    await shop.request('DELETE', `${TAGS}/bulk`, { ids: [1, 2] });
    expect(await ProductTag.count({ where: { product_id: 3, tag_id: 2 } })).toBe(1);
    expect(await ProductTag.count({ where: { product_id: 1 } })).toBe(0);
  });
});

it('serves no relation the controller does not configure', async () => {
  for (const path of ['/products/1/category', '/categories/1/children']) {
    expect((await shop.request('GET', path)).status).toBe(400);
  }
});
