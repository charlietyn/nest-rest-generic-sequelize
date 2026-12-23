import type { Sequelize } from 'sequelize';
import { detectDriverError } from '../core/database-errors.js';
import type { DriverError, OrmAdapter } from '../core/ports.js';
import { SequelizeMetadata } from './metadata.js';
import { SequelizePivots } from './pivots.js';
import { SequelizeReads } from './reads.js';
import { SequelizeRegistry } from './registry.js';
import { SequelizeTransactions } from './transactions.js';
import { SequelizeWrites } from './writes.js';

export interface SequelizeAdapterOptions {
  /** Instances by connection name. One left out is registered when a model of it is first used. */
  connections?: Readonly<Record<string, Sequelize>> | SequelizeRegistry;
  /** Failures of work done after a commit. */
  onBackgroundError?: (error: unknown) => void;
}

/** Sequelize 6 behind the ports of the core. */
export class SequelizeAdapter implements OrmAdapter {
  readonly connections: SequelizeRegistry;
  readonly metadata: SequelizeMetadata;
  readonly reads: SequelizeReads;
  readonly writes: SequelizeWrites;
  readonly pivots: SequelizePivots;
  readonly transactions: SequelizeTransactions;

  constructor({ connections = {}, onBackgroundError }: SequelizeAdapterOptions = {}) {
    this.connections = connections instanceof SequelizeRegistry ? connections : new SequelizeRegistry(connections);
    this.metadata = new SequelizeMetadata(this.connections);
    this.reads = new SequelizeReads(this.connections, this.metadata);
    this.writes = new SequelizeWrites(this.metadata, this.reads);
    this.pivots = new SequelizePivots(this.connections, this.metadata, this.reads);
    this.transactions = new SequelizeTransactions(this.connections, onBackgroundError);
  }

  /** The driver's error, which Sequelize keeps under `original`. */
  driverError(error: unknown): DriverError | null {
    return detectDriverError(error);
  }
}
