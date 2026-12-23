import type { Transaction } from 'sequelize';
import type { TransactionHandle, TransactionPort } from '../core/ports.js';
import { CommitQueue } from '../core/transactions.js';
import type { SequelizeRegistry } from './registry.js';

/** Sequelize transactions, one per connection. Work for after the commit runs only if it happens. */
export class SequelizeTransactions implements TransactionPort {
  constructor(
    private readonly registry: SequelizeRegistry,
    private readonly onBackgroundError?: (error: unknown) => void,
  ) {}

  async run<T>(
    connection: string,
    work: (tx: TransactionHandle) => Promise<T>,
    parent?: TransactionHandle,
  ): Promise<T> {
    if (parent) {
      nativeTransaction(connection, parent);
      return work(parent);
    }
    const queue = new CommitQueue(this.onBackgroundError);
    const result = await this.registry
      .get(connection)
      .transaction((transaction) => work(queue.handle(connection, transaction)));
    await queue.flush();
    return result;
  }
}

/** Sequelize's transaction inside a handle. One of another connection would escape its rollback. */
export function nativeTransaction(connection: string, tx?: TransactionHandle): Transaction | undefined {
  if (!tx) return undefined;
  if (tx.connection !== connection) {
    throw new Error(`A transaction of '${tx.connection}' cannot be used on '${connection}'.`);
  }
  return tx.native as Transaction;
}
