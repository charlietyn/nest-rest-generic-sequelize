import type { ModelRef } from '../../src/index.js';
import type { ModelRules } from './laravel-rules.js';
import { AuditNotes, Categories, ProductPrices, Products, Reviews, Skills, Tags, Users } from './models.js';

// Rules of the contract's domain, as the generated Laravel application declares them.

function simple(ref: ModelRef, key: string, fields: Readonly<Record<string, [number, 'unique' | null]>>): ModelRules {
  const attributes = Object.entries(fields);
  return {
    create: ({ laravel }) =>
      Object.fromEntries(
        attributes.map(([name, [max, unique]]) => [
          name,
          [...(unique ? [laravel.required] : []), laravel.max(max), ...(unique ? [laravel.unique(ref, name)] : [])],
        ]),
      ),
    update: ({ id, laravel }) => ({
      id: [laravel.required],
      ...Object.fromEntries(
        attributes.map(([name, [max, unique]]) => [
          name,
          [laravel.max(max), ...(unique ? [laravel.unique(ref, name, { ignore: id })] : [])],
        ]),
      ),
    }),
    bulk_update: ({ laravel }) => ({ [key]: [laravel.required, laravel.array], [`${key}.*.id`]: [laravel.required, laravel.exists(ref)] }),
    bulk_delete: ({ laravel, database }) => ({
      [key]: [laravel.required, laravel.array, database.idsExist({ model: ref })],
    }),
  };
}

const productFields = (laravel: Parameters<ModelRules[string]>[0]['laravel'], prefix = '') => ({
  [`${prefix}category_id`]: [laravel.exists(Categories)],
  [`${prefix}sku`]: [laravel.max(20)],
  [`${prefix}name`]: [laravel.max(100)],
  [`${prefix}price`]: [],
  [`${prefix}is_active`]: [laravel.boolean],
  [`${prefix}status`]: [laravel.max(20)],
  [`${prefix}released_on`]: [laravel.date],
  [`${prefix}available_at`]: [laravel.date],
  [`${prefix}internal_code`]: [laravel.max(40)],
});

/** Rules of the reviews of one parent. */
const reviewRules: ModelRules = {
  'reviews.create': ({ parentId, laravel }) => ({
    user_id: [laravel.exists(Users), laravel.unique(Reviews, 'user_id', { where: { product_id: parentId } })],
    rating: [laravel.required],
  }),
  'reviews.bulk_create': ({ parentId, laravel, database }) => ({
    reviews: [laravel.required, laravel.array],
    'reviews.*.user_id': [
      laravel.exists(Users),
      database.uniqueCompositeInArray({
        model: Reviews,
        column: 'user_id',
        arrayKey: 'reviews',
        conditions: { product_id: Number(parentId) },
      }),
    ],
    'reviews.*.rating': [laravel.required],
  }),
  'reviews.update': ({ id, parentId, laravel }) => ({
    user_id: [laravel.unique(Reviews, 'user_id', { ignore: id, where: { product_id: parentId } })],
  }),
  'reviews.bulk_update': ({ laravel }) => ({
    reviews: [laravel.required, laravel.array],
    'reviews.*.id': [laravel.required, laravel.exists(Reviews)],
  }),
  'reviews.delete': ({ id, laravel }) => ({ id: [laravel.exists(Reviews, id)] }),
  'reviews.bulk_delete': ({ laravel, database }) => ({
    reviews: [laravel.required, laravel.array, database.idsExist({ model: Reviews })],
  }),
};

export const catalogRules = new Map<ModelRef, ModelRules>([
  [
    Products,
    {
      ...reviewRules,
      'product_prices.update': ({ laravel }) => ({ product_id: [laravel.required] }),
      'product_prices.delete': ({ laravel }) => ({ product_id: [laravel.required] }),
      'tags.attach': ({ laravel }) => ({
        tag_id: [laravel.required, laravel.exists(Tags)],
        position: [laravel.integer],
        is_primary: [laravel.boolean],
      }),
      create: ({ laravel }) => ({
        ...productFields(laravel),
        sku: [laravel.required, laravel.max(20), laravel.unique(Products, 'sku', { active: true })],
        name: [laravel.required, laravel.max(100)],
        price: [laravel.required],
      }),
      bulk_create: ({ laravel, database }) => ({
        products: [laravel.required, laravel.array],
        ...productFields(laravel, 'products.*.'),
        'products.*.sku': [
          laravel.required,
          laravel.max(20),
          database.uniqueCompositeInArray({ model: Products, column: 'sku', arrayKey: 'products', excludeTrashed: true }),
        ],
        'products.*.name': [laravel.required, laravel.max(100)],
        'products.*.price': [laravel.required],
      }),
      update: ({ id, laravel }) => ({
        id: [laravel.required],
        ...productFields(laravel),
        sku: [laravel.max(20), laravel.unique(Products, 'sku', { ignore: id, active: true })],
      }),
      bulk_update: ({ laravel, database }) => ({
        products: [laravel.required, laravel.array],
        'products.*.id': [laravel.required, laravel.exists(Products)],
        ...productFields(laravel, 'products.*.'),
        'products.*.sku': [
          laravel.max(20),
          database.uniqueCompositeInArray({
            model: Products,
            column: 'sku',
            arrayKey: 'products',
            ignoreField: 'id',
            excludeTrashed: true,
          }),
        ],
      }),
      bulk_delete: ({ laravel, database }) => ({
        products: [laravel.required, laravel.array, database.idsExistNotDeleted({ model: Products })],
      }),
    },
  ],
  [
    Categories,
    {
      'categories.create': ({ parentId, laravel }) => ({
        name: [laravel.required, laravel.max(60)],
        slug: [laravel.required, laravel.unique(Categories, 'slug', { where: { parent_id: parentId } })],
      }),
      create: ({ data, laravel }) => ({
        parent_id: [laravel.exists(Categories)],
        name: [laravel.required, laravel.max(60)],
        slug: [
          laravel.required,
          laravel.max(60),
          laravel.unique(Categories, 'slug', { where: { parent_id: data['parent_id'] } }),
        ],
      }),
      update: ({ id, data, laravel }) => ({
        id: [laravel.required],
        parent_id: [laravel.exists(Categories)],
        slug: [laravel.max(60), laravel.unique(Categories, 'slug', { ignore: id, where: { parent_id: data['parent_id'] } })],
      }),
    },
  ],
  [Tags, simple(Tags, 'tags', { name: [40, 'unique'], color: [20, null] })],
  [
    Users,
    {
      'skills.create': ({ laravel }) => ({
        name: [laravel.required, laravel.max(60), laravel.unique(Skills, 'name')],
      }),
      'skills.bulk_create': ({ laravel, database }) => ({
        skills: [laravel.required, laravel.array],
        'skills.*.name': [
          laravel.required,
          database.uniqueCompositeInArray({ model: Skills, column: 'name', arrayKey: 'skills' }),
        ],
      }),
      'skills.update': ({ id, laravel }) => ({ name: [laravel.unique(Skills, 'name', { ignore: id })] }),
      'skills.bulk_delete': ({ laravel }) => ({ skills: [laravel.required, laravel.array] }),
      create: ({ laravel }) => ({
        name: [laravel.required, laravel.max(80)],
        email: [laravel.required, laravel.max(120), laravel.unique(Users, 'email')],
        password: [laravel.required, laravel.max(255)],
        is_active: [laravel.boolean],
      }),
    },
  ],
  [
    ProductPrices,
    {
      create: ({ laravel }) => ({
        product_id: [laravel.required, laravel.exists(Products)],
        currency: [laravel.required, laravel.max(3)],
        amount: [laravel.required],
      }),
    },
  ],
  [
    AuditNotes,
    {
      create: ({ laravel }) => ({
        code: [laravel.required, laravel.max(30), laravel.unique(AuditNotes, 'code')],
        message: [laravel.required, laravel.max(200)],
      }),
    },
  ],
]);
