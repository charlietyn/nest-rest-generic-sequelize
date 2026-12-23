import cases from './fixtures/golden.json';
import { startClient } from './client.js';
import type { Client } from './client.js';
import { testDialect } from './database.js';
import { ENGINE_DIFFERENCES } from './engine-differences.js';

// Answers recorded from Laravel (rest-generic-class 3.2.0) on PostgreSQL, the same cases the core
// checks in its own tests. Those an engine cannot answer alike are listed with their reason.

interface Step {
  method: string;
  path: string;
  query?: Record<string, unknown>;
  rawQuery?: string;
  body?: unknown;
  rawBody?: string;
  headers?: Record<string, string>;
  auth?: string;
  status: number;
  expected: unknown;
}

const USERS = ['ada', 'bruno', 'chloe', 'dario'];
const differences = ENGINE_DIFFERENCES[testDialect()];

let client: Client;
beforeAll(async () => {
  client = await startClient('golden');
}, 60_000);
afterAll(() => client.close());
beforeEach(() => client.reset());

/** Random ids, times and the port are the only parts that change between runs. */
function normalise(value: unknown, path = ''): unknown {
  if (Array.isArray(value)) return value.map((item, index) => normalise(item, `${path}.${index}`));
  if (typeof value === 'object' && value !== null) {
    return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, normalise(item, path ? `${path}.${key}` : key)]));
  }
  if (typeof value !== 'string') return value;
  if (/^error\.id$|^meta\.note$/.test(path)) return value.replace(/[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}/, '<uuid>');
  if (/^(error\.)?timestamp$/.test(path)) return value.replace(/^\d{4}-\d\d-\d\dT[\d:.]+(Z|[+-]\d\d:\d\d)$/, '<iso-datetime>');
  return value.replace(client.baseUrl, '<base>');
}

async function send({ method, path, query, rawQuery, body, rawBody, headers, auth = 'ada@example.test' }: Step) {
  const bearer: Record<string, string> = auth.startsWith('bearer:') ? { authorization: `Bearer ${auth.slice(7)}` } : {};
  const known = USERS.indexOf(auth.split('@', 1)[0] ?? '') + 1;
  const answer = await client.request(method, path, {
    ...(rawQuery === undefined ? (query ? { query } : {}) : { query: rawQuery }),
    ...(body === undefined ? {} : { body }),
    ...(rawBody === undefined ? {} : { rawBody }),
    headers: { ...bearer, ...headers },
    user: known || null,
  });
  return { status: answer.status, body: answer.text === '' ? null : normalise(answer.body) };
}

describe(`answers recorded from Laravel, on ${testDialect()}`, () => {
  const all = (cases as { id: string; steps: Step[] }[]).map(({ id, steps }) => [id, steps] as const);

  it.each(all.filter(([id]) => !(id in differences)))('%s', async (_id, steps) => {
    for (const step of steps) expect(await send(step)).toEqual({ status: step.status, body: step.expected });
  });

  it('lists as different only cases that are', async () => {
    const equal: string[] = [];
    for (const [id, steps] of all.filter(([name]) => name in differences)) {
      await client.reset();
      let same = true;
      for (const step of steps) {
        const answer = JSON.stringify(sorted(await send(step)));
        same &&= answer === JSON.stringify(sorted({ status: step.status, body: step.expected }));
      }
      if (same) equal.push(id);
    }
    expect(equal).toEqual([]);
  }, 60_000);
});

function sorted(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(sorted);
  if (typeof value !== 'object' || value === null) return value;
  return Object.fromEntries(Object.entries(value).sort(([a], [b]) => a.localeCompare(b)).map(([key, item]) => [key, sorted(item)]));
}
