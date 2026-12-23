import { Sequelize } from 'sequelize-typescript';
import { BaseService, DEFAULT_CONFIG } from '../src/index.js';
import type { ReadParams, Row } from '../src/index.js';
import { Category } from '../src/example/category.model.js';
import { Product } from '../src/example/product.model.js';

// The service without Nest. The scenarios are those of version 1.0; what changed with the contract:
// answers hold plain rows instead of Sequelize instances, and `update` takes the id first.

class ProductSvc extends BaseService<Product> {}
class CategorySvc extends BaseService<Category> {}

describe('BaseService without the module', () => {
  let sequelize: Sequelize;
  let products: ProductSvc;
  let categories: CategorySvc;

  beforeEach(async () => {
    sequelize = new Sequelize({ dialect: 'sqlite', storage: ':memory:', logging: false, models: [Product, Category] });
    await sequelize.sync({ force: true });
    // A configuration object of its own: services built with the same one share the metadata.
    const config = { ...DEFAULT_CONFIG };
    products = new ProductSvc(Product, config);
    categories = new CategorySvc(Category, config);
    await Category.bulkCreate([
      { name: 'Electronics', parent_id: null },
      { name: 'Phones', parent_id: 1 },
      { name: 'Laptops', parent_id: 1 },
    ] as never[]);
    await Product.bulkCreate([
      { name: 'iPhone', price: 999, status: 'active', category_id: 2 },
      { name: 'Pixel', price: 799, status: 'active', category_id: 2 },
      { name: 'Cheap Phone', price: 49, status: 'inactive', category_id: 2 },
    ] as never[]);
  });

  afterEach(() => sequelize.close());

  const names = async (params: ReadParams): Promise<unknown[]> =>
    ((await products.list(params))['data'] as Row[]).map((row) => row['name']);

  it('filters, also by a relation', async () => {
    expect((await names({ oper: { and: ['price|>=|500'] } })).sort()).toEqual(['Pixel', 'iPhone']);
    expect(await names({ oper: { or: ['name|=|iPhone', 'name|=|Pixel'] } })).toHaveLength(2);
    expect(await names({ oper: { and: ['status|in|active'] } })).toHaveLength(2);
    expect(await names({ oper: { category: { and: ['name|=|Phones'] } }, relations: ['category'] })).toHaveLength(3);
    expect(await names({ oper: { category: { and: ['name|=|Laptops'] } } })).toEqual([]);
  });

  it('orders and paginates', async () => {
    expect(await names({ orderby: [{ price: 'desc' }] })).toEqual(['iPhone', 'Pixel', 'Cheap Phone']);
    expect(await products.list({ pagination: { page: 1, pageSize: 2 } })).toMatchObject({
      data: [{ id: 1 }, { id: 2 }],
      total: 3,
      last_page: 2,
    });
  });

  it('creates one record or the list under the model key', async () => {
    expect(await products.create({ name: 'Watch', price: 399 })).toMatchObject({
      success: true,
      model: { id: 4, price: '399.00' },
    });
    // The list was answered under `models` in 1.0; the contract numbers it.
    expect(await products.create({ product: [{ name: 'A', price: 1 }, { name: 'B', price: 2 }] })).toMatchObject({
      success: true,
      0: { model: { id: 5, name: 'A' } },
      1: { model: { id: 6, name: 'B' } },
    });
  });

  it('updates and destroys by id', async () => {
    expect((await products.update(1, { price: 20 })).model).toMatchObject({ id: 1, price: '20.00', name: 'iPhone' });
    expect(await products.destroy(1)).toMatchObject({ success: true });
    await expect(products.show(1)).rejects.toMatchObject({ status: 404 });
    expect(await products.destroyMany([2, 3])).toMatchObject({ success: true });
    expect(await Product.count()).toBe(0);
  });

  // Version 1.0 saved the records it found; the contract saves all or none.
  it('undoes a bulk update that names a missing record', async () => {
    const items = [
      { id: 1, name: 'iPhone Pro' },
      { id: 999_999, name: 'ghost' },
    ];
    await expect(products.updateMany(items)).rejects.toMatchObject({ status: 404 });
    expect((await Product.findByPk(1))?.name).toBe('iPhone');
  });

  it('builds a tree with its descendants', async () => {
    const { data } = await categories.list({
      hierarchy: { filter_mode: 'with_descendants', children_key: 'children' },
      oper: { and: ['name|=|Electronics'] },
    });
    expect(data).toMatchObject([{ name: 'Electronics', children: [{ name: 'Phones' }, { name: 'Laptops' }] }]);
  });

  /* eslint-disable @typescript-eslint/no-deprecated */
  it('keeps the old method names as aliases', async () => {
    expect(await products.list_all()).toEqual(await products.list());
    expect(await products.listAll()).toEqual(await products.list());
    expect(await products.get_one()).toEqual(await products.getOne());
    expect(await products.update_multiple([{ id: 1, name: 'x' }])).toMatchObject({ success: true });
    expect(await products.updateMultiple([{ id: 1, name: 'y' }])).toMatchObject({ success: true });
    expect(await products.destroybyid([1])).toMatchObject({ success: true });
    expect(await products.destroyById([2])).toMatchObject({ success: true });
  });

  /* eslint-enable @typescript-eslint/no-deprecated */

  it('exposes the Sequelize model', () => {
    expect(products.sequelizeModel).toBe(Product);
    expect(products.model.name).toBe('Product');
  });
});
