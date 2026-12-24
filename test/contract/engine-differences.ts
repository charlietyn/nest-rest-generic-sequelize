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
// Decision D26: the collation of the column decides.
const LIKE_IGNORES_CASE = because('LIKE ignores the case of letters', ['filter.oper.like']);
const NO_REGEXP = because('The engine has no regular expressions: 400', ['filter.oper.regexp', 'filter.oper.not-regexp']);

/** Recorded cases each engine answers in another way, and why. The record is PostgreSQL's. */
export const ENGINE_DIFFERENCES: Readonly<Record<TestDialect, Differences>> = {
  // Decision D22.
  postgres: because('PostgreSQL text cannot hold a NUL character: 422. Laravel stores a cut text and answers the whole one', ['error.malformed.nul-byte']),
  mysql: { ...LIKE_IGNORES_CASE, ...NULLS_FIRST, ...AVERAGE_SCALE },
  mssql: { ...LIKE_IGNORES_CASE, ...NULLS_FIRST, ...AVERAGE_SCALE, ...NO_REGEXP },
  sqlite: {
    ...NULLS_FIRST,
    ...AVERAGE_SCALE,
    ...NO_REGEXP,
    ...LIKE_IGNORES_CASE,
    ...because('The engine cannot ignore accents: 400', ['filter.oper.ilikeu']),
    ...because('Decimals are stored as floating point, so 1.005 is slightly less', ['crud.store.decimal-rounding']),
  },
};
