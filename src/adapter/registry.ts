import type { ModelStatic, Model, Sequelize } from 'sequelize';
import { CoreConfigurationError } from '../core/errors.js';
import type { ModelRef, PivotDefinition } from '../core/metadata.js';
import type { ConnectionInfo, ConnectionRegistry, Dialect } from '../core/ports.js';

export type SequelizeModel = ModelStatic<Model>;

/** Name of the connection registered without one, as `@nestjs/sequelize` does. */
export const DEFAULT_CONNECTION = 'default';

const DIALECTS: Readonly<Record<string, { dialect: Dialect; maxParameters: number }>> = {
  postgres: { dialect: 'postgres', maxParameters: 65_535 },
  mysql: { dialect: 'mysql', maxParameters: 65_535 },
  mariadb: { dialect: 'mariadb', maxParameters: 65_535 },
  mssql: { dialect: 'mssql', maxParameters: 2_100 },
  sqlite: { dialect: 'sqlite', maxParameters: 32_766 },
};

/**
 * Sequelize instances by name, and the models each one holds.
 *
 * A model always runs on the instance it was initialised on, so the registry never chooses a
 * connection: it only gives a name to the one the model already has.
 */
export class SequelizeRegistry implements ConnectionRegistry {
  private readonly instances = new Map<string, Sequelize>();
  private readonly names = new WeakMap<Sequelize, string>();

  constructor(connections: Readonly<Record<string, Sequelize>> = {}) {
    for (const [name, sequelize] of Object.entries(connections)) this.register(name, sequelize);
  }

  register(name: string, sequelize: Sequelize): void {
    const current = this.instances.get(name);
    if (current === sequelize) return;
    if (current) throw new CoreConfigurationError(`Connection '${name}' is already registered.`);
    const known = this.names.get(sequelize);
    if (known !== undefined) throw new CoreConfigurationError(`Connection '${name}' is already registered as '${known}'.`);
    assertSupported(name, sequelize);
    this.instances.set(name, sequelize);
    this.names.set(sequelize, name);
  }

  describe(connection: string): ConnectionInfo {
    return { name: connection, ...dialectOf(this.get(connection)) };
  }

  get(connection: string): Sequelize {
    const sequelize = this.instances.get(connection);
    if (!sequelize) throw new CoreConfigurationError(`Unknown connection '${connection}'.`);
    return sequelize;
  }

  /**
   * Name of an instance. One that was not registered takes the `name` of its options (what
   * `SequelizeModule.forRoot({ name })` sets); if another instance has it, a number is added.
   */
  nameOf(sequelize: Sequelize): string {
    const known = this.names.get(sequelize);
    if (known !== undefined) return known;
    const { name } = (sequelize as unknown as { options: { name?: unknown } }).options;
    const base = typeof name === 'string' && name !== '' ? name : DEFAULT_CONNECTION;
    let candidate = base;
    for (let index = 2; this.instances.has(candidate); index += 1) candidate = `${base}#${index}`;
    this.register(candidate, sequelize);
    return candidate;
  }

  /** The Sequelize model a reference stands for: the class itself, or the name it is registered under. */
  modelOf(ref: ModelRef): SequelizeModel {
    if (typeof ref !== 'string') {
      const model = ref as Partial<SequelizeModel>;
      if (typeof ref !== 'function' || typeof model.getAttributes !== 'function') {
        throw new CoreConfigurationError('A model reference must be a Sequelize model class or its name.');
      }
      if (!model.sequelize) {
        throw new CoreConfigurationError(`Model ${ref.name} is not initialised on any Sequelize instance.`);
      }
      return ref as SequelizeModel;
    }
    const found = [...this.instances.values()].flatMap((sequelize) =>
      Object.prototype.hasOwnProperty.call(sequelize.models, ref) ? [sequelize.models[ref] as SequelizeModel] : [],
    );
    const [model, another] = found;
    if (!model) throw new CoreConfigurationError(`Unknown model '${ref}'.`);
    if (another) throw new CoreConfigurationError(`Model '${ref}' exists on several connections: refer to it by class.`);
    return model;
  }

  /** The model of a pivot table: the one it declares or the one that maps the same table there. */
  pivotModel({ ref, connection, table, schema }: PivotDefinition): SequelizeModel | null {
    if (ref !== undefined) return this.modelOf(ref);
    const models = Object.values(this.get(connection).models) as SequelizeModel[];
    const found = models.find((model) => {
      const name = model.getTableName();
      return typeof name === 'string' ? name === table && !schema : name.tableName === table && name.schema === schema;
    });
    return found ?? null;
  }
}

function dialectOf(sequelize: Sequelize): { dialect: Dialect; maxParameters: number } {
  const name = sequelize.getDialect();
  const known = DIALECTS[name];
  if (!known) throw new CoreConfigurationError(`The '${name}' dialect is not supported.`);
  return known;
}

/** Dates are exchanged in UTC. Another session time zone would shift every one of them. */
function assertSupported(name: string, sequelize: Sequelize): void {
  dialectOf(sequelize);
  const { timezone } = (sequelize as unknown as { options: { timezone?: string } }).options;
  if (timezone !== undefined && !/^([+-]00:?00|UTC|Etc\/UTC|Z)$/i.test(timezone)) {
    throw new CoreConfigurationError(`Connection '${name}' must keep Sequelize's UTC time zone, not '${timezone}'.`);
  }
}
