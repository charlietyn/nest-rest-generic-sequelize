import { Inject, Injectable, Optional } from '@nestjs/common';
import { InjectModel } from '@nestjs/sequelize';
import { BaseService } from '../base/base.service';
import { DEFAULT_CONFIG, REST_GENERIC_CONFIG } from '../config/rest-generic.config';
import type { RestGenericConfig } from '../config/rest-generic.config';
import { RgcCacheService } from '../runtime/rgc-cache.service';
import { Product } from './product.model';

/** Inject the model and forward it. The last argument tunes caching and role rules for this resource. */
@Injectable()
export class ProductService extends BaseService<Product> {
  constructor(
    @InjectModel(Product) model: typeof Product,
    @Optional() @Inject(REST_GENERIC_CONFIG) config?: RestGenericConfig,
    @Optional() cache?: RgcCacheService,
  ) {
    super(model, config ?? DEFAULT_CONFIG, cache, { fieldWriteMode: 'silent' });
  }
}
