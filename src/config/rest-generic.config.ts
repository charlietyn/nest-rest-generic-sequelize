import { DEFAULT_CORE_CONFIG, resolveCoreConfig } from '../core/config.js';
import type { CoreConfig, CoreConfigInput } from '../core/config.js';

/** Limits and defaults of the library: the TypeScript form of `config/rest-generic-class.php`. */
export type RestGenericConfig = CoreConfig;

/** Public configuration overrides; each section can be supplied partially. */
export type RestGenericConfigInput = CoreConfigInput;

/** Injection token of the resolved configuration. */
export const REST_GENERIC_CONFIG = 'REST_GENERIC_CONFIG';

export const DEFAULT_CONFIG: RestGenericConfig = DEFAULT_CORE_CONFIG;

/** Completes a partial configuration with the defaults. */
export function mergeConfig(partial?: RestGenericConfigInput): RestGenericConfig {
  return resolveCoreConfig(partial);
}
