import { Controller } from '@nestjs/common';
import { RestController } from '../base/rest.controller';
import { Product } from './product.model';
import { ProductService } from './product.service';

/** Every endpoint of the resource is inherited. */
@Controller('products')
export class ProductController extends RestController<Product> {
  constructor(service: ProductService) {
    super(service);
  }
}
