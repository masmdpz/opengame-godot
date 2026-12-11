import assert from 'node:assert/strict';
import test from 'node:test';
import { createHash, randomUUID } from 'node:crypto';
import { mkdir, writeFile } from 'node:fs/promises';
import { request as httpRequest } from 'node:http';
import path from 'node:path';
import { startServer } from '../server.ts';
import { zip } from '../scripts/zip.mjs';
import { fixture } from './fixtures.ts';

const TEST_TOKEN = 'om_mcp_0123456789abcdef0123456789abcdef';

// A real ZIP payload, built with the same helper the export tool uses, so
// the download test exercises genuine archive bytes rather than a stub.
const ARCHIVE_BYTES = zip([
  { name: 'archive-game/project.godot', data: Buffer.from('[application]\nconfig/name="archive-game"\n') },
  { name: 'archive-game/main.tscn', data: Buffer.from('[gd_scene load_steps=1 format=3]\n') },
]);
const ARCHIVE_SHA256 = createHash('sha256').update(ARCHIVE_BYTES).digest('hex');
const ARCHIVE_ID = randomUUID();
const MISSING_ID = randomUUID();
const SENTINEL = Buffer.from('SECRET-OUTSIDE-ARCHIVE-BYTES');

type Downloaded = { status: number; headers: Record<string, string | string[] | undefined>; body: Buffer };

function getArchive(port: number, rawPath: string, options: { host?: string; token?: string } = {}): Promise<Downloaded> {
  return new Promise((resolve, reject) => {
    const req = httpRequest(
      {
        host: '127.0.0.1',
        port,
        path: rawPath,
        method: 'GET',
        headers: {
          Host: options.host ?? `127.0.0.1:${port}`,
          ...(options.token ? { Authorization: `Bearer ${options.token}` } : {}),
        },
      },
      res => {
        const chunks: Buffer[] = [];
        res.on('data', chunk => chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk)));
        res.on('end', () => resolve({ status: res.statusCode ?? 0, headers: res.headers, body: Buffer.concat(chunks) }));
      },
    );
    req.on('error', reject);
    req.end();
  });
}

function jsonBody(downloaded: Downloaded): any {
  try {
    return JSON.parse(downloaded.body.toString('utf8'));
  } catch {
    return null;
  }
}

test('GET /api/godot-archives/:archiveId/file streams the stored ZIP with checksum headers', () => fixture(async store => {
  const files = path.join(store.directory, 'godot-archives', 'files');
  await mkdir(files, { recursive: true });
  await writeFile(path.join(files, ARCHIVE_ID + '.zip'), ARCHIVE_BYTES);
  await writeFile(path.join(files, ARCHIVE_ID + '.json'), JSON.stringify({ filename: 'archive-game.zip', projectId: 'archive-game', revision: 'r1' }));
  const running = await startServer(store, 0, { editor: false });
  try {
    const port = (running.server.address() as { port: number }).port;
    const downloaded = await getArchive(port, `/motion-api/godot-archives/${ARCHIVE_ID}/file`);
    assert.equal(downloaded.status, 200);
    assert.equal(downloaded.headers['content-type'], 'application/zip');
    assert.match(String(downloaded.headers['content-disposition']), new RegExp(`^attachment; filename="${ARCHIVE_ID}\\.zip"`));
    assert.equal(Number(downloaded.headers['content-length']), ARCHIVE_BYTES.length);
    assert.equal(downloaded.headers['x-archive-sha256'], ARCHIVE_SHA256);
    assert.deepEqual(downloaded.body, ARCHIVE_BYTES);
    assert.equal(createHash('sha256').update(downloaded.body).digest('hex'), ARCHIVE_SHA256);
  } finally {
    await running.close();
  }
}, false));

test('GET /api/godot-archives/:archiveId/file returns 404 NOT_FOUND for a missing archive', () => fixture(async store => {
  const running = await startServer(store, 0, { editor: false });
  try {
    const port = (running.server.address() as { port: number }).port;
    const downloaded = await getArchive(port, `/motion-api/godot-archives/${MISSING_ID}/file`);
    assert.equal(downloaded.status, 404);
    assert.deepEqual(jsonBody(downloaded), {
      success: false,
      error: 'NOT_FOUND',
      message: `Godot archive not found: ${MISSING_ID}`,
    });
  } finally {
    await running.close();
  }
}, false));

test('GET /api/godot-archives/:archiveId/file enforces Maker Bearer auth for non-loopback callers over HTTP', () => fixture(async store => {
  const files = path.join(store.directory, 'godot-archives', 'files');
  await mkdir(files, { recursive: true });
  await writeFile(path.join(files, ARCHIVE_ID + '.zip'), ARCHIVE_BYTES);
  const running = await startServer(store, 0, { editor: false });
  const port = (running.server.address() as { port: number }).port;
  const remoteHost = 'example.com';
  const previousAllowedHosts = process.env.MOTION_ALLOWED_HOSTS;
  const previousToken = process.env.OPENGAME_MCP_TOKEN;
  process.env.MOTION_ALLOWED_HOSTS = remoteHost;
  try {
    // (a) Loopback without a token is accepted.
    const loopback = await getArchive(port, `/motion-api/godot-archives/${ARCHIVE_ID}/file`);
    assert.equal(loopback.status, 200);
    assert.deepEqual(loopback.body, ARCHIVE_BYTES);

    // (b) Non-loopback without a token and without a configured token.
    delete process.env.OPENGAME_MCP_TOKEN;
    const unconfigured = await getArchive(port, `/motion-api/godot-archives/${ARCHIVE_ID}/file`, { host: remoteHost });
    assert.equal(unconfigured.status, 401);
    assert.equal(jsonBody(unconfigured)?.error, 'MAKER_AUTH_NOT_CONFIGURED');

    // (b) Non-loopback without a token, token configured server-side.
    // Auth runs before the existence check: even a missing archive is 401.
    process.env.OPENGAME_MCP_TOKEN = TEST_TOKEN;
    const anonymous = await getArchive(port, `/motion-api/godot-archives/${ARCHIVE_ID}/file`, { host: remoteHost });
    assert.equal(anonymous.status, 401);
    assert.equal(jsonBody(anonymous)?.error, 'MAKER_UNAUTHORIZED');
    const anonymousMissing = await getArchive(port, `/motion-api/godot-archives/${MISSING_ID}/file`, { host: remoteHost });
    assert.equal(anonymousMissing.status, 401);
    assert.equal(jsonBody(anonymousMissing)?.error, 'MAKER_UNAUTHORIZED');

    // (d) Non-loopback with a wrong Bearer token.
    const wrong = await getArchive(port, `/motion-api/godot-archives/${ARCHIVE_ID}/file`, { host: remoteHost, token: 'om_mcp_wrongwrongwrong' });
    assert.equal(wrong.status, 401);
    assert.equal(jsonBody(wrong)?.error, 'MAKER_UNAUTHORIZED');

    // (c) Non-loopback with the correct Bearer token is accepted.
    const authed = await getArchive(port, `/motion-api/godot-archives/${ARCHIVE_ID}/file`, { host: remoteHost, token: TEST_TOKEN });
    assert.equal(authed.status, 200);
    assert.deepEqual(authed.body, ARCHIVE_BYTES);
    assert.equal(authed.headers['x-archive-sha256'], ARCHIVE_SHA256);
  } finally {
    if (previousAllowedHosts === undefined) delete process.env.MOTION_ALLOWED_HOSTS;
    else process.env.MOTION_ALLOWED_HOSTS = previousAllowedHosts;
    if (previousToken === undefined) delete process.env.OPENGAME_MCP_TOKEN;
    else process.env.OPENGAME_MCP_TOKEN = previousToken;
    await running.close();
  }
}, false));

test('GET /api/godot-archives/:archiveId/file rejects path traversal without reading outside files', () => fixture(async store => {
  const files = path.join(store.directory, 'godot-archives', 'files');
  await mkdir(files, { recursive: true });
  await writeFile(path.join(files, ARCHIVE_ID + '.zip'), ARCHIVE_BYTES);
  // A sentinel file outside the archive directory: no traversal attempt
  // may ever return its bytes.
  await writeFile(path.join(store.directory, 'outside-secret.zip'), SENTINEL);
  await writeFile(path.join(store.directory, 'godot-archives', 'secret.zip'), SENTINEL);
  const running = await startServer(store, 0, { editor: false });
  try {
    const port = (running.server.address() as { port: number }).port;
    const attempts = [
      // Plain dot segments (normalized away by URL parsing before routing).
      `/motion-api/godot-archives/../outside-secret/file`,
      `/motion-api/godot-archives/../../outside-secret/file`,
      // Percent-encoded dot segments.
      `/motion-api/godot-archives/%2e%2e/outside-secret/file`,
      `/motion-api/godot-archives/%2e%2e%2foutside-secret/file`,
      `/motion-api/godot-archives/%2e%2e%2f..%2foutside-secret/file`,
      // Encoded slashes inside the id (never decoded into a path separator).
      `/motion-api/godot-archives/..%2foutside-secret/file`,
      `/motion-api/godot-archives/..%2f..%2foutside-secret/file`,
      `/motion-api/godot-archives/..%2ffiles%2f${ARCHIVE_ID}/file`,
      // Characters outside the allowed id alphabet.
      `/motion-api/godot-archives/foo%20bar/file`,
      `/motion-api/godot-archives/${ARCHIVE_ID}%00/file`,
    ];
    for (const rawPath of attempts) {
      const downloaded = await getArchive(port, rawPath);
      assert.ok(downloaded.status === 400 || downloaded.status === 404, `${rawPath} -> ${downloaded.status}`);
      assert.ok(!downloaded.body.includes(SENTINEL), `${rawPath} leaked the sentinel file`);
      assert.notEqual(downloaded.status, 200);
    }
    // Dots alone never escape either: they resolve to a filename inside
    // the archive directory, which does not exist.
    const dots = await getArchive(port, '/motion-api/godot-archives/..../file');
    assert.equal(dots.status, 404);
    assert.equal(jsonBody(dots)?.error, 'NOT_FOUND');
    // The real archive is still downloadable afterwards.
    const ok = await getArchive(port, `/motion-api/godot-archives/${ARCHIVE_ID}/file`);
    assert.equal(ok.status, 200);
    assert.deepEqual(ok.body, ARCHIVE_BYTES);
  } finally {
    await running.close();
  }
}, false));

test('HEAD /api/godot-archives/:archiveId/file returns the same headers without a body', () => fixture(async store => {
  const files = path.join(store.directory, 'godot-archives', 'files');
  await mkdir(files, { recursive: true });
  await writeFile(path.join(files, ARCHIVE_ID + '.zip'), ARCHIVE_BYTES);
  const running = await startServer(store, 0, { editor: false });
  try {
    const port = (running.server.address() as { port: number }).port;
    const downloaded = await new Promise<Downloaded>((resolve, reject) => {
      const req = httpRequest(
        { host: '127.0.0.1', port, path: `/motion-api/godot-archives/${ARCHIVE_ID}/file`, method: 'HEAD' },
        res => {
          const chunks: Buffer[] = [];
          res.on('data', chunk => chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk)));
          res.on('end', () => resolve({ status: res.statusCode ?? 0, headers: res.headers, body: Buffer.concat(chunks) }));
        },
      );
      req.on('error', reject);
      req.end();
    });
    assert.equal(downloaded.status, 200);
    assert.equal(downloaded.headers['content-type'], 'application/zip');
    assert.equal(Number(downloaded.headers['content-length']), ARCHIVE_BYTES.length);
    assert.equal(downloaded.headers['x-archive-sha256'], ARCHIVE_SHA256);
    assert.equal(downloaded.body.length, 0);
  } finally {
    await running.close();
  }
}, false));
