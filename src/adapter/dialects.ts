import { columnValue } from '../core/column-values.js';
import { badRequest } from '../core/errors.js';
import type { ColumnType } from '../core/metadata.js';
import type { Dialect } from '../core/ports.js';
import type { MappedColumn } from './metadata.js';

/** Adds a value to the statement and returns its placeholder. */
export type Bind = (value: unknown) => string;

/**
 * SQL that differs between engines. Every `sql` argument is an expression already built from
 * quoted identifiers; values only enter through `bind`.
 */
export interface DialectSql {
  /** Expression whose driver value keeps every digit: dates, decimals and JSON travel as text. */
  read(sql: string, column: Pick<MappedColumn, 'type' | 'float' | 'array'>): string;
  /** Text form of a column, to match patterns on it. */
  text(sql: string, type: ColumnType): string;
  /** Text of a value inside a JSON column; NULL when it is missing or a JSON null. */
  json(sql: string, path: readonly string[], bind: Bind): string;
  datePart(sql: string): string;
  /** `value` is a pattern whose wildcards are the caller's. */
  like(sql: string, value: string, bind: Bind): string;
  ilike(sql: string, value: string, bind: Bind): string;
  ilikeUnaccent(sql: string, value: string, bind: Bind): string;
  regexp(sql: string, value: string, bind: Bind): string;
  /** Operand of SUM or AVG. */
  addend(sql: string, column: Pick<MappedColumn, 'type' | 'float' | 'scale'>, fn: 'sum' | 'avg'): string;
  /** Membership in a list that is never empty. */
  within(sql: string, values: readonly unknown[], bind: Bind): string;
  /** Prepares a value to be compared with a column of that type. */
  operand(value: unknown, type: ColumnType): unknown;
  /** Placeholder of a prepared value. */
  placeholder(value: unknown, bind: Bind): string;
}

const ISO = /^(\d{4}-\d{2}-\d{2})[T ](\d{2}:\d{2})(?::(\d{2})(?:\.(\d{1,9}))?)?(?:Z|[+-]\d{2}(?::?\d{2})?)?$/;

/** `2025-01-31T10:00:00Z` as `2025-01-31 10:00:00`. Anything else is left for the database to judge. */
export function plainDatetime(value: string): string {
  const match = ISO.exec(value);
  if (!match) return value;
  const [, date, time, seconds = '00', fraction] = match;
  return `${date} ${time}:${seconds}${fraction === undefined ? '' : `.${fraction}`}`;
}

/** A pattern may not end in a lone escape character: PostgreSQL refuses it. */
const closed = (pattern: string): string => (/(?:^|[^\\])(?:\\\\)*\\$/.test(pattern) ? `${pattern}\\` : pattern);

const dateText = (value: Date, type: ColumnType): string =>
  value.toISOString().slice(0, type === 'date' ? 10 : 23).replace('T', ' ');

/** JSON path as MySQL, SQL Server and SQLite write it: `$."address"."lines"[0]`. */
const jsonPath = (path: readonly string[]): string =>
  `$${path.map((key) => (/^\d+$/.test(key) ? `[${key}]` : `.${JSON.stringify(key)}`)).join('')}`;

const listOf = (sql: string, values: readonly unknown[], placeholder: (value: unknown) => string): string =>
  `${sql} IN (${values.map(placeholder).join(', ')})`;

const postgres: DialectSql = {
  read: (sql, { type, float, array }) =>
    !array && (['date', 'datetime', 'json'].includes(type) || (type === 'decimal' && !float)) ? `${sql}::text` : sql,
  text: (sql) => `${sql}::text`,
  json: (sql, path, bind) => `(to_jsonb(${sql}) #>> ${bind([...path])}::text[])`,
  datePart: (sql) => `${sql}::date`,
  like: (sql, value, bind) => `${sql} LIKE ${bind(closed(value))}`,
  ilike: (sql, value, bind) => `${sql} ILIKE ${bind(closed(value))}`,
  ilikeUnaccent: (sql, value, bind) => `unaccent(${sql}) ILIKE unaccent(${bind(closed(value))}::text)`,
  regexp: (sql, value, bind) => `${sql} ~ ${bind(value)}`,
  addend: (sql) => sql,
  within: (sql, values, bind) => `${sql} = ANY(${bind(values.map((value) => String(value)))})`,
  operand: (value, type) => (value instanceof Date ? dateText(value, type) : typeof value === 'bigint' ? value.toString() : value),
  placeholder: (value, bind) => bind(value),
};

/** As PostgreSQL's own error for this character in a text. Sequelize hides that by writing another text in its place. */
class NulCharacterError extends Error {
  readonly severity = 'ERROR';
  readonly code = '22021';

  constructor(column: string) {
    super(`Invalid NUL character for column '${column}'`);
  }
}

/**
 * The value as its column takes it, or a 422. MySQL and SQLite would read `1abc` as 1 and answer, or
 * delete, record 1; PostgreSQL refuses such a value by itself.
 */
export function accepted(value: unknown, { column, type }: Pick<MappedColumn, 'column' | 'type'>, dialect: Dialect): unknown {
  if (dialect !== 'postgres') return columnValue(value, { name: column, type }, dialect);
  if (typeof value === 'string' && value.includes('\0')) throw new NulCharacterError(column);
  return value;
}

/** Spells out what the engines other than PostgreSQL do not parse. */
function spelled(value: unknown, type: ColumnType): unknown {
  if (value instanceof Date) return dateText(value, type);
  if (typeof value === 'boolean') return value ? 1 : 0;
  return type === 'datetime' && typeof value === 'string' ? plainDatetime(value) : value;
}

/** Binds integers beyond 2^53 as text the engine turns back into an exact integer. */
const exact =
  (integer: string) =>
  (value: unknown, bind: Bind): string =>
    typeof value === 'bigint' ? `CAST(${bind(value.toString())} AS ${integer})` : bind(value);

function mysql(accentInsensitive: string): DialectSql {
  const placeholder = exact('SIGNED');
  return {
    read: (sql, { type, float }) =>
      ['date', 'datetime', 'json'].includes(type) || (type === 'decimal' && !float) ? `CAST(${sql} AS CHAR)` : sql,
    text: (sql, type) => (type === 'string' ? sql : `CAST(${sql} AS CHAR)`),
    json: (sql, path, bind) => {
      const target = (): string => `JSON_EXTRACT(${sql}, ${bind(jsonPath(path))})`;
      return `(CASE WHEN JSON_TYPE(${target()}) = 'NULL' THEN NULL ELSE JSON_UNQUOTE(${target()}) END)`;
    },
    datePart: (sql) => `DATE(${sql})`,
    like: (sql, value, bind) => `${sql} LIKE ${bind(closed(value))}`,
    ilike: (sql, value, bind) => `LOWER(${sql}) LIKE LOWER(${bind(closed(value))})`,
    ilikeUnaccent: (sql, value, bind) =>
      `CONVERT(${sql} USING utf8mb4) COLLATE ${accentInsensitive} LIKE ${bind(closed(value))}`,
    regexp: (sql, value, bind) => `${sql} REGEXP ${bind(value)}`,
    addend: (sql) => sql,
    within: (sql, values, bind) => listOf(sql, values, (value) => placeholder(value, bind)),
    operand: spelled,
    placeholder,
  };
}

const mssqlPattern = (value: string): string => closed(value).replaceAll('[', '\\[');

const mssql: DialectSql = {
  read: (sql, { type, float }) => {
    if (type === 'datetime') {
      return `CONVERT(varchar(27), CAST(SWITCHOFFSET(CAST(${sql} AS datetimeoffset(7)), '+00:00') AS datetime2(7)), 121)`;
    }
    if (type === 'date') return `CONVERT(varchar(10), ${sql}, 23)`;
    return type === 'decimal' && !float ? `CONVERT(varchar(64), ${sql})` : sql;
  },
  text: (sql, type) => (type === 'string' ? sql : `CONVERT(nvarchar(max), ${sql})`),
  json: (sql, path, bind) => {
    const target = jsonPath(path);
    return `COALESCE(JSON_VALUE(${sql}, ${bind(target)}), JSON_QUERY(${sql}, ${bind(target)}))`;
  },
  datePart: (sql) => `CAST(${sql} AS date)`,
  like: (sql, value, bind) => `${sql} LIKE ${bind(mssqlPattern(value))} ESCAPE '\\'`,
  ilike: (sql, value, bind) => `LOWER(${sql}) LIKE LOWER(${bind(mssqlPattern(value))}) ESCAPE '\\'`,
  ilikeUnaccent: (sql, value, bind) =>
    `${sql} COLLATE Latin1_General_100_CI_AI LIKE ${bind(mssqlPattern(value))} ESCAPE '\\'`,
  regexp: () => {
    throw badRequest('The regexp operator is not supported on the mssql driver.');
  },
  // An average of integers would be an integer, and a sum could overflow the column's own type.
  addend: (sql, { type, float, scale }, fn) => {
    if (float) return sql;
    return `CAST(${sql} AS decimal(38, ${type === 'integer' && fn === 'sum' ? 0 : (scale ?? 6)}))`;
  },
  within: (sql, values, bind) => listOf(sql, values, (value) => exact('bigint')(value, bind)),
  operand: spelled,
  placeholder: exact('bigint'),
};

const sqlite: DialectSql = {
  // The driver turns integers beyond 2^53 into the nearest double.
  read: (sql, { type }) => (type === 'integer' ? `CAST(${sql} AS TEXT)` : sql),
  text: (sql) => `CAST(${sql} AS TEXT)`,
  json: (sql, path, bind) => {
    if (path.some((key) => /["\\]/.test(key))) throw badRequest('This JSON path is not supported on the sqlite driver.');
    const target = jsonPath(path);
    return (
      `(CASE json_type(${sql}, ${bind(target)}) WHEN 'true' THEN 'true' WHEN 'false' THEN 'false' ` +
      `ELSE CAST(json_extract(${sql}, ${bind(target)}) AS TEXT) END)`
    );
  },
  datePart: (sql) => `substr(${sql}, 1, 10)`,
  like: (sql, value, bind) => `${sql} LIKE ${bind(closed(value))} ESCAPE '\\'`,
  ilike: (sql, value, bind) => `${sql} LIKE ${bind(closed(value))} ESCAPE '\\'`,
  ilikeUnaccent: () => {
    throw badRequest('Accent-insensitive search is not supported on the sqlite driver.');
  },
  regexp: () => {
    throw badRequest('The regexp operator is not supported on the sqlite driver.');
  },
  addend: (sql) => sql,
  within: (sql, values, bind) => listOf(sql, values, (value) => exact('INTEGER')(value, bind)),
  operand: (value, type) => {
    const plain = spelled(value, type);
    // Sequelize stores dates as text, always in this form: only the same form compares well.
    const match = type === 'datetime' && typeof plain === 'string' ? /^(\d{4}-\d{2}-\d{2} [\d:]{8})(?:\.(\d+))?$/.exec(plain) : null;
    return match ? `${match[1]}.${(match[2] ?? '').padEnd(3, '0').slice(0, 3)} +00:00` : plain;
  },
  placeholder: exact('INTEGER'),
};

const DIALECTS: Partial<Record<Dialect, DialectSql>> = {
  postgres,
  mysql: mysql('utf8mb4_0900_ai_ci'),
  mariadb: mysql('utf8mb4_unicode_ci'),
  mssql,
  sqlite,
};

export function dialectSql(dialect: Dialect): DialectSql {
  const sql = DIALECTS[dialect];
  if (!sql) throw new Error(`No SQL for the '${dialect}' dialect.`);
  return sql;
}
