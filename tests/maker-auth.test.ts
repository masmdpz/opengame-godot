import assert from 'node:assert/strict';
import test from 'node:test';
import { request as httpRequest } from 'node:http';
import { startServer } from '../server.ts';
import {
  authorizeMakerRequest,
  isLoopbackRequest,
  type MakerAuthRequest,
} from '../shared/maker-auth.ts';
import { fixture } from './fixtures.ts';

const TEST_TOKEN = 'om_mcp_0123456789abcdef0123456789abcdef';

function mockRequest(overrides: {
  host?: string;
  authorization?: string;
  remoteAddress?: string | undefined;
}): MakerAuthRequest {
  return {
    headers: {
      ...(overrides.host !== undefined ? { host: overrides.host } : {}),
      ...(overrides.authorization !== undefined ? { authorization: overrides.authorization } : {}),
    },
    socket: { remoteAddress: overrides.remoteAddress },
  };
}

test('maker auth allows loopback requests without a token', () => {
  assert.deepEqual(
    authorizeMakerRequest(mockRequest({ host: '127.0.0.1:4173', remoteAddress: '127.0.0.1' }), {}),
    { ok: true, via: 'loopback' },
  );
  assert.deepEqual(
    authorizeMakerRequest(mockRequest({ host: 'localhost:4173', remoteAddress: '127.0.0.1' }), {}),
    { ok: true, via: 'loopback' },
  );
  assert.deepEqual(
    authorizeMakerRequest(mockRequest({ host: '[::1]:4173', remoteAddress: '::1' }), {}),
    { ok: true, via: 'loopback' },
  );
  // No socket information (test doubles): the Host header is the only signal.
  assert.equal(isLoopbackRequest({ headers: { host: '127.0.0.1:4173' } }), true);
});

test('maker auth is fail-closed when Host and socket disagree', () => {
  const env = { OPENGAME_MCP_TOKEN: TEST_TOKEN };
  // Spoofed loopback Host from a remote socket still requires a token.
  assert.deepEqual(
    authorizeMakerRequest(mockRequest({ host: '127.0.0.1:4173', remoteAddress: '203.0.113.10' }), env),
    { ok: false, status: 401, error: 'MAKER_UNAUTHORIZED', message: 'Invalid or missing Maker Bearer token.' },
  );
  // Loopback socket with a non-loopback Host still requires a token.
  assert.deepEqual(
    authorizeMakerRequest(mockRequest({ host: 'example.com', remoteAddress: '127.0.0.1' }), env),
    { ok: false, status: 401, error: 'MAKER_UNAUTHORIZED', message: 'Invalid or missing Maker Bearer token.' },
  );
});

test('maker auth rejects remote requests without a configured token', () => {
  const result = authorizeMakerRequest(
    mockRequest({ host: 'example.com', remoteAddress: '203.0.113.10' }),
    {},
  );
  assert.deepEqual(result, {
    ok: false,
    status: 401,
    error: 'MAKER_AUTH_NOT_CONFIGURED',
    message: 'Remote Maker access requires OPENGAME_MCP_TOKEN to be configured on the OpenGame server.',
  });
});

test('maker auth rejects remote requests without a token or with a wrong token', () => {
  const env = { OPENGAME_MCP_TOKEN: TEST_TOKEN };
  const remote = { host: 'example.com', remoteAddress: '203.0.113.10' };
  assert.equal(
    authorizeMakerRequest(mockRequest(remote), env).ok,
    false,
  );
  assert.deepEqual(
    authorizeMakerRequest(mockRequest({ ...remote, authorization: 'Bearer om_mcp_wrongwrongwrong' }), env),
    { ok: false, status: 401, error: 'MAKER_UNAUTHORIZED', message: 'Invalid or missing Maker Bearer token.' },
  );
  // A non-Bearer scheme is not accepted.
  assert.equal(
    authorizeMakerRequest(mockRequest({ ...remote, authorization: 'Basic dXNlcjpwYXNz' }), env).ok,
    false,
  );
  // A missing Host header is not loopback.
  assert.equal(
    authorizeMakerRequest(mockRequest({ remoteAddress: '203.0.113.10' }), env).ok,
    false,
  );
});

test('maker auth accepts the correct Bearer token for remote requests', () => {
  const env = { OPENGAME_MCP_TOKEN: TEST_TOKEN };
  const remote = { host: 'example.com', remoteAddress: '203.0.113.10' };
  assert.deepEqual(
    authorizeMakerRequest(mockRequest({ ...remote, authorization: `Bearer ${TEST_TOKEN}` }), env),
    { ok: true, via: 'bearer' },
  );
  // The Bearer scheme is case-insensitive and the configured token is trimmed.
  assert.deepEqual(
    authorizeMakerRequest(
      mockRequest({ ...remote, authorization: `bearer ${TEST_TOKEN}` }),
      { OPENGAME_MCP_TOKEN: `  ${TEST_TOKEN}  ` },
    ),
    { ok: true, via: 'bearer' },
  );
});

function postPhase1Call(port: number, options: { host?: string; origin?: string; token?: string } = {}): Promise<{ status: number; body: any }> {
  const host = options.host ?? `127.0.0.1:${port}`;
  const body = JSON.stringify({
    name: 'motion_execution_plan',
    arguments: { action: 'get_plan', planId: '00000000-0000-0000-0000-000000000000' },
  });
  return new Promise((resolve, reject) => {
    const req = httpRequest(
      {
        host: '127.0.0.1',
        port,
        path: '/motion-api/phase1/call',
        method: 'POST',
        headers: {
          Host: host,
          Origin: options.origin ?? `http://${host}`,
          'Content-Type': 'application/json',
          'Content-Length': Buffer.byteLength(body),
          ...(options.token ? { Authorization: `Bearer ${options.token}` } : {}),
        },
      },
      res => {
        const chunks: Buffer[] = [];
        res.on('data', chunk => chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk)));
        res.on('end', () => {
          let parsed: any = null;
          try {
            parsed = JSON.parse(Buffer.concat(chunks).toString('utf8'));
          } catch {
            parsed = null;
          }
          resolve({ status: res.statusCode ?? 0, body: parsed });
        });
      },
    );
    req.on('error', reject);
    req.end(body);
  });
}

test('POST /api/phase1/call enforces Maker Bearer auth for non-loopback callers over HTTP', () => fixture(async store => {
  const running = await startServer(store, 0, { editor: false });
  const port = (running.server.address() as { port: number }).port;
  const remoteHost = 'example.com';
  const previousAllowedHosts = process.env.MOTION_ALLOWED_HOSTS;
  const previousToken = process.env.OPENGAME_MCP_TOKEN;
  process.env.MOTION_ALLOWED_HOSTS = remoteHost;
  try {
    // (a) Loopback without a token is accepted: the request reaches tool
    // dispatch (unknown plan -> 400), it is not rejected with 401.
    const loopback = await postPhase1Call(port);
    assert.notEqual(loopback.status, 401);
    assert.notEqual(loopback.body?.error, 'MAKER_UNAUTHORIZED');
    assert.notEqual(loopback.body?.error, 'MAKER_AUTH_NOT_CONFIGURED');

    // (b) Non-loopback without a token and without a configured token.
    delete process.env.OPENGAME_MCP_TOKEN;
    const unconfigured = await postPhase1Call(port, { host: remoteHost });
    assert.equal(unconfigured.status, 401);
    assert.equal(unconfigured.body?.error, 'MAKER_AUTH_NOT_CONFIGURED');

    // (b) Non-loopback without a token, token configured server-side.
    process.env.OPENGAME_MCP_TOKEN = TEST_TOKEN;
    const anonymous = await postPhase1Call(port, { host: remoteHost });
    assert.equal(anonymous.status, 401);
    assert.equal(anonymous.body?.error, 'MAKER_UNAUTHORIZED');

    // (d) Non-loopback with a wrong Bearer token.
    const wrong = await postPhase1Call(port, { host: remoteHost, token: 'om_mcp_wrongwrongwrong' });
    assert.equal(wrong.status, 401);
    assert.equal(wrong.body?.error, 'MAKER_UNAUTHORIZED');

    // (c) Non-loopback with the correct Bearer token is accepted.
    const authed = await postPhase1Call(port, { host: remoteHost, token: TEST_TOKEN });
    assert.notEqual(authed.status, 401);
    assert.notEqual(authed.body?.error, 'MAKER_UNAUTHORIZED');
    assert.notEqual(authed.body?.error, 'MAKER_AUTH_NOT_CONFIGURED');
  } finally {
    if (previousAllowedHosts === undefined) delete process.env.MOTION_ALLOWED_HOSTS;
    else process.env.MOTION_ALLOWED_HOSTS = previousAllowedHosts;
    if (previousToken === undefined) delete process.env.OPENGAME_MCP_TOKEN;
    else process.env.OPENGAME_MCP_TOKEN = previousToken;
    await running.close();
  }
}, false));
