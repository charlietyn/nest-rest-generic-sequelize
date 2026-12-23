/** Public API of @charlietyn/nest-rest-sequelize. */

// The shared core. The names declared below replace the core's own of the same name.
export * from './core/index.js';

// Sequelize adapter
export * from './adapter/index.js';

// Base classes
export { BaseModel, getDeclaredRelations, getStatic } from './base/base.model.js';
export { BaseService } from './base/base.service.js';
export type { ExportFile } from './base/base.service.js';
export { RestController } from './base/rest.controller.js';

// Module and configuration
export { GenericRestModule } from './module/generic-rest.module.js';
export type { GenericRestModuleAsyncOptions, GenericRestModuleOptions } from './module/generic-rest.module.js';
export { DEFAULT_CONFIG, mergeConfig, REST_GENERIC_CONFIG } from './config/rest-generic.config.js';
export type { RestGenericConfig, RestGenericConfigInput } from './config/rest-generic.config.js';
export { createRestRuntime } from './runtime/rest-runtime.js';
export type { RestRuntime, RestRuntimeOptions, RgcCacheStore } from './runtime/rest-runtime.js';
export { RgcCacheService } from './runtime/rgc-cache.service.js';

// Relations of a controller
export type {
  ManyToManyConfig,
  ManyToManyConfigMap,
  OneToManyConfig,
  OneToManyConfigMap,
  RelationMutationConfig,
} from './relations/relation-config.js';
export { injectParams, SCENARIO_PARAM } from './relations/inject-params.js';

// Role guard
export { Roles, ROLES_KEY, RolesGuard } from './security/roles.guard.js';
