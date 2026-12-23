import { createCatalogApp } from './app.js';
import { openDatabase, testDialect } from './database.js';
import { AUX_MODELS, MAIN_MODELS } from './models.js';

// Serves the contract's application for contract/run.mjs:
//   TEST_DIALECT=postgres HOMOL_DB_PASSWORD=... node .artifacts/contract/test/contract/server.js 18240
// Any request to the next port restores the seed and forgets the cache.

async function main(): Promise<void> {
  const port = Number(process.argv[2]);
  if (!Number.isInteger(port)) throw new Error('Usage: server.js <port>');
  const database = await openDatabase(testDialect(), `contract_${testDialect()}`);
  const { app, logs, runtime } = await createCatalogApp(database);
  await app.listen(port, '127.0.0.1');
  const { createServer } = await import('node:http');
  createServer((_request, response) => {
    if (process.env['CONTRACT_LOG'] === '1') for (const line of logs.splice(0)) console.error(line);
    const models = [...MAIN_MODELS, ...AUX_MODELS].map((model) => runtime.sequelize.metadata.describe(model));
    Promise.all([database.reset(), runtime.cache.invalidate(models)]).then(
      () => response.end('ok'),
      (error: unknown) => {
        console.error(error);
        response.writeHead(500).end();
      },
    );
  }).listen(port + 1, '127.0.0.1');
  console.log(`ready on ${port}`);
}

void main();
