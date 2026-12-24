import { Model } from 'sequelize-typescript';
import type { AggregatePermissions, ModelRef } from '../core/metadata.js';
import type { ModelOptions } from '../core/model-options.js';

/**
 * Base model with the static conventions of the PHP `BaseModel`. `@RestModel` declares the same
 * things; where both do, the decorator wins, except for hidden columns, which add up.
 */
export abstract class BaseModel extends Model {
  /** Key of the model in bulk bodies. Default: the class name. */
  static readonly MODEL: string = '';
  /** Associations a client may load, filter and sort by. Empty: none. */
  static readonly RELATIONS: readonly string[] = [];
  /** Column that points to the parent record of a tree. */
  static readonly HIERARCHY_FIELD_ID: string | null = null;
  /** Models whose cached reads a write to this one makes stale. */
  static readonly CACHE_INVALIDATES: readonly ModelRef[] = [];
  /** Column that identifies the record on update instead of the primary key. */
  static readonly FIELD_KEY_UPDATE: string | null = null;
  /** Role → columns only that role may write. Others have them dropped, unless `fieldWriteMode` says otherwise. */
  static readonly FIELDS_BY_ROLE: Readonly<Record<string, readonly string[]>> = {};
  /** Columns never returned, filtered, sorted or aggregated by. */
  static readonly HIDDEN: readonly string[] = [];
  /** Column (or `*`) → aggregate functions a client may request. */
  static readonly AGGREGATES: Readonly<Record<string, readonly string[]>> = {};
}

/** Read a static convention member off any model class, with a fallback. */
export function getStatic<T>(model: object, key: string, fallback: T): T {
  const value = (model as Record<string, unknown>)[key];
  return (value === undefined || value === null ? fallback : value) as T;
}

export function getDeclaredRelations(model: object): string[] {
  return [...getStatic<readonly string[]>(model, 'RELATIONS', [])];
}

/** The conventions of a model class as options of the core. */
export function conventionOptions(model: object): ModelOptions {
  const text = (key: string): string => getStatic(model, key, '');
  const relations = getStatic<readonly string[] | null>(model, 'RELATIONS', null);
  return {
    ...(text('MODEL') ? { model: text('MODEL') } : {}),
    ...(relations ? { relations } : {}),
    ...(text('HIERARCHY_FIELD_ID') ? { hierarchy: text('HIERARCHY_FIELD_ID') } : {}),
    ...(text('FIELD_KEY_UPDATE') ? { fieldKeyUpdate: text('FIELD_KEY_UPDATE') } : {}),
    hidden: getStatic<readonly string[]>(model, 'HIDDEN', []),
    cacheInvalidates: getStatic<readonly ModelRef[]>(model, 'CACHE_INVALIDATES', []),
    fieldsByRole: getStatic<Record<string, readonly string[]>>(model, 'FIELDS_BY_ROLE', {}),
    aggregates: getStatic<AggregatePermissions>(model, 'AGGREGATES', {}),
  };
}
