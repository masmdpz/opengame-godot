import { createHash } from 'node:crypto';
import { constants } from 'node:fs';
import { open } from 'node:fs/promises';
import path from 'node:path';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { pipeline } from 'node:stream/promises';
import type { WorkspaceStore } from '../workspace.ts';
import { attachmentDisposition } from '../shared/http-header.ts';
import { authorizeMakerRequest } from '../shared/maker-auth.ts';

// Batch 11 (OASIS Maker, OG-1): download a Godot project ZIP archive
// exported by `motion_godot_export_archive`.
//
// The export tool writes `<workspace>/godot-archives/files/<archiveId>.zip`
// (archiveId is a UUID) plus a `<archiveId>.json` sidecar, and returns the
// SHA-256 of the ZIP bytes in its tool result only — the checksum is not
// persisted anywhere. This route therefore recomputes the SHA-256 by
// streaming the file (never loading it into memory) and reports it as
// `X-Archive-Sha256`, so the OASIS backend can verify the download the same
// way it verifies the `sha256` field of the export result.
//
// Security notes:
// - Maker transport auth runs first: loopback callers need no token, while
//   any non-loopback caller must present `Authorization: Bearer
//   OPENGAME_MCP_TOKEN` (shared/maker-auth.ts). Unauthenticated requests
//   are rejected before any filesystem access, so they cannot probe which
//   archive ids exist.
// - The archive id must consist only of `[A-Za-z0-9._-]` and must not be
//   `.` or `..`. The resolved file is opened with `O_NOFOLLOW` and the
//   containing directory is re-checked after resolution, so a crafted id
//   (including `../`, `%2e%2e`, or an encoded slash) can never address a
//   file outside `<workspace>/godot-archives/files/`.
// - The file is streamed to the client from the same open descriptor that
//   was hashed, so the bytes sent are the bytes that were checksummed.

/** Characters permitted in an archive id; anything else is rejected. */
export const GODOT_ARCHIVE_ID_PATTERN = /^[A-Za-z0-9._-]+$/;

function json(res: ServerResponse, status: number, data: unknown) {
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8' });
  res.end(JSON.stringify(data));
}

function isSafeArchiveId(archiveId: string): boolean {
  return GODOT_ARCHIVE_ID_PATTERN.test(archiveId) && archiveId !== '.' && archiveId !== '..';
}

async function sha256OfOpenFile(file: Awaited<ReturnType<typeof open>>): Promise<string> {
  const hash = createHash('sha256');
  await pipeline(file.createReadStream({ autoClose: false }), hash);
  return hash.digest('hex');
}

/** Browser transport only. Validation and registration are shared with public MCP. */
export async function godotArchiveHttp(req: IncomingMessage, res: ServerResponse, url: URL, store: WorkspaceStore): Promise<boolean> {
  const match = url.pathname.match(/^\/api\/godot-archives\/([^/]+)\/file$/);
  if (!match || !['GET', 'HEAD'].includes(req.method ?? '')) return false;
  const archiveId = match[1];

  // Authenticate before touching the filesystem or revealing whether an
  // archive exists (see shared/maker-auth.ts).
  const makerAuth = authorizeMakerRequest(req);
  // Compare explicitly: `!makerAuth.ok` does not narrow the
  // MakerAuthResult union under this non-strict tsconfig, while
  // `ok === false` does. Runtime behavior is identical.
  if (makerAuth.ok === false) {
    json(res, makerAuth.status, { success: false, error: makerAuth.error, message: makerAuth.message });
    return true;
  }

  if (!isSafeArchiveId(archiveId)) {
    json(res, 400, {
      success: false,
      error: 'INVALID_ARCHIVE_ID',
      message: 'Archive id must contain only letters, digits, ".", "_" or "-".',
    });
    return true;
  }

  const root = path.join(store.directory, 'godot-archives', 'files');
  const archivePath = path.join(root, archiveId + '.zip');
  // The id passed the charset check above, but never trust a joined path:
  // the resolved file must stay inside the archive directory.
  if (path.dirname(path.resolve(archivePath)) !== path.resolve(root)) {
    json(res, 400, {
      success: false,
      error: 'INVALID_ARCHIVE_ID',
      message: 'Archive id must contain only letters, digits, ".", "_" or "-".',
    });
    return true;
  }

  let file: Awaited<ReturnType<typeof open>> | null = null;
  try {
    try {
      file = await open(archivePath, constants.O_RDONLY | constants.O_NOFOLLOW);
    } catch (error) {
      const code = (error as NodeJS.ErrnoException)?.code;
      if (code === 'ENOENT' || code === 'ENOTDIR' || code === 'ELOOP') {
        json(res, 404, { success: false, error: 'NOT_FOUND', message: `Godot archive not found: ${archiveId}` });
        return true;
      }
      throw error;
    }
    const info = await file.stat();
    if (!info.isFile()) {
      json(res, 404, { success: false, error: 'NOT_FOUND', message: `Godot archive not found: ${archiveId}` });
      return true;
    }
    // Stream the file through the hasher first (bounded memory), then
    // stream the same descriptor to the client.
    const sha256 = await sha256OfOpenFile(file);
    const filename = `${archiveId}.zip`;
    res.writeHead(200, {
      'Content-Type': 'application/zip',
      'Content-Length': info.size,
      'Content-Disposition': attachmentDisposition(filename),
      'X-Archive-Sha256': sha256,
      'X-Content-Type-Options': 'nosniff',
      'Cache-Control': 'private, no-store',
    });
    if (req.method === 'HEAD') res.end();
    else await pipeline(file.createReadStream({ autoClose: false, start: 0 }), res);
    return true;
  } catch {
    // A failed stream may have already sent headers; do not write a second
    // response in that case. The 500 is terminal for this request: do not
    // rethrow, or the outer handler would destroy the response already sent.
    if (!res.headersSent) {
      json(res, 500, { success: false, error: 'ARCHIVE_UNAVAILABLE', message: 'Godot archive could not be read.' });
    } else {
      res.destroy();
    }
    return true;
  } finally {
    await file?.close().catch(() => {});
  }
}
