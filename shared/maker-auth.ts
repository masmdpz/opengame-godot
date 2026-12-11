// Shared Maker authentication for the OpenGame-OASIS integration (Batch 11).
//
// The OASIS Maker backend calls OpenGame over HTTP. Loopback callers (the
// OASIS backend and OpenGame running on the same host) need no token, while
// any non-loopback caller must present `Authorization: Bearer <token>` where
// the token equals the `OPENGAME_MCP_TOKEN` environment variable. When that
// variable is not configured, remote access is rejected outright.
//
// This module is transport-agnostic on purpose: `POST /api/phase1/call`
// (server.ts) and the OG-1 archive download route
// (`GET /api/godot-archives/:archiveId/file`) share it instead of each
// reimplementing the loopback/token check.
//
// Security notes:
// - Loopback is decided from BOTH the Host header and the socket peer
//   address. Either signal indicating a remote peer requires a token, so
//   spoofing `Host: 127.0.0.1` from a remote socket cannot bypass auth.
// - `X-Forwarded-For` is deliberately NOT trusted: without a trusted-proxy
//   configuration it is client-controlled and must never downgrade auth.
// - Token comparison uses `timingSafeEqual` against the configured secret.
// - This helper authenticates the *transport* only. It does not replace the
//   execution gate: tool mutations still require a plan/task approval record
//   (see `shared/game-execution.ts`).
import { timingSafeEqual } from 'node:crypto';

/** Environment variable holding the shared Maker Bearer token. */
export const MAKER_TOKEN_ENV_VAR = 'OPENGAME_MCP_TOKEN';

/** Token prefix required by the OASIS Maker integration contract. */
export const MAKER_TOKEN_PREFIX = 'om_mcp_';

export type MakerAuthResult =
  | { ok: true; via: 'loopback' | 'bearer' }
  | {
      ok: false;
      status: 401;
      error: 'MAKER_UNAUTHORIZED' | 'MAKER_AUTH_NOT_CONFIGURED';
      message: string;
    };

/** Minimal request shape; accepts a real IncomingMessage or a test double. */
export type MakerAuthRequest = {
  headers: {
    host?: string | string[] | undefined;
    authorization?: string | string[] | undefined;
  };
  socket?: { remoteAddress?: string | undefined } | undefined;
};

function firstHeader(value: string | string[] | undefined): string | undefined {
  return Array.isArray(value) ? value[0] : value;
}

export function isLoopbackHost(hostHeader: string | string[] | undefined): boolean {
  const host = firstHeader(hostHeader);
  if (!host) return false;
  try {
    const hostname = new URL(`http://${host}`).hostname.toLowerCase();
    return hostname === 'localhost' || hostname === '127.0.0.1' || hostname === '[::1]' || hostname === '::1';
  } catch {
    return false;
  }
}

export function isLoopbackSocketAddress(address: string | undefined): boolean {
  if (!address) return false;
  const normalized = address.toLowerCase();
  return normalized === '127.0.0.1' || normalized === '::1' || normalized === '::ffff:127.0.0.1';
}

/**
 * True only when the request is loopback by every available signal. A
 * loopback Host header from a non-loopback socket is NOT loopback, and a
 * loopback socket with a non-loopback Host is NOT loopback either. When no
 * socket information is available (unit-test doubles), the Host header is
 * the only signal.
 */
export function isLoopbackRequest(req: MakerAuthRequest): boolean {
  if (!isLoopbackHost(req.headers.host)) return false;
  const remoteAddress = req.socket?.remoteAddress;
  if (remoteAddress === undefined) return true;
  return isLoopbackSocketAddress(remoteAddress);
}

/**
 * True when the Host header claims loopback but the socket peer is a known
 * non-loopback address: a remote caller spoofing `Host: localhost`. Such a
 * request must never inherit loopback trust; it may only proceed on routes
 * that verify a credential (Bearer token / signature) themselves. When no
 * socket information is available (unit-test doubles) this is false, matching
 * isLoopbackRequest.
 */
export function hasSpoofedLoopbackHost(req: MakerAuthRequest): boolean {
  if (!isLoopbackHost(req.headers.host)) return false;
  const remoteAddress = req.socket?.remoteAddress;
  if (remoteAddress === undefined) return false;
  return !isLoopbackSocketAddress(remoteAddress);
}

function parseBearerToken(authHeader: string | string[] | undefined): string | null {
  const value = firstHeader(authHeader);
  if (typeof value !== 'string') return null;
  const match = value.match(/^Bearer\s+([^\s]+)$/i);
  return match ? match[1].trim() : null;
}

function tokensEqual(presented: string, expected: string): boolean {
  const presentedBytes = Buffer.from(presented, 'utf8');
  const expectedBytes = Buffer.from(expected, 'utf8');
  if (presentedBytes.length !== expectedBytes.length) return false;
  return timingSafeEqual(presentedBytes, expectedBytes);
}

/**
 * Authorize one Maker HTTP request.
 *
 * - Loopback requests are allowed without a token.
 * - Non-loopback requests require `Authorization: Bearer <token>` matching
 *   `OPENGAME_MCP_TOKEN`. When the variable is unset or empty, every
 *   non-loopback request is rejected.
 */
export function authorizeMakerRequest(
  req: MakerAuthRequest,
  env: NodeJS.ProcessEnv = process.env,
): MakerAuthResult {
  if (isLoopbackRequest(req)) return { ok: true, via: 'loopback' };
  const expected = env[MAKER_TOKEN_ENV_VAR]?.trim();
  if (!expected) {
    return {
      ok: false,
      status: 401,
      error: 'MAKER_AUTH_NOT_CONFIGURED',
      message: 'Remote Maker access requires OPENGAME_MCP_TOKEN to be configured on the OpenGame server.',
    };
  }
  const presented = parseBearerToken(req.headers.authorization);
  if (!presented || !tokensEqual(presented, expected)) {
    return {
      ok: false,
      status: 401,
      error: 'MAKER_UNAUTHORIZED',
      message: 'Invalid or missing Maker Bearer token.',
    };
  }
  return { ok: true, via: 'bearer' };
}
