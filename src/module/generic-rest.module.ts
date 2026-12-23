import { Global, Module } from '@nestjs/common';
import type { DynamicModule, FactoryProvider, ModuleMetadata, Provider } from '@nestjs/common';
import { mergeConfig, REST_GENERIC_CONFIG } from '../config/rest-generic.config.js';
import { createRestRuntime } from '../runtime/rest-runtime.js';
import type { RestRuntimeOptions } from '../runtime/rest-runtime.js';
import { RgcCacheService } from '../runtime/rgc-cache.service.js';

/** Everything the library needs from the application; all of it optional. */
export type GenericRestModuleOptions = RestRuntimeOptions;

export interface GenericRestModuleAsyncOptions extends Pick<ModuleMetadata, 'imports'> {
  /** Builds the options from injected providers: a validator, an authorization context, a cache. */
  useFactory: (...dependencies: never[]) => GenericRestModuleOptions | Promise<GenericRestModuleOptions>;
  inject?: FactoryProvider['inject'];
}

const OPTIONS = 'RGC_MODULE_OPTIONS';

/** Makes the configuration and the shared runtime injectable everywhere. Import it once, in the root module. */
@Global()
@Module({})
export class GenericRestModule {
  static forRoot(options: GenericRestModuleOptions = {}): DynamicModule {
    return this.with({ provide: OPTIONS, useValue: options });
  }

  static forRootAsync({ imports = [], inject = [], useFactory }: GenericRestModuleAsyncOptions): DynamicModule {
    return this.with({ provide: OPTIONS, inject, useFactory: useFactory as FactoryProvider['useFactory'] }, imports);
  }

  private static with(options: Provider, imports: NonNullable<ModuleMetadata['imports']> = []): DynamicModule {
    return {
      module: GenericRestModule,
      imports,
      providers: [
        options,
        {
          provide: RgcCacheService,
          useFactory: (given: GenericRestModuleOptions) => new RgcCacheService(createRestRuntime(given)),
          inject: [OPTIONS],
        },
        {
          provide: REST_GENERIC_CONFIG,
          useFactory: (given: GenericRestModuleOptions) => mergeConfig(given.config),
          inject: [OPTIONS],
        },
      ],
      exports: [REST_GENERIC_CONFIG, RgcCacheService],
    };
  }
}
