import { AsyncLocalStorage } from 'node:async_hooks';
import type { Model, ModelStatic } from 'sequelize';
import { DEFAULT_CONFIG } from '../config/rest-generic.config.js';
import type { RestGenericConfig } from '../config/rest-generic.config.js';
import { exportFilename } from '../core/export.js';
import type { ExportTable } from '../core/export.js';
import type { ReadParams } from '../core/read-params.js';
import { SYSTEM_CONTEXT } from '../core/request-context.js';
import type { RequestContext } from '../core/request-context.js';
import { ResourceService } from '../core/resource-service.js';
import type { BulkResult, ResourceOptions } from '../core/resource-service.js';
import type { Row } from '../core/values.js';
import { runtimeOf } from '../runtime/rest-runtime.js';
import type { RestRuntime } from '../runtime/rest-runtime.js';
import type { RgcCacheService } from '../runtime/rgc-cache.service.js';

export interface ExportFile {
  buffer: Buffer;
  filename: string;
  mimeType: string;
}

type ExportContext = 'exportExcel' | 'exportPdf';

/** Who asked for the export while `exportData` runs: an override only receives the parameters. */
const exporting = new AsyncLocalStorage<{ request: RequestContext; context: ExportContext }>();

/**
 * Service of one Sequelize model. Extend it and pass the injected model:
 *
 *   constructor(@InjectModel(Product) model: typeof Product, @Inject(REST_GENERIC_CONFIG) config, cache: RgcCacheService) {
 *     super(model, config, cache);
 *   }
 */
export abstract class BaseService<M extends Model = Model> extends ResourceService {
  /** The Sequelize model. `model` is its contract definition. */
  readonly sequelizeModel: ModelStatic<M>;
  declare readonly runtime: RestRuntime;

  constructor(
    model: ModelStatic<M>,
    config: RestGenericConfig = DEFAULT_CONFIG,
    cache?: RgcCacheService,
    options: ResourceOptions = {},
  ) {
    super(cache?.runtime ?? runtimeOf(config), model, options);
    this.sequelizeModel = model;
  }

  /** Rows and columns of an export. Override it to add, rename or format columns. */
  async exportData(params: ReadParams): Promise<{ data: Record<string, unknown>[]; columns: string[] }> {
    const { request, context } = exporting.getStore() ?? { request: SYSTEM_CONTEXT, context: 'exportExcel' as const };
    const { rows, columns } = await super.exportTable(params, request, context);
    return { data: [...rows], columns: [...columns] };
  }

  override async exportTable(
    params: ReadParams,
    request: RequestContext = SYSTEM_CONTEXT,
    context: ExportContext = 'exportExcel',
  ): Promise<ExportTable> {
    const { data, columns } = await exporting.run({ request, context }, () => this.exportData(params));
    return { title: 'Worksheet', columns, rows: data };
  }

  /** An .xlsx file. Needs the optional peer `exceljs`. */
  async exportExcel(params: ReadParams, request: RequestContext = SYSTEM_CONTEXT): Promise<ExportFile> {
    const table = await this.exportTable(params, request, 'exportExcel');
    return {
      buffer: await this.runtime.exporter.xlsx(table),
      filename: exportFilename(params.filename, 'excel.xlsx'),
      mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    };
  }

  /** A PDF file. Needs the optional peer `pdfkit`. */
  async exportPdf(params: ReadParams, request: RequestContext = SYSTEM_CONTEXT): Promise<ExportFile> {
    const table = await this.exportTable(params, request, 'exportPdf');
    return {
      buffer: await this.runtime.exporter.pdf(table),
      filename: exportFilename(params.filename, 'pdf_file.pdf'),
      mimeType: 'application/pdf',
    };
  }

  // Names of the PHP library. The controller calls the methods they stand for: override those.

  /** @deprecated Use `list`. */
  list_all(params?: ReadParams, request?: RequestContext): Promise<Row> {
    return this.list(params, request);
  }

  /** @deprecated Use `list`. */
  listAll(params?: ReadParams, request?: RequestContext): Promise<Row> {
    return this.list(params, request);
  }

  /** @deprecated Use `getOne`. */
  get_one(params?: ReadParams, request?: RequestContext): Promise<Row> {
    return this.getOne(params, request);
  }

  /** @deprecated Use `updateMany`. */
  update_multiple(items: unknown, request?: RequestContext): Promise<BulkResult> {
    return this.updateMany(items, request);
  }

  /** @deprecated Use `updateMany`. */
  updateMultiple(items: unknown, request?: RequestContext): Promise<BulkResult> {
    return this.updateMany(items, request);
  }

  /** @deprecated Use `destroyMany`. */
  destroybyid(ids: readonly unknown[]): Promise<{ success: boolean }> {
    return this.destroyMany(ids);
  }

  /** @deprecated Use `destroyMany`. */
  destroyById(ids: readonly unknown[]): Promise<{ success: boolean }> {
    return this.destroyMany(ids);
  }
}
