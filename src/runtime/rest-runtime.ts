import type { Sequelize } from 'sequelize';
import { SequelizeAdapter } from '../adapter/sequelize-adapter.js';
import { SequelizeRegistry } from '../adapter/registry.js';
import type { RestGenericConfig } from '../config/rest-generic.config.js';
import type { CacheStore } from '../core/cache.js';
import { createCoreRuntime } from '../core/runtime.js';
import type { CoreRuntime, CoreRuntimeOptions } from '../core/runtime.js';

export interface RestRuntimeOptions extends Omit<CoreRuntimeOptions, 'adapter' | 'cacheStore'> {
  /** Instances by connection name. One left out is registered when a model of it is first used. */
  connections?: Readonly<Record<string, Sequelize>> | SequelizeRegistry;
  /** Any store; a synchronous one is accepted too. In memory by default. */
  cacheStore?: RgcCacheStore;
}

/** The core's collaborators plus the Sequelize adapter they work on. */
export interface RestRuntime extends CoreRuntime {
  readonly sequelize: SequelizeAdapter;
}

/** Cache store whose methods may answer directly or with a promise. */
export interface RgcCacheStore {
  get(key: string): unknown;
  /** `ttlSeconds` 0 means no expiry. */
  set(key: string, value: unknown, ttlSeconds?: number): unknown;
}

/** Builds the runtime of an application. Services share one: it holds the cache and the metadata. */
export function createRestRuntime({ connections, cacheStore, ...options }: RestRuntimeOptions = {}): RestRuntime {
  const sequelize = new SequelizeAdapter({
    ...(connections ? { connections } : {}),
    ...(options.onBackgroundError ? { onBackgroundError: options.onBackgroundError } : {}),
  });
  const runtime = createCoreRuntime({
    ...options,
    adapter: sequelize,
    ...(cacheStore ? { cacheStore: asynchronous(cacheStore) } : {}),
  });
  return { ...runtime, sequelize };
}

const shared = new WeakMap<RestGenericConfig, RestRuntime>();

/** Runtime of the services built without the module: one per configuration object. */
export function runtimeOf(config: RestGenericConfig): RestRuntime {
  const known = shared.get(config);
  if (known) return known;
  const runtime = createRestRuntime({ config });
  shared.set(config, runtime);
  return runtime;
}

function asynchronous(store: RgcCacheStore): CacheStore {
  return {
    get: (key) => Promise.resolve(store.get(key)),
    set: async (key, value, ttlSeconds) => {
      await store.set(key, value, ttlSeconds);
    },
  };
}
