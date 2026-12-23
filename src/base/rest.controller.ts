import type { Model } from 'sequelize';
import type { RelationEndpoints } from '../core/relation-service.js';
import { RestController as CoreRestController } from '../core/rest-controller.js';
import type { RestControllerOptions } from '../core/rest-controller.js';
import { relationEndpoints } from '../relations/relation-config.js';
import type { ManyToManyConfigMap, OneToManyConfigMap } from '../relations/relation-config.js';
import type { BaseService } from './base.service.js';

/**
 * Every endpoint of a resource.
 *
 *   @Controller('products')
 *   export class ProductController extends RestController<Product> {
 *     constructor(service: ProductService) { super(service); }
 *   }
 *
 * Relations served under `/:parent_id/:relation` come from the two maps below or from
 * `options.relations`; none is served by default.
 */
export abstract class RestController<M extends Model = Model> extends CoreRestController {
  /** One-to-many relations by their route segment. */
  protected oneToManyConfig?: OneToManyConfigMap;

  /** Many-to-many relations by their route segment. */
  protected manyToManyConfig?: ManyToManyConfigMap;

  constructor(
    protected override readonly service: BaseService<M>,
    options: RestControllerOptions = {},
  ) {
    // The maps are fields of the subclass: they do not exist until this constructor returns.
    super(service, { ...options, relations: whenRead(() => this.configuredRelations(options.relations)) });
  }

  private configuredRelations(declared: RelationEndpoints = {}): RelationEndpoints {
    const { runtime, sequelizeModel } = this.service;
    const maps = { oneToMany: this.oneToManyConfig, manyToMany: this.manyToManyConfig };
    return { ...relationEndpoints(runtime.sequelize, sequelizeModel, maps), ...declared };
  }
}

/** An object whose keys are computed the first time one is looked up. */
function whenRead(read: () => RelationEndpoints): RelationEndpoints {
  let endpoints: RelationEndpoints | undefined;
  const resolved = (): RelationEndpoints => (endpoints ??= read());
  return new Proxy<RelationEndpoints>(
    {},
    {
      get: (_target, name) => Reflect.get(resolved(), name) as unknown,
      has: (_target, name) => Reflect.has(resolved(), name),
      ownKeys: () => Reflect.ownKeys(resolved()),
      getOwnPropertyDescriptor: (_target, name) => Reflect.getOwnPropertyDescriptor(resolved(), name),
    },
  );
}
