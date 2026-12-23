import type { ModelRef } from '../core/metadata.js';
import type { RestRuntime } from './rest-runtime.js';

/**
 * What services share in an application: the cache, the adapter, the validator. Generated services
 * inject it under this name and pass it to `super(model, config, cache)`.
 */
export class RgcCacheService {
  constructor(readonly runtime: RestRuntime) {}

  /** Discards the cached reads of these models, for writes made outside the library. Call it after the commit. */
  invalidate(...models: readonly ModelRef[]): Promise<void> {
    const { cache, sequelize } = this.runtime;
    return cache.invalidate(models.map((model) => sequelize.metadata.describe(model)));
  }
}
