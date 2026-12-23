import type { TestDialect } from './schema.js';

type Differences = Readonly<Record<string, string>>;

const because = (reason: string, cases: readonly string[]): Differences =>
  Object.fromEntries(cases.map((id) => [id, reason]));

const NULLS_FIRST = because('NULL sorts before the other values, and after them in PostgreSQL', [
  'orderby.nulls',
  'orderby.belongs-to',
  'orderby.nested-relation',
  'orderby.has-many',
  'orderby.many-to-many',
]);
const AVERAGE_SCALE = because('AVG returns another number of decimals', [
  'aggregate.global.all-functions',
  'aggregate.global.avg-integers',
  'aggregate.relation.avg-max',
  'relation.aggregate.global',
]);
const NO_REGEXP = because('The engine has no regular expressions: 400', ['filter.oper.regexp', 'filter.oper.not-regexp']);
const VENDOR_CODES = because('`error.code` is the code of the engine: same status, type and text', [
]);

/** Recorded cases each engine answers in another way, and why. The record is PostgreSQL's. */
export const ENGINE_DIFFERENCES: Readonly<Record<TestDialect, Differences>> = {
  postgres: because('PostgreSQL text cannot hold a NUL: Sequelize writes the two characters \\0', ['error.malformed.nul-byte']),
  mysql: { ...NULLS_FIRST, ...AVERAGE_SCALE, ...VENDOR_CODES },
  mssql: { ...NULLS_FIRST, ...AVERAGE_SCALE, ...VENDOR_CODES, ...NO_REGEXP },
  sqlite: {
    ...NULLS_FIRST,
    ...AVERAGE_SCALE,
    ...NO_REGEXP,
    ...because('LIKE ignores the case of ASCII letters', ['filter.oper.like']),
    ...because('The engine cannot ignore accents: 400', ['filter.oper.ilikeu']),
    ...because('Decimals are stored as floating point, so 1.005 is slightly less', ['crud.store.decimal-rounding']),
  },
};
