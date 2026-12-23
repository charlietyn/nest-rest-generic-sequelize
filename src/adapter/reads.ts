import { QueryTypes } from 'sequelize';
import type { Sequelize } from 'sequelize';
import type { FilterNode } from '../core/ast.js';
import type { ModelDefinition, PivotDefinition } from '../core/metadata.js';
import type { GlobalMetric, ReadPlan, ReadPort, TransactionHandle } from '../core/ports.js';
import type { Row } from '../core/values.js';
import type { MappedColumn, SequelizeMetadata } from './metadata.js';
import { QueryCompiler } from './query-compiler.js';
import type { Statement } from './query-compiler.js';
import type { SequelizeRegistry } from './registry.js';
import { metricResult, storedValue } from './row-values.js';
import { nativeTransaction } from './transactions.js';

/**
 * Reads. Sequelize's finders are not used on purpose: their default scopes, paranoid filter and
 * joined includes change what a plan asks for, and they turn decimals and long dates into
 * numbers. Statements run through `sequelize.query` with bound values, on its pool and transactions.
 */
export class SequelizeReads implements ReadPort {
  constructor(
    private readonly registry: SequelizeRegistry,
    private readonly metadata: SequelizeMetadata,
  ) {}

  async find(plan: ReadPlan, tx?: TransactionHandle): Promise<Row[]> {
    const { model, columns, metrics = [] } = plan;
    const { columns: mapped, dialect } = this.metadata.mappingOf(model);
    const rows = await this.run(model.connection, this.compiler(model.connection).find(plan), tx);
    const targets = metrics.map(({ relation, column }) =>
      column === '*' ? undefined : this.metadata.mappingOf(relation.target()).columns.get(column),
    );
    return rows.map((row) => {
      const out: Row = {};
      columns.forEach(({ column, path, as }, index) => {
        const definition = mapped.get(column);
        const value = row[`c${index}`];
        out[as] = path?.length || !definition ? (value ?? null) : storedValue(value, definition, dialect);
      });
      metrics.forEach(({ alias, function: fn }, index) => {
        out[alias] = metricResult(row[`m${index}`], targets[index], fn, dialect);
      });
      return out;
    });
  }

  async count(model: ModelDefinition, where: FilterNode | null, tx?: TransactionHandle): Promise<number> {
    const [row] = await this.run(model.connection, this.compiler(model.connection).count(model, where), tx);
    return Number(row?.['c0'] ?? 0);
  }

  async aggregate(
    model: ModelDefinition,
    metrics: readonly GlobalMetric[],
    where: FilterNode | null,
    tx?: TransactionHandle,
  ): Promise<Row> {
    if (metrics.length === 0) return {};
    const { columns, dialect } = this.metadata.mappingOf(model);
    const [row] = await this.run(model.connection, this.compiler(model.connection).aggregate(model, metrics, where), tx);
    return Object.fromEntries(
      metrics.map(({ alias, function: fn, column }, index) => [
        alias,
        metricResult(row?.[`m${index}`], columns.get(column), fn, dialect),
      ]),
    );
  }

  async pivotRows(
    pivot: PivotDefinition,
    keys: Readonly<Record<string, readonly unknown[] | undefined>>,
    limit: number | undefined,
    tx?: TransactionHandle,
  ): Promise<Row[]> {
    const { dialect } = this.registry.describe(pivot.connection);
    const selected = [...new Set([pivot.parentKey, pivot.relatedKey, ...pivot.columns])];
    const columns = this.pivotColumns(pivot);
    const rows = await this.run(pivot.connection, this.compiler(pivot.connection).links(pivot, selected, keys, limit), tx);
    return rows.map((row) =>
      Object.fromEntries(
        selected.map((name, index) => {
          const column = columns.get(name);
          return [name, column ? storedValue(row[`c${index}`], column, dialect) : row[`c${index}`]];
        }),
      ),
    );
  }

  /** A pivot table without a model only has the columns its relation names. */
  private readonly pivotColumns = (pivot: PivotDefinition): ReadonlyMap<string, MappedColumn> => {
    const model = this.registry.pivotModel(pivot);
    if (model) return this.metadata.columnsOf(model);
    const names = [pivot.parentKey, pivot.relatedKey, ...pivot.columns, ...Object.keys(pivot.constraints ?? {})];
    return new Map(names.map((name) => [name, { column: name, attribute: name, type: 'unknown', float: false }]));
  };

  private compiler(connection: string): QueryCompiler {
    const sequelize = this.registry.get(connection);
    return new QueryCompiler(
      this.registry.describe(connection).dialect,
      identifiersOf(sequelize),
      (model) => this.metadata.mappingOf(model).columns,
      this.pivotColumns,
    );
  }

  private async run(connection: string, { sql, bind }: Statement, tx?: TransactionHandle): Promise<Row[]> {
    const transaction = nativeTransaction(connection, tx);
    return this.registry.get(connection).query<Row>(sql, {
      type: QueryTypes.SELECT,
      raw: true,
      ...(bind.length ? { bind: [...bind] } : {}),
      ...(transaction ? { transaction } : {}),
      // SQLite would otherwise ask for the table's structure, one more query per table.
      ...{ tableNames: [] },
    });
  }
}

interface QueryGenerator {
  quoteIdentifier(name: string): string;
  quoteTable(table: string | { tableName: string; schema: string }): string;
}

function identifiersOf(sequelize: Sequelize): QueryGenerator {
  return (sequelize.getQueryInterface() as unknown as { queryGenerator: QueryGenerator }).queryGenerator;
}

