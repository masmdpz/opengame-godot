// Dedicated multiplayer room server (Batch 8): serves only game rooms, so a
// session can run without the Studio server. Usage:
//   node --experimental-strip-types rooms-server.ts --workspace <dir> [--port <port>]
// The workspace defaults to OPENMOTION_WORKSPACE or the current directory;
// the port defaults to ROOM_SERVER_PORT or 3001. Rooms stay local-only:
// the upgrade handler still requires a localhost host and origin.
import { createServer, type Server } from 'node:http';
import { attachGameRooms } from './game-projects.ts';
import { isMain } from './shared/entry.ts';

export function parseRoomsServerArgs(argv: string[]) {
  let workspace = process.env.OPENMOTION_WORKSPACE ?? process.cwd(), port = Number(process.env.ROOM_SERVER_PORT ?? 3001);
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === '--workspace' && argv[i + 1]) workspace = argv[++i];
    else if (argv[i] === '--port' && argv[i + 1]) port = Number(argv[++i]);
    else if (argv[i] === '--help') { console.log('Usage: rooms-server.ts --workspace <dir> [--port <port>]'); process.exit(0); }
    else throw new Error(`Unknown rooms-server argument: ${argv[i]}`);
  }
  if (!Number.isInteger(port) || port < 0 || port > 65535) throw new Error(`Invalid rooms-server port: ${port}`);
  return { workspace, port };
}

export async function startRoomsServer(options: { workspace: string; port: number; host?: string }) {
  const server: Server = createServer();
  const closeRooms = attachGameRooms(server, options.workspace);
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen(options.port, options.host ?? '127.0.0.1', () => { server.off('error', reject); resolve(); });
  });
  const port = (server.address() as { port: number }).port;
  const close = async () => { closeRooms(); await new Promise<void>(resolve => server.close(() => resolve())); };
  return { server, close, port };
}

if (isMain(import.meta.url)) {
  try {
    const { workspace, port } = parseRoomsServerArgs(process.argv.slice(2));
    const running = await startRoomsServer({ workspace, port });
    console.log(`Room server listening on http://127.0.0.1:${running.port} (workspace ${workspace})`);
    let stopping = false;
    const stop = async () => {
      if (stopping) return;
      stopping = true;
      await running.close();
      process.exit(0);
    };
    process.once('SIGTERM', () => void stop());
    process.once('SIGINT', () => void stop());
  } catch (error) { console.error(error); process.exitCode = 1; }
}
