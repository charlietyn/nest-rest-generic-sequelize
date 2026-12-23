import {
  BelongsTo,
  BelongsToMany,
  Column,
  DataType,
  ForeignKey,
  HasMany,
  PrimaryKey,
  Table,
} from 'sequelize-typescript';
import { BaseModel, RestModel, RestPivot } from '../../src/index.js';
import type { AggregateFunction, AggregatePermissions } from '../../src/index.js';

// The domain of the contract (fixtures/schema.sql) as an application declares it. Properties are in
// camelCase on purpose: clients must only ever see the columns' names.

const NUMERIC: readonly AggregateFunction[] = ['count', 'min', 'max', 'sum', 'avg'];
const ORDERED: readonly AggregateFunction[] = ['count', 'min', 'max'];
const TIMESTAMPS = ['createdAt', 'updatedAt'];

/** The generator's policy: totals on quantities, bounds on keys and dates, counts on the rest. */
function aggregates(columns: Readonly<Record<string, readonly AggregateFunction[] | null>>): AggregatePermissions {
  const permissions = Object.entries(columns).map(([name, functions]) => [name, functions ?? ['count']] as const);
  return { '*': ['count'], ...Object.fromEntries(permissions), created_at: ORDERED, updated_at: ORDERED };
}

const laravelName = (model: string): string => `Modules\\Core\\Models\\${model}`;
const table = (tableName: string) => ({ tableName, underscored: true, timestamps: true });
const id = { type: DataType.INTEGER, primaryKey: true, autoIncrement: true };

@RestModel({
  qualifiedName: laravelName('Users'),
  relations: ['userProfiles', 'reviews', 'skills'],
  hidden: TIMESTAMPS,
  defaults: { isActive: true },
  aggregates: aggregates({ id: ORDERED, name: null, email: null, is_active: null }),
})
@Table({ ...table('users'), defaultScope: { attributes: { exclude: ['password'] } } })
export class Users extends BaseModel {
  @Column(id) declare id: number;
  @Column({ type: DataType.STRING(80), allowNull: false }) declare name: string;
  @Column({ type: DataType.STRING(120), allowNull: false }) declare email: string;
  @Column({ type: DataType.STRING, allowNull: false }) declare password: string;
  @Column({ type: DataType.BOOLEAN, allowNull: false }) declare isActive: boolean;
  @HasMany(() => UserProfiles, 'userId') declare userProfiles: UserProfiles[];
  @HasMany(() => Reviews, 'userId') declare reviews: Reviews[];
  @RestPivot({ as: 'user_skills', columns: ['level', 'certified', 'note'] })
  @BelongsToMany(() => Skills, () => UserSkills, 'userId', 'skillId')
  declare skills: Skills[];
}

@RestModel({ qualifiedName: laravelName('UserProfiles'), relations: ['user'], hidden: TIMESTAMPS })
@Table(table('user_profiles'))
export class UserProfiles extends BaseModel {
  @Column(id) declare id: number;
  @ForeignKey(() => Users) @Column({ type: DataType.INTEGER, allowNull: false }) declare userId: number;
  @Column(DataType.TEXT) declare bio: string | null;
  @Column(DataType.DATEONLY) declare birthDate: string | null;
  @Column(DataType.STRING(120)) declare website: string | null;
  @BelongsTo(() => Users, 'userId') declare user: Users;
}

@RestModel({
  qualifiedName: laravelName('Skills'),
  relations: [],
  hidden: TIMESTAMPS,
  aggregates: aggregates({ id: ORDERED, name: null, category: null }),
})
@Table(table('skills'))
export class Skills extends BaseModel {
  @Column(id) declare id: number;
  @Column({ type: DataType.STRING(60), allowNull: false }) declare name: string;
  @Column(DataType.STRING(40)) declare category: string | null;
}

@Table(table('user_skills'))
export class UserSkills extends BaseModel {
  @Column(id) declare id: number;
  @ForeignKey(() => Users) @Column({ type: DataType.INTEGER, allowNull: false }) declare userId: number;
  @ForeignKey(() => Skills) @Column({ type: DataType.INTEGER, allowNull: false }) declare skillId: number;
  @Column({ type: DataType.INTEGER, allowNull: false }) declare level: number;
  @Column({ type: DataType.BOOLEAN, allowNull: false }) declare certified: boolean;
  @Column(DataType.STRING(120)) declare note: string | null;
}

@RestModel({
  qualifiedName: laravelName('Categories'),
  relations: ['parent', 'categories', 'products'],
  hidden: TIMESTAMPS,
  hierarchy: 'parentId',
  aggregates: aggregates({ id: ORDERED, parent_id: ORDERED, name: null, slug: null, position: NUMERIC }),
})
@Table(table('categories'))
export class Categories extends BaseModel {
  @Column(id) declare id: number;
  @ForeignKey(() => Categories) @Column(DataType.INTEGER) declare parentId: number | null;
  @Column({ type: DataType.STRING(60), allowNull: false }) declare name: string;
  @Column({ type: DataType.STRING(60), allowNull: false }) declare slug: string;
  @Column({ type: DataType.INTEGER, allowNull: false }) declare position: number;
  @BelongsTo(() => Categories, 'parentId') declare parent: Categories | null;
  @HasMany(() => Categories, 'parentId') declare categories: Categories[];
  @HasMany(() => Products, 'categoryId') declare products: Products[];
}

@RestModel({
  qualifiedName: laravelName('Products'),
  relations: ['category', 'productPrices', 'reviews', 'tags'],
  hidden: [...TIMESTAMPS, 'deletedAt'],
  defaults: { isActive: true },
  fieldsByRole: { Administrator: ['price', 'internalCode'], Editor: ['stock'] },
  aggregates: aggregates({
    id: ORDERED,
    category_id: ORDERED,
    sku: null,
    name: null,
    description: null,
    price: NUMERIC,
    stock: NUMERIC,
    is_active: null,
    status: null,
    released_on: ORDERED,
    available_at: ORDERED,
    metadata: null,
    internal_code: null,
    deleted_at: ORDERED,
  }),
})
@Table({ ...table('products'), paranoid: true })
export class Products extends BaseModel {
  @Column(id) declare id: number;
  @ForeignKey(() => Categories) @Column(DataType.INTEGER) declare categoryId: number | null;
  @Column({ type: DataType.STRING(20), allowNull: false }) declare sku: string;
  @Column({ type: DataType.STRING(100), allowNull: false }) declare name: string;
  @Column(DataType.TEXT) declare description: string | null;
  @Column({ type: DataType.DECIMAL(12, 2), allowNull: false }) declare price: string;
  @Column({ type: DataType.INTEGER, allowNull: false }) declare stock: number;
  @Column({ type: DataType.BOOLEAN, allowNull: false }) declare isActive: boolean;
  @Column({ type: DataType.STRING(20), allowNull: false }) declare status: string;
  @Column(DataType.DATEONLY) declare releasedOn: string | null;
  @Column(DataType.DATE) declare availableAt: Date | null;
  @Column(DataType.JSON) declare metadata: unknown;
  @Column(DataType.STRING(40)) declare internalCode: string | null;
  @BelongsTo(() => Categories, 'categoryId') declare category: Categories | null;
  @HasMany(() => ProductPrices, 'productId') declare productPrices: ProductPrices[];
  @HasMany(() => Reviews, 'productId') declare reviews: Reviews[];
  @RestPivot({ as: 'product_tags', columns: ['position', 'isPrimary'] })
  @BelongsToMany(() => Tags, () => ProductTags, 'productId', 'tagId')
  declare tags: Tags[];
}

@RestModel({
  qualifiedName: laravelName('ProductPrices'),
  relations: ['product'],
  hidden: TIMESTAMPS,
  aggregates: aggregates({ product_id: ORDERED, currency: null, amount: NUMERIC, valid_from: ORDERED }),
})
@Table(table('product_prices'))
export class ProductPrices extends BaseModel {
  @PrimaryKey @ForeignKey(() => Products) @Column(DataType.INTEGER) declare productId: number;
  @PrimaryKey @Column(DataType.STRING(3)) declare currency: string;
  @Column({ type: DataType.DECIMAL(12, 2), allowNull: false }) declare amount: string;
  @Column(DataType.DATEONLY) declare validFrom: string | null;
  @BelongsTo(() => Products, 'productId') declare product: Products;
}

@RestModel({
  qualifiedName: laravelName('Tags'),
  relations: [],
  hidden: TIMESTAMPS,
  aggregates: aggregates({ id: ORDERED, name: null, color: null }),
})
@Table(table('tags'))
export class Tags extends BaseModel {
  @Column(id) declare id: number;
  @Column({ type: DataType.STRING(40), allowNull: false }) declare name: string;
  @Column(DataType.STRING(20)) declare color: string | null;
}

@Table(table('product_tags'))
export class ProductTags extends BaseModel {
  @PrimaryKey @ForeignKey(() => Products) @Column(DataType.INTEGER) declare productId: number;
  @PrimaryKey @ForeignKey(() => Tags) @Column(DataType.INTEGER) declare tagId: number;
  @Column({ type: DataType.INTEGER, allowNull: false }) declare position: number;
  @Column({ type: DataType.BOOLEAN, allowNull: false }) declare isPrimary: boolean;
}

@RestModel({
  qualifiedName: laravelName('Reviews'),
  relations: ['product', 'user'],
  hidden: TIMESTAMPS,
  aggregates: aggregates({
    id: ORDERED,
    product_id: ORDERED,
    user_id: ORDERED,
    rating: NUMERIC,
    comment: null,
    reviewed_at: ORDERED,
  }),
})
@Table(table('reviews'))
export class Reviews extends BaseModel {
  @Column(id) declare id: number;
  @ForeignKey(() => Products) @Column({ type: DataType.INTEGER, allowNull: false }) declare productId: number;
  @ForeignKey(() => Users) @Column(DataType.INTEGER) declare userId: number | null;
  @Column({ type: DataType.INTEGER, allowNull: false }) declare rating: number;
  @Column(DataType.TEXT) declare comment: string | null;
  @Column(DataType.DATE) declare reviewedAt: Date | null;
  @BelongsTo(() => Products, 'productId') declare product: Products;
  @BelongsTo(() => Users, 'userId') declare user: Users | null;
}

/** Lives on the second connection. */
@RestModel({
  qualifiedName: laravelName('AuditNotes'),
  relations: [],
  hidden: TIMESTAMPS,
  aggregates: aggregates({ severity: NUMERIC }),
})
@Table(table('audit_notes'))
export class AuditNotes extends BaseModel {
  @Column(id) declare id: number;
  @Column(DataType.INTEGER) declare productId: number | null;
  @Column({ type: DataType.STRING(30), allowNull: false }) declare code: string;
  @Column({ type: DataType.STRING(200), allowNull: false }) declare message: string;
  @Column({ type: DataType.INTEGER, allowNull: false }) declare severity: number;
  @Column(DataType.DATEONLY) declare notedOn: string | null;
}

export const MAIN_MODELS = [
  Users,
  UserProfiles,
  Skills,
  UserSkills,
  Categories,
  Products,
  ProductPrices,
  Tags,
  ProductTags,
  Reviews,
];
export const AUX_MODELS = [AuditNotes];
