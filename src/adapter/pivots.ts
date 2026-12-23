import type { WhereOptions } from 'sequelize';
import { CoreConfigurationError } from '../core/errors.js';
import type { PivotDefinition, RelationDefinition } from '../core/metadata.js';
import type { Dialect, PivotEntry, PivotLink, PivotPort, TransactionHandle } from '../core/ports.js';
import type { Row } from '../core/values.js';
import { accepted } from './dialects.js';
import type { SequelizeMetadata } from './metadata.js';
import type { SequelizeReads } from './reads.js';
import type { SequelizeModel, SequelizeRegistry } from './registry.js';
import { nativeTransaction } from './transactions.js';
import { attributesOf, inside } from './writes.js';

/** Pivot rows. A pivot with a model runs its hooks and timestamps; one without is a plain table. */
export class SequelizePivots implements PivotPort {
  constructor(
    private readonly registry: SequelizeRegistry,
    private readonly metadata: SequelizeMetadata,
    private readonly reads: SequelizeReads,
  ) {}

  async links(
    relation: RelationDefinition,
    by: { parentKeys?: readonly unknown[]; relatedKeys?: readonly unknown[]; limit?: number },
    tx?: TransactionHandle,
  ): Promise<PivotLink[]> {
    const pivot = pivotOf(relation);
    const keys = { [pivot.parentKey]: by.parentKeys, [pivot.relatedKey]: by.relatedKeys };
    const rows = await this.reads.pivotRows(pivot, keys, by.limit, tx);
    return rows.map((row) => ({ parentKey: row[pivot.parentKey], relatedKey: row[pivot.relatedKey], pivot: row }));
  }

  async attach(
    relation: RelationDefinition,
    parentKey: unknown,
    entries: readonly PivotEntry[],
    tx: TransactionHandle,
  ): Promise<void> {
    if (entries.length === 0) return;
    const pivot = pivotOf(relation);
    const transaction = nativeTransaction(pivot.connection, tx);
    const rows = entries.map(({ id, values }) => ({
      ...values,
      ...pivot.constraints,
      [pivot.parentKey]: parentKey,
      [pivot.relatedKey]: id,
    }));
    const model = this.registry.pivotModel(pivot);
    if (model) {
      const columns = this.metadata.columnsOf(model);
      const dialect = this.dialectOf(pivot);
      // Sequelize inserts NULL for a column only some rows carry, so rows of one shape go together.
      for (const group of byShape(rows)) {
        const records = group.map((row) => attributesOf(columns, row, dialect));
        await model.unscoped().bulkCreate(records, {
          fields: Object.keys(records[0] ?? {}),
          ...inside(transaction),
        });
      }
      return;
    }
    const queries = this.registry.get(pivot.connection).getQueryInterface();
    for (const group of byShape(rows)) await queries.bulkInsert(tableOf(pivot), group, inside(transaction));
  }

  async detach(
    relation: RelationDefinition,
    parentKey: unknown,
    relatedKeys: readonly unknown[],
    tx: TransactionHandle,
  ): Promise<number> {
    if (relatedKeys.length === 0) return 0;
    const pivot = pivotOf(relation);
    const transaction = nativeTransaction(pivot.connection, tx);
    const model = this.registry.pivotModel(pivot);
    const where = this.where(pivot, model, parentKey, this.keys(relation, relatedKeys));
    if (model) return model.unscoped().destroy({ where, force: true, ...inside(transaction) });
    const linked = await this.links(relation, { parentKeys: [parentKey], relatedKeys: this.keys(relation, relatedKeys) }, tx);
    if (linked.length === 0) return 0;
    const queries = this.registry.get(pivot.connection).getQueryInterface();
    await queries.bulkDelete(tableOf(pivot), where, inside(transaction));
    return linked.length;
  }

  async update(
    relation: RelationDefinition,
    parentKey: unknown,
    relatedKey: unknown,
    values: Row,
    tx: TransactionHandle,
  ): Promise<number> {
    const pivot = pivotOf(relation);
    const relatedKeys = this.keys(relation, [relatedKey]);
    // MySQL counts only the rows whose values change, so the links are counted apart.
    const found = (await this.links(relation, { parentKeys: [parentKey], relatedKeys }, tx)).length;
    if (found === 0 || Object.keys(values).length === 0) return found;
    const transaction = nativeTransaction(pivot.connection, tx);
    const model = this.registry.pivotModel(pivot);
    const where = this.where(pivot, model, parentKey, relatedKeys);
    if (model) {
      await model.unscoped().update(attributesOf(this.metadata.columnsOf(model), values, this.dialectOf(pivot)), {
        where,
        paranoid: false,
        validate: false,
        ...inside(transaction),
      });
      return found;
    }
    const queries = this.registry.get(pivot.connection).getQueryInterface();
    await queries.bulkUpdate(tableOf(pivot), values, where, inside(transaction));
    return found;
  }

  private dialectOf({ connection }: PivotDefinition): Dialect {
    return this.registry.describe(connection).dialect;
  }

  /** Keys as the related model takes them: a pivot without a model does not know their type. */
  private keys(relation: RelationDefinition, values: readonly unknown[]): unknown[] {
    const target = relation.target();
    const column = this.metadata.mappingOf(target).columns.get(relation.foreignKey);
    const { dialect } = this.registry.describe(target.connection);
    return column ? values.map((value) => accepted(value, column, dialect)) : [...values];
  }

  private where(
    pivot: PivotDefinition,
    model: SequelizeModel | null,
    parentKey: unknown,
    related: unknown,
  ): WhereOptions {
    const columns = model ? this.metadata.columnsOf(model) : null;
    const attribute = (name: string): string => columns?.get(name)?.attribute ?? name;
    const fixed = Object.entries(pivot.constraints ?? {}).map(([name, value]) => [attribute(name), value] as const);
    return {
      ...Object.fromEntries(fixed),
      [attribute(pivot.parentKey)]: parentKey,
      [attribute(pivot.relatedKey)]: related,
    };
  }
}

function pivotOf(relation: RelationDefinition): PivotDefinition {
  if (!relation.pivot) throw new CoreConfigurationError(`Relation '${relation.name}' has no pivot.`);
  return relation.pivot;
}

/** The query interface takes a table with a schema, though its typings only say so for some methods. */
const tableOf = ({ table, schema }: PivotDefinition): string =>
  (schema === undefined ? table : { tableName: table, schema }) as string;

function byShape(rows: readonly Row[]): Row[][] {
  const groups = new Map<string, Row[]>();
  for (const row of rows) {
    const shape = JSON.stringify(Object.keys(row).sort());
    const group = groups.get(shape);
    if (group) group.push(row);
    else groups.set(shape, [row]);
  }
  return [...groups.values()];
}
