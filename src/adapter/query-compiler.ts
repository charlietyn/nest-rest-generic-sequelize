import type { ConditionNode, FilterNode, OrderTerm, RelationOrder } from '../core/ast.js';
import { equals, join } from '../core/ast.js';
import { CoreConfigurationError } from '../core/errors.js';
import type { ModelDefinition, PivotDefinition, RelationDefinition } from '../core/metadata.js';
import type { AggregateFunction } from '../core/metadata.js';
import type { Dialect, GlobalMetric, ReadPlan } from '../core/ports.js';
import { text } from '../core/values.js';
import type { Scalar } from '../core/values.js';
import { accepted, dialectSql } from './dialects.js';
import type { DialectSql } from './dialects.js';
import type { MappedColumn } from './metadata.js';

/** Quoting of the Sequelize instance the statement runs on. */
export interface Identifiers {
  quoteIdentifier(name: string): string;
  quoteTable(table: string | { tableName: string; schema: string }): string;
}

export interface Statement {
  readonly sql: string;
  readonly bind: readonly unknown[];
}

/** Columns of a table: a model's, or those named by a pivot that has none. */
type Columns = ReadonlyMap<string, MappedColumn>;

interface Scope {
  readonly alias: string;
  readonly columns: Columns;
  /** Name of the table in errors. */
  readonly name: string;
}

const COMPARISONS: Partial<Record<ConditionNode['operator'], string>> = {
  eq: '=',
  ne: '<>',
  lt: '<',
  lte: '<=',
  gt: '>',
  gte: '>=',
};

const FUNCTIONS: Readonly<Record<AggregateFunction, string>> = {
  count: 'COUNT',
  sum: 'SUM',
  avg: 'AVG',
  min: 'MIN',
  max: 'MAX',
};

/**
 * Turns one plan of the core into one statement.
 *
 * Every identifier is looked up in the model's metadata and quoted by Sequelize; every value is
 * bound. Rows come back under generated names (`c0`, `m0`), so an alias chosen by a client never
 * reaches the statement.
 */
export class QueryCompiler {
  private readonly values: unknown[] = [];
  private readonly sql: DialectSql;
  private aliases = 0;

  constructor(
    private readonly dialect: Dialect,
    private readonly identifiers: Identifiers,
    private readonly columnsOf: (model: ModelDefinition) => Columns,
    private readonly pivotColumns: (pivot: PivotDefinition) => Columns,
  ) {
    this.sql = dialectSql(dialect);
  }

  find(plan: ReadPlan): Statement {
    const scope = this.scope(plan.model);
    const selected = plan.columns.map(
      ({ column, path }, index) =>
        `${path?.length ? this.jsonText(scope, column, path) : this.read(scope, column)} AS c${index}`,
    );
    const metrics = (plan.metrics ?? []).map(({ function: fn, column, relation, where }, index) => {
      const related = this.related(scope, relation, where);
      return `(SELECT ${this.metric(related.scope, fn, column)} FROM ${related.from}) AS m${index}`;
    });
    const from = `FROM ${this.table(plan.model)} AS ${scope.alias}${this.where(scope, plan.where)}`;
    const order = this.order(scope, plan);
    return this.statement(
      `SELECT ${plan.distinct ? 'DISTINCT ' : ''}${[...selected, ...metrics].join(', ')} ${from}${order}${this.page(plan, order)}`,
    );
  }

  count(model: ModelDefinition, where: FilterNode | null): Statement {
    const scope = this.scope(model);
    return this.statement(
      `SELECT COUNT(*) AS c0 FROM ${this.table(model)} AS ${scope.alias}${this.where(scope, where)}`,
    );
  }

  aggregate(model: ModelDefinition, metrics: readonly GlobalMetric[], where: FilterNode | null): Statement {
    const scope = this.scope(model);
    const selected = metrics.map(({ function: fn, column }, index) => `${this.metric(scope, fn, column)} AS m${index}`);
    return this.statement(
      `SELECT ${selected.join(', ')} FROM ${this.table(model)} AS ${scope.alias}${this.where(scope, where)}`,
    );
  }

  /** Rows of a pivot table by its keys. */
  links(
    pivot: PivotDefinition,
    selected: readonly string[],
    keys: Readonly<Record<string, readonly unknown[] | undefined>>,
    limit?: number,
  ): Statement {
    const scope: Scope = { alias: this.alias(), columns: this.pivotColumns(pivot), name: pivot.table };
    const conditions = [
      ...Object.entries(keys).flatMap(([column, values]) =>
        values === undefined ? [] : [{ kind: 'keys', column, values } satisfies FilterNode],
      ),
      ...constraints(pivot.constraints),
    ];
    const columns = selected.map((column, index) => `${this.read(scope, column)} AS c${index}`).join(', ');
    const order = ` ORDER BY ${this.column(scope, pivot.parentKey)}, ${this.column(scope, pivot.relatedKey)}`;
    return this.statement(
      `SELECT ${columns} FROM ${this.table(pivot)} AS ${scope.alias}${this.where(scope, join('and', conditions))}` +
        `${order}${this.page({ limit }, order)}`,
    );
  }

  private statement(sql: string): Statement {
    return { sql, bind: this.values };
  }

  private readonly bind = (value: unknown): string => `$${this.values.push(value)}`;

  private alias(): string {
    return `t${this.aliases++}`;
  }

  private scope(model: ModelDefinition): Scope {
    return { alias: this.alias(), columns: this.columnsOf(model), name: model.name };
  }

  private table({ table, schema }: { table: string; schema?: string }): string {
    return escaped(this.identifiers.quoteTable(schema === undefined ? table : { tableName: table, schema }));
  }

  private column(scope: Scope, name: string): string {
    if (!scope.columns.has(name)) throw new CoreConfigurationError(`${scope.name} has no column '${name}'.`);
    return `${scope.alias}.${escaped(this.identifiers.quoteIdentifier(name))}`;
  }

  private mapped(scope: Scope, name: string): MappedColumn {
    const mapped = scope.columns.get(name);
    if (!mapped) throw new CoreConfigurationError(`${scope.name} has no column '${name}'.`);
    return mapped;
  }

  private read(scope: Scope, name: string): string {
    return this.sql.read(this.column(scope, name), this.mapped(scope, name));
  }

  private jsonText(scope: Scope, name: string, path: readonly string[]): string {
    return this.sql.json(this.column(scope, name), path, this.bind);
  }

  private metric(scope: Scope, fn: AggregateFunction, name: string): string {
    if (name === '*') return 'COUNT(*)';
    const column = this.column(scope, name);
    const mapped = this.mapped(scope, name);
    if (fn === 'count') return `COUNT(${column})`;
    if (fn === 'min' || fn === 'max') return this.sql.read(`${FUNCTIONS[fn]}(${column})`, mapped);
    const total = `${FUNCTIONS[fn]}(${this.sql.addend(column, mapped, fn)})`;
    return this.sql.read(total, { type: 'decimal', float: mapped.float });
  }

  /** FROM and WHERE of the rows a relation reaches from the row of `parent`. */
  private related(
    parent: Scope,
    relation: RelationDefinition,
    where: FilterNode | null,
  ): { scope: Scope; from: string } {
    const target = relation.target();
    const local = this.column(parent, relation.localKey);
    const scope = this.scope(target);
    const from = `${this.table(target)} AS ${scope.alias}`;
    const key = this.column(scope, relation.foreignKey);
    const { pivot } = relation;
    if (!pivot) return { scope, from: `${from}${this.where(scope, where, [`${key} = ${local}`])}` };
    const link: Scope = { alias: this.alias(), columns: this.pivotColumns(pivot), name: pivot.table };
    const joined = `INNER JOIN ${this.table(pivot)} AS ${link.alias} ON ${this.column(link, pivot.relatedKey)} = ${key}`;
    const own = constraints(pivot.constraints).map((node) => this.filter(link, node));
    return {
      scope,
      from: `${from} ${joined}${this.where(scope, where, [`${this.column(link, pivot.parentKey)} = ${local}`, ...own])}`,
    };
  }

  private where(scope: Scope, node: FilterNode | null, conditions: readonly string[] = []): string {
    const all = node === null ? conditions : [...conditions, this.filter(scope, node)];
    return all.length ? ` WHERE ${all.join(' AND ')}` : '';
  }

  private filter(scope: Scope, node: FilterNode): string {
    switch (node.kind) {
      case 'constant':
        return node.value ? '1 = 1' : '1 = 0';
      case 'group':
        return `(${node.children.map((child) => this.filter(scope, child)).join(node.boolean === 'and' ? ' AND ' : ' OR ')})`;
      case 'keys': {
        if (node.values.length === 0) return '1 = 0';
        return this.within(scope, node.column, node.values);
      }
      case 'relation':
        return `EXISTS (SELECT 1 FROM ${this.related(scope, node.relation, node.where).from})`;
      case 'condition':
        return this.condition(scope, node);
    }
  }

  private within(scope: Scope, name: string, values: readonly unknown[]): string {
    const mapped = this.mapped(scope, name);
    return this.sql.within(
      this.column(scope, name),
      values.map((value) => this.operand(value, mapped)),
      this.bind,
    );
  }

  private operand(value: unknown, column: MappedColumn, type = column.type): unknown {
    return this.sql.operand(accepted(value, { column: column.column, type }, this.dialect), type);
  }

  private condition(scope: Scope, node: ConditionNode): string {
    const { operator, path } = node;
    const inside = path !== undefined && path.length > 0;
    const mapped = this.mapped(scope, node.column);
    const subject = (): string => (inside ? this.jsonText(scope, node.column, path) : this.column(scope, node.column));
    const asText = (): string => (inside ? subject() : this.sql.text(subject(), mapped.type));
    // A value inside JSON is read as text, so it is compared with text.
    const operand = (value: unknown): unknown => (inside ? text(value) : this.operand(value, mapped));
    const bound = (value: unknown): string => this.sql.placeholder(operand(value), this.bind);
    const single = node.value as Scalar;
    const many = Array.isArray(node.value) ? (node.value as readonly Scalar[]) : [];

    const comparison = COMPARISONS[operator];
    if (comparison) return `${subject()} ${comparison} ${bound(single)}`;
    switch (operator) {
      case 'isNull':
        return `${subject()} IS NULL`;
      case 'isNotNull':
        return `${subject()} IS NOT NULL`;
      case 'in':
        return this.sql.within(subject(), many.map(operand), this.bind);
      case 'notIn':
        return `NOT (${this.sql.within(subject(), many.map(operand), this.bind)})`;
      case 'between':
      case 'notBetween':
        return `${subject()} ${operator === 'between' ? '' : 'NOT '}BETWEEN ${bound(many[0])} AND ${bound(many[1])}`;
      case 'like':
        return this.sql.like(asText(), text(single), this.bind);
      case 'notLike':
        return `NOT (${this.sql.like(asText(), text(single), this.bind)})`;
      case 'ilike':
        return this.sql.ilike(asText(), text(single), this.bind);
      case 'notIlike':
        return `NOT (${this.sql.ilike(asText(), text(single), this.bind)})`;
      case 'ilikeUnaccent':
        return this.sql.ilikeUnaccent(asText(), text(single), this.bind);
      case 'date':
      case 'notDate': {
        const day = this.bind(this.operand(single, mapped, 'date'));
        return `${this.sql.datePart(subject())} ${operator === 'date' ? '=' : '<>'} ${day}`;
      }
      case 'regexp':
        return this.sql.regexp(asText(), text(single), this.bind);
      case 'notRegexp':
        return `NOT (${this.sql.regexp(asText(), text(single), this.bind)})`;
      default:
        throw new CoreConfigurationError(`Unknown operator '${operator}'.`);
    }
  }

  private order(scope: Scope, plan: ReadPlan): string {
    const terms = new Map<string, string>();
    for (const term of plan.order) {
      const expression = this.orderExpression(scope, plan, term);
      // SQL Server refuses a repeated column, and the first one already decides.
      if (!terms.has(expression)) terms.set(expression, `${expression} ${term.direction === 'desc' ? 'DESC' : 'ASC'}`);
    }
    return terms.size ? ` ORDER BY ${[...terms.values()].join(', ')}` : '';
  }

  private orderExpression(scope: Scope, plan: ReadPlan, term: OrderTerm): string {
    switch (term.kind) {
      case 'metric': {
        const index = (plan.metrics ?? []).findIndex(({ alias }) => alias === term.alias);
        if (index < 0) throw new CoreConfigurationError(`Unknown metric '${term.alias}'.`);
        return `m${index}`;
      }
      case 'relation':
        return this.firstRelated(scope, term.hops, term.column);
      case 'column': {
        // With DISTINCT only selected expressions can order the rows.
        const index = plan.distinct
          ? plan.columns.findIndex(({ column, path }) => column === term.column && text(path) === text(term.path))
          : -1;
        if (index >= 0) return `c${index}`;
        return term.path?.length ? this.jsonText(scope, term.column, term.path) : this.column(scope, term.column);
      }
    }
  }

  /** The column of the first related row, hop by hop: one value per parent, whatever the relation holds. */
  private firstRelated(scope: Scope, hops: RelationOrder['hops'], column: string): string {
    const [hop, ...rest] = hops;
    if (!hop) return this.column(scope, column);
    const { scope: next, from } = this.related(scope, hop.relation, hop.where);
    const value = this.firstRelated(next, rest, column);
    const order = `ORDER BY ${this.column(next, hop.relation.target().primaryKey)}`;
    return this.dialect === 'mssql'
      ? `(SELECT TOP 1 ${value} FROM ${from} ${order})`
      : `(SELECT ${value} FROM ${from} ${order} LIMIT 1)`;
  }

  /** Limits are numbers the core computed; they are checked again because they are written in the text. */
  private page({ limit, offset }: Pick<ReadPlan, 'limit' | 'offset'>, order: string): string {
    const skip = whole(offset ?? 0);
    if (this.dialect === 'mssql') {
      if (limit === undefined && skip === 0) return '';
      const sorted = order === '' ? ' ORDER BY (SELECT NULL)' : '';
      return `${sorted} OFFSET ${skip} ROWS${limit === undefined ? '' : ` FETCH NEXT ${whole(limit)} ROWS ONLY`}`;
    }
    if (limit === undefined) {
      if (skip === 0) return '';
      // Only PostgreSQL takes an offset alone.
      return this.dialect === 'postgres' ? ` OFFSET ${skip}` : ` LIMIT ${Number.MAX_SAFE_INTEGER} OFFSET ${skip}`;
    }
    return ` LIMIT ${whole(limit)}${skip === 0 ? '' : ` OFFSET ${skip}`}`;
  }
}

const constraints = (fixed: PivotDefinition['constraints']): FilterNode[] =>
  Object.entries(fixed ?? {}).map(([column, value]) => equals(column, value));

/** Sequelize reads `$name` as a bound value unless the dollar follows a letter or is doubled. */
const escaped = (identifier: string): string => identifier.replace(/\B\$/g, '$$$$');

function whole(value: number): number {
  if (!Number.isSafeInteger(value) || value < 0) throw new CoreConfigurationError(`Invalid page boundary ${value}.`);
  return value;
}
