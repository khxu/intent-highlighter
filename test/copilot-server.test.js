import assert from 'node:assert/strict';
import { afterEach, test } from 'node:test';
import { createCopilotServer } from '../server/copilot-server.js';

const servers = [];

afterEach(async () => {
  await Promise.all(servers.splice(0).map((server) =>
    new Promise((resolve) => server.close(resolve))));
});

const silentLogger = {
  log() {},
  error() {},
};

async function startServer(backend, options = {}) {
  const server = createCopilotServer(backend, {
    logger: silentLogger,
    ...options,
  });
  servers.push(server);
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  return `http://127.0.0.1:${server.address().port}`;
}

test('reports health without starting the backend', async () => {
  const url = await startServer({
    listModels() {
      throw new Error('should not be called');
    },
  });

  const response = await fetch(`${url}/health`);
  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), { status: 'ok' });
});

test('returns available Copilot models', async () => {
  const url = await startServer({
    async listModels() {
      return [{ id: 'test-model', name: 'Test model' }];
    },
  });

  const response = await fetch(`${url}/models`);
  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), {
    models: [{ id: 'test-model', name: 'Test model' }],
  });
});

test('runs intent search with validated input', async () => {
  let received;
  const url = await startServer({
    async complete(input) {
      received = input;
      return '{"matches":[{"text":"matching phrase","rationale":"It matches."}]}';
    },
  });

  const response = await fetch(`${url}/intent-search`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      model: 'test-model',
      query: 'pricing',
      pageText: 'A matching phrase about pricing.',
    }),
  });

  assert.equal(response.status, 200);
  assert.deepEqual(received, {
    model: 'test-model',
    query: 'pricing',
    pageText: 'A matching phrase about pricing.',
  });
  assert.deepEqual(await response.json(), {
    content: '{"matches":[{"text":"matching phrase","rationale":"It matches."}]}',
  });
});

test('logs request and response bodies with a request ID', async () => {
  const entries = [];
  const logger = {
    log(value) {
      entries.push(value);
    },
    error(value) {
      entries.push(value);
    },
  };
  const url = await startServer({
    async complete() {
      return '{"matches":[]}';
    },
  }, { logger });

  const response = await fetch(`${url}/intent-search`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      model: 'test-model',
      query: 'pricing',
      pageText: 'Example page text.',
    }),
  });
  await response.json();

  const output = entries.join('\n');
  assert.match(output, /\[request 1\] --> POST \/intent-search/);
  assert.match(output, /"pageText": "Example page text."/);
  assert.match(output, /\[request 1\] <-- 200 \(\d+ ms\)/);
  assert.match(output, /\\"matches\\":\[\]/);
});

test('rejects web page origins', async () => {
  const url = await startServer({});
  const response = await fetch(`${url}/health`, {
    headers: { Origin: 'https://example.com' },
  });

  assert.equal(response.status, 403);
  assert.deepEqual(await response.json(), { error: 'Origin is not allowed' });
});

test('allows Chromium extension preflight requests', async () => {
  const url = await startServer({});
  const origin = 'chrome-extension://abcdefghijklmnopabcdefghijklmnop';
  const response = await fetch(`${url}/intent-search`, {
    method: 'OPTIONS',
    headers: { Origin: origin },
  });

  assert.equal(response.status, 204);
  assert.equal(response.headers.get('access-control-allow-origin'), origin);
  assert.equal(response.headers.get('access-control-allow-methods'), 'GET, POST, OPTIONS');
});

test('rejects incomplete intent search requests', async () => {
  const url = await startServer({});
  const response = await fetch(`${url}/intent-search`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ model: 'test-model' }),
  });

  assert.equal(response.status, 400);
  assert.deepEqual(await response.json(), {
    error: '"query" must be a non-empty string',
  });
});
