/** Request key that selects how a many-to-many relation is attached: `attach`, `bulk_attach`, `sync` or `toggle`. */
export const SCENARIO_PARAM = '_scenario';

/**
 * Express middleware that fixes query parameters, as Laravel's `inject:` middleware.
 *
 *   consumer.apply(injectParams({ _scenario: 'sync' })).forRoutes(...)
 *
 * It chooses the attach mode only: validation scenarios come from the handler, never from the request.
 */
export function injectParams(
  values: Readonly<Record<string, string>>,
): (request: { query?: unknown }, response: unknown, next: () => void) => void {
  return (request, _response, next) => {
    // Express 5 defines `query` as a getter that parses again on every read.
    Object.defineProperty(request, 'query', {
      value: { ...(request.query as Record<string, unknown> | undefined), ...values },
      writable: true,
      enumerable: true,
      configurable: true,
    });
    next();
  };
}
