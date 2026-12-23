import type { Dialect } from '../core/ports.js';
import type { MappedColumn } from './metadata.js';

/** What the drivers return, in the one form the core expects for each column type. */
export function storedValue(value: unknown, column: MappedColumn, dialect: Dialect): unknown {
  if (value === null || value === undefined) return null;
  switch (column.type) {
    case 'boolean':
      return typeof value === 'boolean' ? value : Buffer.isBuffer(value) ? value[0] === 1 : Number(value) === 1;
    case 'integer':
      return integer(value);
    case 'decimal':
      return decimal(value, column, dialect);
    case 'json':
      return typeof value === 'string' ? parsed(value) : value;
    case 'datetime':
      return typeof value === 'string' ? datetime(value) : value;
    case 'uuid':
      return dialect === 'mssql' && typeof value === 'string' ? value.toLowerCase() : value;
    default:
      return value;
  }
}

/** The date and time alone: engines add a UTC offset, or decimals the value does not have. */
function datetime(value: string): string {
  return value.replace(/ ?\+00(?::00)?$/, '').replace(/(:\d{2}(?:\.\d*[1-9])?)\.?0*$/, '$1');
}

/** Exact beyond 2^53: PostgreSQL and MySQL send such integers as text. */
function integer(value: unknown): unknown {
  if (typeof value !== 'string' || !/^-?\d+$/.test(value)) return value;
  const number = Number(value);
  return Number.isSafeInteger(number) ? number : BigInt(value);
}

function decimal(value: unknown, { float, scale }: MappedColumn, dialect: Dialect): unknown {
  if (float) return typeof value === 'string' ? Number(value) : value;
  // SQLite has no decimals, only numbers: the declared scale restores the text.
  if (dialect === 'sqlite' && scale !== undefined && Number.isFinite(Number(value))) return Number(value).toFixed(scale);
  return typeof value === 'number' ? String(value) : value;
}

function parsed(value: string): unknown {
  try {
    return JSON.parse(value) as unknown;
  } catch {
    return value;
  }
}

/** Value of `min` and `max`: same type as the column, but dates stay as the database writes them. */
export function metricResult(value: unknown, column: MappedColumn | undefined, fn: string, dialect: Dialect): unknown {
  if (value === null || value === undefined || !column) return value ?? null;
  if (fn === 'min' || fn === 'max') return storedValue(value, column, dialect);
  if (fn === 'sum' && dialect === 'sqlite' && column.scale !== undefined) return Number(value).toFixed(column.scale);
  return value;
}
