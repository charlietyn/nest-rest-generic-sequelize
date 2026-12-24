import 'reflect-metadata';
import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpException,
  Inject,
  Module,
  NotFoundException,
  Param,
  Post,
  Put,
  Req,
  UseGuards,
} from '@nestjs/common';
import type { CanActivate, ExecutionContext, INestApplication, LoggerService, Type } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import {
  arrayCount,
  BaseService,
  createRestRuntime,
  DatabaseRules,
  GenericRestModule,
  REST_ENDPOINTS,
  RestController,
  RestEndpoint,
  RestExceptionFilter,
  RgcCacheService,
  useLaravelBodies,
  UserRelationRoutes,
  validateRules,
} from '../../src/index.js';
import type {
  CacheOptions,
  FieldWriteMode,
  HttpRequest,
  RestControllerOptions,
  RestRuntime,
  RestRuntimeOptions,
  SequelizeModel,
  ValidationRule,
} from '../../src/index.js';
import type { TestDatabase } from './database.js';
import { CatalogValidator } from './laravel-rules.js';
import {
  AuditNotes,
  Categories,
  ProductPrices,
  Products,
  Reviews,
  Skills,
  Tags,
  UserProfiles,
  Users,
} from './models.js';
import { catalogRules } from './rules.js';
import { seed } from './schema.js';

/** Identity from `Authorization: Bearer user-<id>`, the token of the login below. */
class BearerGuard implements CanActivate {
  canActivate(context: ExecutionContext): boolean {
    const request = context.switchToHttp().getRequest<{ headers: Record<string, string | undefined>; user?: unknown }>();
    const id = /^Bearer user-(\d+)$/.exec(request.headers['authorization'] ?? '')?.[1];
    if (id === undefined) {
      const [message, context_] = request.headers['authorization']
        ? ['Invalid token structure', 'jwt_verification']
        : ['Authentication required', 'missing_credentials'];
      throw new HttpException({ error: 'AUTHENTICATION_FAILED', message, context: context_ }, 401);
    }
    request.user = { id: Number(id) };
    return true;
  }
}

interface ResourceDeclaration extends RestControllerOptions {
  path: string;
  model: SequelizeModel;
  cache?: CacheOptions;
}

const PRODUCT_RELATIONS = {
  product_prices: { relation: 'productPrices' },
  reviews: { reparent: true },
  tags: { pivotColumns: ['position', 'is_primary'] },
} as const;

const RESOURCES: readonly ResourceDeclaration[] = [
  { path: 'catalog/products', model: Products, relations: PRODUCT_RELATIONS },
  { path: 'catalog/categories', model: Categories, relations: { categories: {}, products: {} } },
  { path: 'catalog/tags', model: Tags },
  { path: 'catalog/reviews', model: Reviews },
  { path: 'catalog/skills', model: Skills },
  { path: 'catalog/user-profiles', model: UserProfiles },
  { path: 'catalog/product-prices', model: ProductPrices },
  { path: 'catalog/audit-notes', model: AuditNotes },
  { path: 'rgc/categories', model: Categories },
  { path: 'rgc/users', model: Users },
  { path: 'rgc/cached/tags', model: Tags, cache: { enabled: true, ttl: 300 } },
];

class CatalogService extends BaseService {}

interface ServiceOptions {
  cache?: CacheOptions;
  fieldWriteMode?: FieldWriteMode;
}

/** `shared` comes from the library's module: every service of the application uses the same one. */
const service = (shared: RgcCacheService, model: SequelizeModel, options: ServiceOptions = {}): CatalogService =>
  new CatalogService(model, shared.runtime.config, shared, options);

type RuleFixtures = Readonly<Record<string, Readonly<Record<string, readonly ValidationRule[]>>>>;

function ruleFixtures(rules: DatabaseRules): RuleFixtures {
  const pivot = { model: Products, relation: 'tags', owner: 1, column: 'name' };
  const slug = { model: Categories, column: 'slug', arrayKey: 'categories', conditions: { parent_id: 1 } };
  return {
    'array-count-between': { items: [arrayCount({ min: 2, max: 3 })] },
    'array-count-min': { items: [arrayCount({ min: 2 })] },
    'array-count-max': { items: [arrayCount({ max: 2 })] },
    'array-count-exact': { items: [arrayCount({ min: 2, max: 2 })] },
    'ids-exist': { ids: [rules.idsExist({ model: Products })] },
    'ids-exist-active': { ids: [rules.idsExist({ model: Products, conditions: { is_active: true } })] },
    'ids-exist-soft': { ids: [rules.idsExistNotDeleted({ model: Products })] },
    'ids-not-deleted': { ids: [rules.idsExistNotDeleted({ model: Products })] },
    'ids-any-status': { ids: [rules.idsExistWithAnyStatus({ model: Products, statuses: ['active', 'draft'] })] },
    'ids-date-range': {
      ids: [
        rules.idsExistWithDateRange({
          model: Products,
          dateColumn: 'released_on',
          startDate: '2024-01-01',
          endDate: '2024-12-31',
        }),
      ],
    },
    'ids-custom-query': {
      ids: [
        rules.idsMatching({
          model: Products,
          where: { kind: 'condition', column: 'stock', operator: 'gt', value: 0 },
        }),
      ],
    },
    'unique-composite': { 'categories.*.slug': [rules.uniqueCompositeInArray(slug)] },
    'unique-composite-ignore': {
      'categories.*.slug': [rules.uniqueCompositeInArray({ ...slug, ignoreField: 'id' })],
    },
    'unique-in-pivot': { name: [rules.uniqueInPivot(pivot)] },
    'unique-in-pivot-array': {
      'tags.*.name': [rules.uniqueInPivotArray({ ...pivot, arrayKey: 'tags', ignoreField: 'id' })],
    },
  };
}

function controllers(): Type[] {
  const resource = ({ path, model, cache: caching, ...options }: ResourceDeclaration): Type => {
    @UseGuards(BearerGuard)
    @Controller(`admin/${path}`)
    class Resource extends RestController {
      constructor(@Inject(RgcCacheService) shared: RgcCacheService) {
        super(service(shared, model, caching ? { cache: caching } : {}), options);
      }
    }
    return Resource;
  };

  @UseGuards(BearerGuard)
  @Controller('admin/catalog/users')
  @UserRelationRoutes('skills')
  class UsersController extends RestController {
    constructor(@Inject(RgcCacheService) shared: RgcCacheService) {
      super(service(shared, Users), {
        relations: {
          skills: { pivotColumns: ['level', 'certified', 'note'] },
          user_profiles: { relation: 'userProfiles' },
          reviews: {},
        },
      });
    }
  }

  @UseGuards(BearerGuard)
  @Controller('admin/rgc/products')
  class LibraryProducts extends RestController {
    private readonly silent: CatalogService;
    private readonly strict: CatalogService;

    constructor(@Inject(RgcCacheService) shared: RgcCacheService) {
      // The library's own routes: assignments, not records.
      const tags = { ...PRODUCT_RELATIONS.tags, writes: 'links' } as const;
      super(service(shared, Products), { relations: { ...PRODUCT_RELATIONS, tags, reviews: { writes: 'links' } } });
      this.silent = service(shared, Products, { fieldWriteMode: 'silent' });
      this.strict = service(shared, Products, { fieldWriteMode: 'strict' });
    }

    @Put(':id/role-silent')
    @RestEndpoint(REST_ENDPOINTS.update)
    roleSilent(@Req() request: HttpRequest, @Param('id') id: string): Promise<unknown> {
      return this.silent.update(id, request.body, this.context(request));
    }

    @Put(':id/role-strict')
    @RestEndpoint(REST_ENDPOINTS.update)
    async roleStrict(@Req() request: HttpRequest, @Param('id') id: string): Promise<unknown> {
      return this.strict.update(id, request.body, this.context(request));
    }
  }

  @Controller('admin')
  class LibraryRules {
    private readonly fixtures: RuleFixtures;

    constructor(@Inject(RgcCacheService) shared: RgcCacheService) {
      this.fixtures = ruleFixtures(new DatabaseRules(shared.runtime.adapter));
    }

    @Get('catalog')
    root(): unknown {
      return { message: 'catalog' };
    }

    @Post('rgc/rules/:rule')
    @HttpCode(200)
    async check(@Param('rule') name: string, @Body() body: Record<string, unknown> | undefined): Promise<unknown> {
      const checks = this.fixtures[name];
      if (!checks) throw new NotFoundException();
      await validateRules(body ?? {}, checks);
      return { success: true };
    }
  }

  /** Signs in the account of the seed. */
  @Controller('admin')
  class Login {
    @Post('login')
    @HttpCode(200)
    async login(@Body() body: { email?: unknown; password?: unknown }): Promise<unknown> {
      const { email, password } = body;
      const user = typeof email === 'string' ? await Users.findOne({ where: { email } }) : null;
      if (!user || password !== seed.credentials.password) throw new HttpException({ message: 'Unauthorized' }, 401);
      return { token: `user-${user.id}` };
    }
  }

  return [LibraryRules, Login, UsersController, LibraryProducts, ...RESOURCES.map(resource)];
}

export interface CatalogApp {
  app: INestApplication;
  runtime: RestRuntime;
  database: TestDatabase;
  validator: CatalogValidator;
  /** Lines the server logged: what a client must not see. */
  logs: string[];
}

/** The contract's application on Sequelize models: two connections, the library's module, real HTTP. */
export async function createCatalogApp(database: TestDatabase, options: RestRuntimeOptions = {}): Promise<CatalogApp> {
  const connections = { default: database.main, aux: database.aux };
  // Rules are resolved per request, so they can read through a runtime of their own.
  const validator = new CatalogValidator(createRestRuntime({ connections }).adapter, catalogRules);
  // The recorded Laravel routes carry no `role.filter` middleware, except the two that set their own mode.
  const settings: RestRuntimeOptions = { validator, userModel: Users, fieldWriteMode: 'off', ...options, connections };
  const logs: string[] = [];
  const record = (...values: unknown[]): void => void logs.push(values.map(String).join(' '));
  const logger: LoggerService = { log: () => undefined, warn: record, error: record };

  @Module({ imports: [GenericRestModule.forRoot(settings)], controllers: controllers() })
  class CatalogModule {}

  const app = await NestFactory.create(CatalogModule, { logger });
  useLaravelBodies(app);
  const { runtime } = app.get(RgcCacheService);
  app.useGlobalFilters(new RestExceptionFilter({ driverError: (error) => runtime.sequelize.driverError(error) }));
  return { app, runtime, database, validator, logs };
}
