import type { RelationEndpointOptions, RelationEndpoints } from '../core/relation-service.js';
import { CoreConfigurationError } from '../core/errors.js';
import type { ModelDefinition } from '../core/metadata.js';
import type { RelationOptions } from '../core/model-options.js';
import type { SequelizeMetadata } from '../adapter/metadata.js';
import { columnOf } from '../adapter/metadata.js';
import type { SequelizeModel } from '../adapter/registry.js';
import type { SequelizeAdapter } from '../adapter/sequelize-adapter.js';

/** What the routes of a relation accept. `relation` is the key it is configured under. */
export type RelationMutationConfig = Omit<RelationEndpointOptions, 'relation'>;

interface RelationConfig {
  /** Association of the parent model, when its name is not the route's. */
  relationship?: string;
  relatedModel: SequelizeModel;
  parentModel: SequelizeModel;
  mutation?: RelationMutationConfig;
}

/** One-to-many relation, as the PHP `$oneToManyConfig`. */
export interface OneToManyConfig extends RelationConfig {
  /** Foreign key column of the related model. */
  foreignKey: string;
  /** Column of the parent it points to. Default: the primary key. */
  localKey?: string;
}

/** Many-to-many relation, as the PHP `$manyToManyConfig`. */
export interface ManyToManyConfig extends RelationConfig {
  pivotModel: SequelizeModel;
  /** Pivot column of the parent. */
  parentKey: string;
  /** Pivot column of the related model. */
  relatedKey: string;
}

export type OneToManyConfigMap = Readonly<Record<string, OneToManyConfig>>;
export type ManyToManyConfigMap = Readonly<Record<string, ManyToManyConfig>>;

export interface RelationConfigs {
  oneToMany?: OneToManyConfigMap | undefined;
  manyToMany?: ManyToManyConfigMap | undefined;
}

/**
 * Turns the relation maps of a controller into endpoints of the core. A relation the model has no
 * association for is declared from its keys; that opens its routes only, it does not let clients
 * load it or filter by it.
 */
export function relationEndpoints(
  adapter: SequelizeAdapter,
  model: SequelizeModel,
  { oneToMany = {}, manyToMany = {} }: RelationConfigs,
): RelationEndpoints {
  const endpoints: Record<string, RelationEndpointOptions> = {};
  const add = (name: string, config: RelationConfig, options: RelationOptions): void => {
    endpoints[name] = { ...config.mutation, relation: relationName(adapter.metadata, model, name, config, options) };
  };
  for (const [name, config] of Object.entries(oneToMany)) add(name, config, hasMany(model, config));
  for (const [name, config] of Object.entries(manyToMany)) add(name, config, belongsToMany(adapter, model, config));
  return endpoints;
}

function hasMany(model: SequelizeModel, config: OneToManyConfig): RelationOptions {
  return {
    kind: 'hasMany',
    target: () => config.relatedModel,
    localKey: columnOf(model, config.localKey ?? primaryKey(model)),
    foreignKey: columnOf(config.relatedModel, config.foreignKey),
  };
}

function belongsToMany(adapter: SequelizeAdapter, model: SequelizeModel, config: ManyToManyConfig): RelationOptions {
  return {
    kind: 'belongsToMany',
    target: () => config.relatedModel,
    localKey: columnOf(model, primaryKey(model)),
    foreignKey: columnOf(config.relatedModel, primaryKey(config.relatedModel)),
    pivot: adapter.metadata.pivot(config.pivotModel, config.parentKey, config.relatedKey),
  };
}

/** The association that already describes the relation, or the name it is declared under. */
function relationName(
  metadata: SequelizeMetadata,
  model: SequelizeModel,
  name: string,
  { relationship = name }: RelationConfig,
  options: RelationOptions,
): string {
  const definition = metadata.describe(model);
  const existing = [relationship, name].find((candidate) => Object.hasOwn(definition.relations, candidate));
  if (existing === undefined) {
    metadata.declareRelation(model, name, options);
    return name;
  }
  assertSame(definition, existing, options);
  return existing;
}

/** Two descriptions of one relation that differ would send writes to other rows than reads. */
function assertSame(model: ModelDefinition, name: string, options: RelationOptions): void {
  const relation = model.relations[name];
  const same =
    relation?.localKey === options.localKey &&
    relation.foreignKey === options.foreignKey &&
    relation.pivot?.table === options.pivot?.table &&
    relation.pivot?.parentKey === options.pivot?.parentKey &&
    relation.pivot?.relatedKey === options.pivot?.relatedKey;
  if (!same) {
    throw new CoreConfigurationError(
      `Relation '${name}' of ${model.name}: the controller's keys are not those of the model's association.`,
    );
  }
}

function primaryKey(model: SequelizeModel): string {
  const [attribute] = model.primaryKeyAttributes;
  if (attribute === undefined) throw new CoreConfigurationError(`Model ${model.name} has no primary key.`);
  return attribute;
}
