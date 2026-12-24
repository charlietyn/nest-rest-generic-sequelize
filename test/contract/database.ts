import { Sequelize } from 'sequelize-typescript';
import type { ModelCtor, SequelizeOptions } from 'sequelize-typescript';
import { AUX_MODELS, MAIN_MODELS } from './models.js';
import { schemaOf, seedOf } from './schema.js';
import type { ConnectionName, TestDialect } from './schema.js';

/** The disposable servers of the test bench; any other host is refused. */
const SERVERS: Record<Exclude<TestDialect, 'sqlite'>, { port: number; username: string; admin: string }> = {
  postgres: { port: 16432, username: 'postgres', admin: 'postgres' },
  mysql: { port: 16306, username: 'root', admin: 'mysql' },
  mssql: { port: 16433, username: 'sa', admin: 'master' },
};

/** Shortcuts that are only safe because the servers listen on the loopback interface. */
const DRIVER_OPTIONS: Record<Exclude<TestDialect, 'sqlite'>, SequelizeOptions> = {
  postgres: {},
  mysql: { dialectOptions: { allowPublicKeyRetrieval: true } },
  mssql: { dialectOptions: { options: { encrypt: false, trustServerCertificate: true } } },
};

export interface TestDatabase {
  readonly dialect: TestDialect;
  readonly main: Sequelize;
  readonly aux: Sequelize;
  /** Statements sent since the last reset, transaction control included. */
  readonly statements: string[];
  reset(): Promise<void>;
  close(): Promise<void>;
}

/** Dialect the tests run on: `TEST_DIALECT`, SQLite in memory by default. */
export function testDialect(): TestDialect {
  const dialect = process.env['TEST_DIALECT'] ?? 'sqlite';
  if (dialect === 'sqlite' || dialect in SERVERS) return dialect as TestDialect;
  throw new Error(`Unknown TEST_DIALECT '${dialect}'.`);
}

/** Statements as Sequelize logs them, without the connection id. */
const recorder =
  (statements: string[]) =>
  (sql: string): void =>
    void statements.push(sql.replace(/^Execut(?:ing|ed) \([^)]*\): /, ''));

/**
 * One new database per connection, with the models given for it. The first is named `default`, as
 * `@nestjs/sequelize` does. `suffix` keeps the databases of different suites apart.
 */
export async function openConnections<Name extends string>(
  models: Readonly<Record<Name, ModelCtor[]>>,
  suffix: string,
  dialect = testDialect(),
): Promise<{ connections: Record<Name, Sequelize>; statements: string[] }> {
  const statements: string[] = [];
  const names = Object.keys(models) as Name[];
  const database = (name: Name): string => `agent_sequelize_${suffix}_${name}`;
  if (dialect !== 'sqlite') await createDatabases(dialect, names.map(database));
  const open = (name: Name, index: number): Sequelize =>
    new Sequelize({
      ...optionsOf(dialect, database(name)),
      logging: recorder(statements),
      ...{ name: index === 0 ? 'default' : name },
      models: models[name],
    });
  const connections = Object.fromEntries(names.map((name, index) => [name, open(name, index)])) as Record<Name, Sequelize>;
  return { connections, statements };
}

/** The contract's two databases, with its schema and seed. */
export async function openDatabase(dialect = testDialect(), suffix = 'test'): Promise<TestDatabase> {
  const { connections, statements } = await openConnections({ main: MAIN_MODELS, aux: AUX_MODELS }, suffix, dialect);
  const run = async (name: ConnectionName, sql: readonly string[]): Promise<void> => {
    await connections[name].transaction(async (transaction) => {
      for (const statement of sql) await connections[name].query(statement, { transaction });
    });
  };
  await run('main', schemaOf('main', dialect));
  await run('aux', schemaOf('aux', dialect));
  const reset = async (): Promise<void> => {
    await Promise.all([run('main', seedOf('main', dialect)), run('aux', seedOf('aux', dialect))]);
    statements.length = 0;
  };
  await reset();
  return {
    dialect,
    ...connections,
    statements,
    reset,
    close: async () => {
      await Promise.all([connections.main.close(), connections.aux.close()]);
    },
  };
}

function optionsOf(dialect: TestDialect, database: string): SequelizeOptions {
  if (dialect === 'sqlite') return { dialect, storage: ':memory:' };
  const { port, username } = SERVERS[dialect];
  const password = process.env['HOMOL_DB_PASSWORD'];
  if (!password) throw new Error('HOMOL_DB_PASSWORD is not set.');
  return {
    dialect,
    host: '127.0.0.1',
    port,
    username,
    password,
    database,
    pool: { max: 8 },
    ...DRIVER_OPTIONS[dialect],
  };
}

/** The usual collation of each engine, the same in the three libraries: it ignores case. */
const COLLATIONS: Record<Exclude<TestDialect, 'sqlite'>, string> = {
  postgres: '',
  mysql: ' CHARACTER SET utf8mb4 COLLATE utf8mb4_0900_ai_ci',
  mssql: ' COLLATE SQL_Latin1_General_CP1_CI_AS',
};

async function createDatabases(dialect: Exclude<TestDialect, 'sqlite'>, names: readonly string[]): Promise<void> {
  const admin = new Sequelize({ ...optionsOf(dialect, SERVERS[dialect].admin), logging: false });
  const drop: Record<typeof dialect, (name: string) => string> = {
    postgres: (name) => `DROP DATABASE IF EXISTS ${name} WITH (FORCE)`,
    mysql: (name) => `DROP DATABASE IF EXISTS ${name}`,
    mssql: (name) =>
      `IF DB_ID('${name}') IS NOT NULL BEGIN ALTER DATABASE ${name} SET SINGLE_USER WITH ROLLBACK IMMEDIATE; DROP DATABASE ${name} END`,
  };
  try {
    for (const name of names) {
      await admin.query(drop[dialect](name));
      await admin.query(`CREATE DATABASE ${name}${COLLATIONS[dialect]}`);
    }
  } finally {
    await admin.close();
  }
}
