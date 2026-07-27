import { createServer } from 'node:http';
import { pathToFileURL } from 'node:url';
import { CopilotBackend } from './copilot-backend.js';

const DEFAULT_HOST = '127.0.0.1';
const DEFAULT_PORT = 3030;
const MAX_BODY_BYTES = 64 * 1024;
const EXTENSION_ORIGIN = /^chrome-extension:\/\/[a-p]{32}$/;

function isAllowedOrigin(origin) {
  return !origin || EXTENSION_ORIGIN.test(origin);
}

function writeJson(response, status, value, origin) {
  const body = JSON.stringify(value);
  const headers = {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': Buffer.byteLength(body),
    'Cache-Control': 'no-store',
  };
  if (origin && isAllowedOrigin(origin)) {
    headers['Access-Control-Allow-Origin'] = origin;
    headers.Vary = 'Origin';
  }
  response.writeHead(status, headers);
  response.end(body);
}

function formatLogValue(value) {
  return JSON.stringify(value, null, 2);
}

async function readJson(request) {
  let size = 0;
  const chunks = [];

  for await (const chunk of request) {
    size += chunk.length;
    if (size > MAX_BODY_BYTES) {
      const error = new Error('Request body is too large');
      error.status = 413;
      throw error;
    }
    chunks.push(chunk);
  }

  try {
    return JSON.parse(Buffer.concat(chunks).toString('utf8'));
  } catch {
    const error = new Error('Request body must be valid JSON');
    error.status = 400;
    throw error;
  }
}

function requireString(body, field, maxLength) {
  const value = body?.[field];
  if (typeof value !== 'string' || !value.trim()) {
    const error = new Error(`"${field}" must be a non-empty string`);
    error.status = 400;
    throw error;
  }
  if (value.length > maxLength) {
    const error = new Error(`"${field}" exceeds the ${maxLength}-character limit`);
    error.status = 400;
    throw error;
  }
  return value.trim();
}

export function createCopilotServer(
  backend = new CopilotBackend(),
  {
    logger = console,
    logBodies = process.env.INTENT_HIGHLIGHTER_LOG_BODIES !== '0',
  } = {},
) {
  let nextRequestId = 1;

  return createServer(async (request, response) => {
    const requestId = nextRequestId++;
    const startedAt = Date.now();
    const origin = request.headers.origin;
    const prefix = () => `[${new Date().toISOString()}] [request ${requestId}]`;
    const respond = (status, value) => {
      const duration = Date.now() - startedAt;
      logger.log(`${prefix()} <-- ${status} (${duration} ms)`);
      if (logBodies) logger.log(formatLogValue(value));
      writeJson(response, status, value, origin);
    };

    logger.log(`${prefix()} --> ${request.method} ${request.url}`);
    logger.log(formatLogValue({
      origin: origin || null,
      contentType: request.headers['content-type'] || null,
    }));

    if (!isAllowedOrigin(origin)) {
      respond(403, { error: 'Origin is not allowed' });
      return;
    }

    if (request.method === 'OPTIONS') {
      const duration = Date.now() - startedAt;
      response.writeHead(204, {
        'Access-Control-Allow-Origin': origin,
        'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
        'Access-Control-Allow-Headers': 'Content-Type',
        'Access-Control-Max-Age': '600',
        Vary: 'Origin',
      });
      response.end();
      logger.log(`${prefix()} <-- 204 (${duration} ms)`);
      return;
    }

    try {
      if (request.method === 'GET' && request.url === '/health') {
        respond(200, { status: 'ok' });
        return;
      }

      if (request.method === 'GET' && request.url === '/models') {
        const models = await backend.listModels();
        respond(200, { models });
        return;
      }

      if (request.method === 'POST' && request.url === '/intent-search') {
        if (request.headers['content-type']?.split(';')[0] !== 'application/json') {
          const error = new Error('Content-Type must be application/json');
          error.status = 415;
          throw error;
        }
        const body = await readJson(request);
        if (logBodies) {
          logger.log(`${prefix()} request body`);
          logger.log(formatLogValue(body));
        }
        const model = requireString(body, 'model', 200);
        const query = requireString(body, 'query', 500);
        const pageText = requireString(body, 'pageText', 5_000);
        const content = await backend.complete({ model, query, pageText });
        respond(200, { content });
        return;
      }

      respond(404, { error: 'Not found' });
    } catch (error) {
      const status = Number.isInteger(error.status) ? error.status : 500;
      const message = status === 500
        ? `Copilot SDK error: ${error.message}`
        : error.message;
      if (status === 500) logger.error(`${prefix()} ${error.stack || error.message}`);
      respond(status, { error: message });
    }
  });
}

async function main() {
  const backend = new CopilotBackend();
  const server = createCopilotServer(backend);
  const host = process.env.INTENT_HIGHLIGHTER_HOST || DEFAULT_HOST;
  const port = Number(process.env.INTENT_HIGHLIGHTER_PORT || DEFAULT_PORT);

  server.listen(port, host, () => {
    console.log(`Intent Highlighter Copilot server listening on http://${host}:${port}`);
    if (process.env.INTENT_HIGHLIGHTER_LOG_BODIES !== '0') {
      console.log('Request and response bodies are logged; page text will appear below.');
    }
  });

  let stopping = false;
  const shutdown = async () => {
    if (stopping) return;
    stopping = true;
    server.close();
    await backend.stop();
  };
  process.once('SIGINT', shutdown);
  process.once('SIGTERM', shutdown);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((error) => {
    console.error(error);
    process.exitCode = 1;
  });
}
