import { Op, ValidationError } from 'sequelize';
import type { Model, Transaction, WhereOptions } from 'sequelize';
import { equals, join } from '../core/ast.js';
import { CoreConfigurationError, ValidationFailedException } from '../core/errors.js';
import type { ModelDefinition } from '../core/metadata.js';
import type { Dialect, TransactionHandle, WritePort } from '../core/ports.js';
import type { Row, Scalar } from '../core/values.js';
import { accepted, plainDatetime } from './dialects.js';
import type { MappedColumn, SequelizeMetadata } from './metadata.js';
import type { SequelizeReads } from './reads.js';
import type { SequelizeModel } from './registry.js';
import { nativeTransaction } from './transactions.js';

type InstanceHook = 'beforeDestroy' | 'afterDestroy' | 'beforeRestore' | 'afterRestore';

/**
 * Writes through model instances, so the hooks, setters and validators of the application run.
 * Scopes and the paranoid filter are off: the core has already decided which rows it writes.
 */
export class SequelizeWrites implements WritePort {
  constructor(
    private readonly metadata: SequelizeMetadata,
    private readonly reads: SequelizeReads,
  ) {}

  async insert(definition: ModelDefinition, values: Row, tx: TransactionHandle): Promise<Row> {
    const { model, columns, dialect } = this.metadata.mappingOf(definition);
    const instance = model.unscoped().build(attributesOf(columns, values, dialect));
    await save(instance, nativeTransaction(definition.connection, tx));
    return this.stored(definition, instance, tx);
  }

  async update(definition: ModelDefinition, key: Row, values: Row, tx: TransactionHandle): Promise<Row> {
    const { columns, dialect } = this.metadata.mappingOf(definition);
    const transaction = nativeTransaction(definition.connection, tx);
    const [instance] = await this.instances(definition, [key], transaction);
    if (!instance) throw new Error(`The ${definition.name} to update no longer exists.`);
    instance.set(attributesOf(columns, values, dialect));
    await save(instance, transaction);
    return this.stored(definition, instance, tx);
  }

  async softDelete(definition: ModelDefinition, keys: readonly Row[], tx: TransactionHandle): Promise<number> {
    const { model } = this.metadata.mappingOf(definition);
    const transaction = nativeTransaction(definition.connection, tx);
    if (!this.isParanoidColumn(definition)) {
      return this.mark(definition, keys, new Date(), transaction);
    }
    if (hooked(model, 'beforeDestroy', 'afterDestroy')) {
      const instances = await this.instances(definition, keys, transaction);
      for (const instance of instances) await instance.destroy({ ...inside(transaction) });
      return instances.length;
    }
    return model.unscoped().destroy({ where: this.where(definition, keys), ...inside(transaction) });
  }

  async restore(definition: ModelDefinition, key: Row, tx: TransactionHandle): Promise<Row> {
    const { model } = this.metadata.mappingOf(definition);
    const transaction = nativeTransaction(definition.connection, tx);
    if (!this.isParanoidColumn(definition)) {
      await this.mark(definition, [key], null, transaction);
    } else if (hooked(model, 'beforeRestore', 'afterRestore')) {
      for (const instance of await this.instances(definition, [key], transaction)) {
        await instance.restore({ ...inside(transaction) });
      }
    } else {
      await model.unscoped().restore({ where: this.where(definition, [key]), ...inside(transaction) });
    }
    return this.read(definition, key, tx);
  }

  async delete(definition: ModelDefinition, keys: readonly Row[], tx: TransactionHandle): Promise<number> {
    const { model } = this.metadata.mappingOf(definition);
    const transaction = nativeTransaction(definition.connection, tx);
    if (hooked(model, 'beforeDestroy', 'afterDestroy')) {
      const instances = await this.instances(definition, keys, transaction);
      for (const instance of instances) await instance.destroy({ force: true, ...inside(transaction) });
      return instances.length;
    }
    return model
      .unscoped()
      .destroy({ where: this.where(definition, keys), force: true, ...inside(transaction) });
  }

  /** Whether Sequelize itself manages the soft-delete column of the contract. */
  private isParanoidColumn(definition: ModelDefinition): boolean {
    const { model, columns } = this.metadata.mappingOf(definition);
    const { paranoid, deletedAt } = model.options as { paranoid?: boolean; deletedAt?: string | boolean };
    const attribute = typeof deletedAt === 'string' ? deletedAt : 'deletedAt';
    return paranoid === true && columns.get(definition.softDeleteColumn ?? '')?.attribute === attribute;
  }

  private async mark(
    definition: ModelDefinition,
    keys: readonly Row[],
    value: Date | null,
    transaction: Transaction | undefined,
  ): Promise<number> {
    const { model, columns, dialect } = this.metadata.mappingOf(definition);
    const [changed] = await model.unscoped().update(attributesOf(columns, { [definition.softDeleteColumn ?? '']: value }, dialect), {
      where: this.where(definition, keys),
      paranoid: false,
      validate: false,
      ...inside(transaction),
    });
    return changed;
  }

  private instances(
    definition: ModelDefinition,
    keys: readonly Row[],
    transaction: Transaction | undefined,
  ): Promise<Model[]> {
    return this.metadata
      .mappingOf(definition)
      .model.unscoped()
      .findAll({ where: this.where(definition, keys), paranoid: false, ...inside(transaction) });
  }

  /** Every column of the primary key takes part: half a composite key would reach other rows. */
  private where(definition: ModelDefinition, keys: readonly Row[]): WhereOptions {
    const { columns, dialect } = this.metadata.mappingOf(definition);
    const attribute = (name: string): string => columns.get(name)?.attribute ?? name;
    const valueOf = (key: Row, name: string): unknown => {
      const value = key[name];
      if (value === undefined || value === null) {
        throw new CoreConfigurationError(`Incomplete key of ${definition.name}: '${name}' is missing.`);
      }
      const column = columns.get(name);
      return column ? accepted(value, column, dialect) : value;
    };
    const [only, ...others] = definition.keyColumns;
    if (only !== undefined && others.length === 0) {
      return { [attribute(only)]: { [Op.in]: keys.map((key) => valueOf(key, only)) } };
    }
    return {
      [Op.or]: keys.map((key) =>
        Object.fromEntries(definition.keyColumns.map((name) => [attribute(name), valueOf(key, name)])),
      ),
    };
  }

  private stored(definition: ModelDefinition, instance: Model, tx: TransactionHandle): Promise<Row> {
    const { columns } = this.metadata.mappingOf(definition);
    const key = Object.fromEntries(
      definition.keyColumns.map((name) => [name, instance.getDataValue(columns.get(name)?.attribute ?? name) as unknown]),
    );
    return this.read(definition, key, tx);
  }

  /** The row as the database holds it: defaults, triggers and rounding included. */
  private async read(definition: ModelDefinition, key: Row, tx: TransactionHandle): Promise<Row> {
    const [row] = await this.reads.find(
      {
        model: definition,
        columns: definition.columns.map(({ name }) => ({ column: name, as: name })),
        where: join('and', definition.keyColumns.map((name) => equals(name, key[name] as Scalar))),
        order: [],
      },
      tx,
    );
    if (!row) throw new Error(`The stored ${definition.name} could not be read back.`);
    return row;
  }
}

export const inside = (transaction: Transaction | undefined): { transaction?: Transaction } =>
  transaction ? { transaction } : {};

const hooked = (model: SequelizeModel, ...names: readonly InstanceHook[]): boolean =>
  names.some((name) => model.hasHook(name));

/** Contract names to attributes, with the values Sequelize would otherwise misread. */
export function attributesOf(columns: ReadonlyMap<string, MappedColumn>, values: Row, dialect: Dialect): Row {
  const out: Row = {};
  for (const [name, value] of Object.entries(values)) {
    const column = columns.get(name);
    if (!column) throw new CoreConfigurationError(`Unknown column '${name}'.`);
    const taken = accepted(value, column, dialect);
    out[column.attribute] = column.type === 'datetime' && typeof taken === 'string' ? utc(taken) : taken;
  }
  return out;
}

/**
 * Laravel stores the date and time it is given and drops the offset. Sequelize would read a text
 * without one in the server's own time zone. An unreadable text is left for the database to refuse.
 */
function utc(value: string): Date | string {
  const plain = plainDatetime(/^\d{4}-\d{2}-\d{2}$/.test(value) ? `${value} 00:00:00` : value);
  const date = /^\d{4}-\d{2}-\d{2} [\d:.]+$/.test(plain) ? new Date(`${plain.replace(' ', 'T')}Z`) : null;
  return date && !Number.isNaN(date.getTime()) ? date : value;
}

/**
 * Hooks and declared validators run; whether a value may be null is left to the database, whose
 * error the contract describes.
 */
async function save(instance: Model, transaction: Transaction | undefined): Promise<void> {
  try {
    await instance.validate({ hooks: true });
  } catch (error) {
    if (!(error instanceof ValidationError)) throw error;
    const failures = error.errors.filter(({ validatorKey }) => validatorKey !== 'is_null');
    if (failures.length) throw invalid(failures);
  }
  await instance.save({ validate: false, ...inside(transaction) });
}

function invalid(failures: ValidationError['errors']): ValidationFailedException {
  const errors: Record<string, string[]> = {};
  for (const { path, message } of failures) (errors[path ?? 'record'] ??= []).push(message);
  return new ValidationFailedException(errors);
}
