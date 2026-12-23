import { createCatalogApp } from './app.js';
import type { CatalogApp } from './app.js';
import { openDatabase, testDialect } from './database.js';
import { AUX_MODELS, MAIN_MODELS } from './models.js';
import type { RestRuntimeOptions } from '../../src/index.js';

export interface Answer {
  status: number;
  headers: Headers;
  text: string;
  // Tests read answers of many shapes.
  body: Record<string, never> & { data: Record<string, never>[] };
}

export interface RequestOptions {
  query?: Record<string, unknown> | string;
  body?: unknown;
  rawBody?: string;
  headers?: Record<string, string>;
  /** Id of the caller; `null` sends no credentials. */
  user?: number | null;
}

export interface Client extends CatalogApp {
  readonly baseUrl: string;
  request(method: string, path: string, options?: RequestOptions): Promise<Answer>;
  get(path: string, query?: Record<string, unknown>): Promise<Answer>;
  /** Restores the seed and forgets the cached answers. */
  reset(): Promise<void>;
  close(): Promise<void>;
}

/** Parameters that are not text travel as JSON. */
export function queryString(query: Record<string, unknown> = {}): string {
  const pairs = Object.entries(query).map(([key, value]): [string, string] => [
    key,
    typeof value === 'string' ? value : JSON.stringify(value),
  ]);
  return new URLSearchParams(pairs).toString();
}

export async function startClient(suffix: string, options: RestRuntimeOptions = {}): Promise<Client> {
  const database = await openDatabase(testDialect(), suffix);
  const catalog = await createCatalogApp(database, options);
  await catalog.app.listen(0, '127.0.0.1');
  const baseUrl = await catalog.app.getUrl();
  const request: Client['request'] = async (method, path, { query, body, rawBody, headers, user = 1 } = {}) => {
    const search = typeof query === 'string' ? query : queryString(query);
    const content = rawBody ?? (body === undefined ? undefined : JSON.stringify(body));
    const response = await fetch(`${baseUrl}${path}${search ? `?${search}` : ''}`, {
      method,
      headers: {
        accept: 'application/json',
        ...(content === undefined ? {} : { 'content-type': 'application/json' }),
        ...(user === null ? {} : { authorization: `Bearer user-${user}` }),
        ...headers,
      },
      ...(content === undefined ? {} : { body: content }),
    });
    const text = await response.text();
    return { status: response.status, headers: response.headers, text, body: parsed(text) as Answer['body'] };
  };
  return {
    ...catalog,
    baseUrl,
    request,
    get: (path, query) => request('GET', path, query ? { query } : {}),
    reset: async () => {
      const { metadata } = catalog.runtime.sequelize;
      await catalog.runtime.cache.invalidate([...MAIN_MODELS, ...AUX_MODELS].map((model) => metadata.describe(model)));
      await database.reset();
      catalog.logs.length = 0;
    },
    close: async () => {
      await catalog.app.close();
      await database.close();
    },
  };
}

function parsed(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return text;
  }
}
