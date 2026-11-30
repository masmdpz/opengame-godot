import { spawn } from 'node:child_process';
import { createHash, randomUUID } from 'node:crypto';
import { constants } from 'node:fs';
import { access, chmod, copyFile, lstat, mkdir, mkdtemp, open as openFile, readFile, readdir, realpath, rename, rm, stat, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { atomicJson, cloneFile, fileHash, jsonFile } from './phase1-versions.ts';
import { GameExecutionStore } from './gateway/game-execution.ts';

const MAX_FILE_BYTES = 8 * 1024 * 1024;
const MAX_BATCH_BYTES = 8 * 1024 * 1024;
const MAX_INVENTORY_FILES = 500;
const GODOT_RUNTIME_DEFAULT_TIMEOUT_MS = 120_000;
const GODOT_RUNTIME_MAX_TIMEOUT_MS = 300_000;
const GODOT_RUNTIME_MAX_OUTPUT_BYTES = 64 * 1024;
const GODOT_RUNTIME_MAX_FILES = 5000;
const GODOT_RUNTIME_MAX_BYTES = 512 * 1024 * 1024;
const WRITABLE_EXTENSIONS = new Set([
  '.godot', '.tscn', '.gd', '.tres', '.gdshader', '.gdextension',
  '.cfg', '.json', '.md', '.txt', '.svg', '.csv', '.import',
  '.c', '.cc', '.cpp', '.cxx', '.h', '.hh', '.hpp', '.hxx',
  '.py', '.toml', '.yaml', '.yml', '.ini', '.xml', '.sh',
]);
const WRITABLE_FILENAMES = new Set(['SConstruct', 'CMakeLists.txt', 'Makefile', 'SCsub']);

function assertProjectId(value: unknown): asserts value is string {
  if (typeof value !== 'string' || !/^[a-z][a-z0-9_-]{0,39}$/.test(value)) {
    throw new Error('Invalid Godot project ID');
  }
}

function cleanRelativePath(value: unknown): string {
  if (typeof value !== 'string' || value.length < 1 || value.length > 240
    || value.includes('\\') || value.includes(':') || /[\x00-\x1f]/.test(value)
    || path.posix.isAbsolute(value)) {
    throw new Error('Invalid project-relative file path');
  }
  const normalized = value.replace(/^\.\//, '');
  const parts = normalized.split('/');
  if (!normalized || parts.some(part => !part || part === '.' || part === '..' || part.startsWith('.'))) {
    throw new Error('Hidden folders, traversal and empty path segments are not allowed');
  }
  return parts.join('/');
}

async function rootDirectory(workspace: string): Promise<string> {
  const configuredRoot = process.env.OPENGAME_GODOT_PROJECTS_DIR?.trim();
  const root = configuredRoot
    ? path.resolve(configuredRoot)
    : path.join(path.resolve(workspace), 'godot-projects');
  await mkdir(root, { recursive: true });
  const info = await lstat(root);
  if (!info.isDirectory() || info.isSymbolicLink()) throw new Error('Godot projects root is not a safe directory');
  return await realpath(root);
}

function projectLocation(workspace: string, directory: string) {
  const relative = path.relative(path.resolve(workspace), directory);
  const isInsideWorkspace = relative !== '' && !relative.startsWith('..' + path.sep) && relative !== '..' && !path.isAbsolute(relative);
  return { directory, ...(isInsideWorkspace ? { relativeDirectory: relative } : {}) };
}

async function projectDirectory(workspace: string, id: unknown): Promise<string> {
  assertProjectId(id);
  const root = await rootDirectory(workspace);
  const directory = path.join(root, id);
  const info = await lstat(directory).catch(error => {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') throw new Error('GODOT_PROJECT_NOT_FOUND: ' + id);
    throw error;
  });
  if (!info.isDirectory() || info.isSymbolicLink()) throw new Error('Godot project directory is not safe');
  const resolved = await realpath(directory);
  if (resolved !== directory) throw new Error('Godot project directory escaped its workspace');
  return resolved;
}

async function safeTarget(directory: string, relativePath: unknown, createParents = false): Promise<string> {
  const relative = cleanRelativePath(relativePath);
  const parts = relative.split('/');
  let current = directory;
  for (const part of parts.slice(0, -1)) {
    current = path.join(current, part);
    const info = await lstat(current).catch(error => {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT' && createParents) return null;
      throw error;
    });
    if (!info && createParents) {
      await mkdir(current);
      continue;
    }
    if (!info || !info.isDirectory() || info.isSymbolicLink()) throw new Error('Unsafe or missing project directory: ' + part);
  }
  const target = path.join(directory, ...parts);
  if (!target.startsWith(directory + path.sep)) throw new Error('Project path escaped its root');
  const info = await lstat(target).catch(error => {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return null;
    throw error;
  });
  if (info?.isSymbolicLink() || info?.isDirectory()) throw new Error('Target is not a regular project file');
  return target;
}

const MAX_NATIVE_LIBRARY_BYTES = 80 * 1024 * 1024;

async function inspectAndroidArm64Library(sourcePath: unknown): Promise<{ path: string; size: number }> {
  if (typeof sourcePath !== 'string' || !path.isAbsolute(sourcePath)) {
    throw new Error('Android ARM64 library sourcePath must be an absolute local file path');
  }
  const resolved = path.resolve(sourcePath);
  const info = await lstat(resolved);
  if (!info.isFile() || info.isSymbolicLink()) throw new Error('Native library source must be a regular, non-symlink file');
  if (info.size < 20 || info.size > MAX_NATIVE_LIBRARY_BYTES) {
    throw new Error('Native library must be between 20 bytes and 80 MiB');
  }

  const handle = await openFile(resolved, 'r');
  const header = Buffer.alloc(20);
  let bytesRead = 0;
  try {
    ({ bytesRead } = await handle.read(header, 0, header.length, 0));
  } finally {
    await handle.close();
  }
  const validElf = bytesRead === 20
    && header[0] === 0x7f && header[1] === 0x45 && header[2] === 0x4c && header[3] === 0x46
    && header[4] === 2 && header[5] === 1 && header.readUInt16LE(18) === 183;
  if (!validElf) throw new Error('Native library is not a little-endian ELF 64-bit AArch64 binary');
  if (path.extname(resolved).toLowerCase() !== '.so') throw new Error('Native library source must use the .so extension');
  return { path: resolved, size: info.size };
}

const MAX_ASSET_BYTES = 32 * 1024 * 1024;
const ASSET_KINDS: Record<string, string> = {
  '.png': 'png', '.jpg': 'jpeg', '.jpeg': 'jpeg', '.webp': 'webp', '.wav': 'wav', '.ogg': 'ogg',
};

function assetSignatureMatches(kind: string, header: Buffer): boolean {
  switch (kind) {
    case 'png':
      return header.length >= 8 && header.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]));
    case 'jpeg':
      return header.length >= 3 && header[0] === 0xff && header[1] === 0xd8 && header[2] === 0xff;
    case 'webp':
      return header.length >= 12 && header.toString('ascii', 0, 4) === 'RIFF' && header.toString('ascii', 8, 12) === 'WEBP';
    case 'wav':
      return header.length >= 12 && header.toString('ascii', 0, 4) === 'RIFF' && header.toString('ascii', 8, 12) === 'WAVE';
    case 'ogg':
      return header.length >= 4 && header.toString('ascii', 0, 4) === 'OggS';
    default:
      return false;
  }
}

async function inspectGodotAsset(sourcePath: unknown): Promise<{ path: string; size: number; kind: string; hash: string }> {
  if (typeof sourcePath !== 'string' || !path.isAbsolute(sourcePath)) {
    throw new Error('Asset sourcePath must be an absolute local file path');
  }
  const resolved = path.resolve(sourcePath);
  const kind = ASSET_KINDS[path.extname(resolved).toLowerCase()];
  if (!kind) throw new Error('Unsupported Godot asset extension: ' + path.extname(resolved));
  const info = await lstat(resolved);
  if (!info.isFile() || info.isSymbolicLink()) throw new Error('Asset source must be a regular, non-symlink file');
  if (info.size < 12 || info.size > MAX_ASSET_BYTES) throw new Error('Asset must be between 12 bytes and 32 MiB');
  const handle = await openFile(resolved, 'r');
  const header = Buffer.alloc(16);
  let bytesRead = 0;
  try {
    ({ bytesRead } = await handle.read(header, 0, header.length, 0));
  } finally {
    await handle.close();
  }
  if (!assetSignatureMatches(kind, header.subarray(0, bytesRead))) {
    throw new Error('Asset file signature does not match its extension: ' + path.basename(resolved));
  }
  return { path: resolved, size: info.size, kind, hash: await fileHash(resolved) };
}

async function atomicCopy(source: string, target: string): Promise<void> {
  const temporary = target + '.' + randomUUID() + '.tmp';
  try {
    await copyFile(source, temporary);
    await rename(temporary, target);
  } finally {
    await rm(temporary, { force: true });
  }
}

async function atomicWrite(target: string, content: string): Promise<void> {
  const temporary = target + '.' + randomUUID() + '.tmp';
  try {
    await writeFile(temporary, content, { encoding: 'utf8', flag: 'wx', mode: 0o600 });
    await rename(temporary, target);
  } finally {
    await rm(temporary, { force: true });
  }
}

async function inventory(directory: string): Promise<Array<{ path: string; size: number }>> {
  const files: Array<{ path: string; size: number }> = [];
  async function walk(current: string, prefix = '') {
    const entries = await readdir(current, { withFileTypes: true });
    for (const entry of entries.sort((a, b) => a.name.localeCompare(b.name))) {
      if (entry.name.startsWith('.') || entry.name === 'node_modules') continue;
      const relative = prefix ? prefix + '/' + entry.name : entry.name;
      const full = path.join(current, entry.name);
      if (entry.isSymbolicLink()) continue;
      if (entry.isDirectory()) await walk(full, relative);
      else if (entry.isFile()) {
        const info = await lstat(full);
        files.push({ path: relative, size: info.size });
        if (files.length >= MAX_INVENTORY_FILES) return;
      }
    }
  }
  await walk(directory);
  return files;
}


const projectLocks = new Map<string, Promise<unknown>>();
function lockProject<T>(key: string, operation: () => Promise<T>): Promise<T> {
  const previous = projectLocks.get(key) ?? Promise.resolve();
  const result = previous.then(operation, operation);
  projectLocks.set(key, result.catch(() => {}));
  return result;
}

async function revisionFiles(directory: string): Promise<Array<{ path: string; size: number; hash: string }>> {
  const files: Array<{ path: string; size: number; hash: string }> = [];
  async function walk(current: string, prefix = '') {
    const entries = await readdir(current, { withFileTypes: true });
    for (const entry of entries.sort((a, b) => a.name.localeCompare(b.name))) {
      if (entry.name.startsWith('.') || entry.name === 'node_modules') continue;
      const relative = prefix ? prefix + '/' + entry.name : entry.name;
      const full = path.join(current, entry.name);
      if (entry.isSymbolicLink()) throw new Error('RECOVERY_CONFLICT: project contains a symlink: ' + relative);
      if (entry.isDirectory()) await walk(full, relative);
      else if (entry.isFile()) {
        if (relative === 'project.json') continue;
        const info = await lstat(full);
        files.push({ path: relative, size: info.size, hash: await fileHash(full) });
        if (files.length > 5000) throw new Error('Godot project has too many files');
      }
    }
  }
  await walk(directory);
  return files;
}

async function projectRevision(directory: string): Promise<string> {
  const metadata = await jsonFile<any>(path.join(directory, 'project.json'), {});
  const files = await revisionFiles(directory);
  return createHash('sha256').update(JSON.stringify({
    id: metadata.id ?? null,
    displayName: metadata.displayName ?? null,
    engineVersion: metadata.engineVersion ?? null,
    files,
  })).digest('hex');
}

type GodotRuntimeOptions = { requested: boolean; iterations: number; timeoutMs: number };

function godotRuntimeOptions(args: Record<string, unknown>): GodotRuntimeOptions {
  if (args.runtime !== undefined && typeof args.runtime !== 'boolean') {
    throw new Error('runtime must be a boolean when supplied');
  }
  const iterations = args.runtimeIterations === undefined ? 5 : args.runtimeIterations;
  if (!Number.isInteger(iterations) || (iterations as number) < 1 || (iterations as number) > 600) {
    throw new Error('runtimeIterations must be an integer between 1 and 600');
  }
  const timeoutMs = args.runtimeTimeoutMs === undefined ? GODOT_RUNTIME_DEFAULT_TIMEOUT_MS : args.runtimeTimeoutMs;
  if (!Number.isInteger(timeoutMs) || (timeoutMs as number) < 1000 || (timeoutMs as number) > GODOT_RUNTIME_MAX_TIMEOUT_MS) {
    throw new Error('runtimeTimeoutMs must be an integer between 1000 and 300000');
  }
  return { requested: args.runtime === true, iterations: iterations as number, timeoutMs: timeoutMs as number };
}

type GodotRuntimeCommand = {
  name: 'version' | 'import' | 'boot';
  args: string[];
  exitCode: number | null;
  signal: string | null;
  timedOut: boolean;
  durationMs: number;
  outputBytes: number;
  outputTail: string;
  errorLines: string[];
  warningLines: string[];
  spawnError?: string;
};

type GodotRuntimeValidation = {
  status: 'not_requested' | 'passed' | 'failed' | 'unavailable' | 'timed_out' | 'skipped';
  iterations: number;
  timeoutMs: number;
  binary?: { source: 'env' | 'path'; name: string; version?: string };
  copiedFiles?: number;
  copiedBytes?: number;
  commands: GodotRuntimeCommand[];
  errors: string[];
  warnings: string[];
};

async function executableFile(candidate: string): Promise<boolean> {
  try {
    const info = await stat(candidate);
    if (!info.isFile()) return false;
    await access(candidate, constants.X_OK);
    return true;
  } catch {
    return false;
  }
}

async function resolveGodotBinary(): Promise<{ path: string; source: 'env' | 'path'; name: string } | { error: string }> {
  const configured = process.env.OPENGAME_GODOT_BIN?.trim();
  if (configured) {
    if (!path.isAbsolute(configured)) return { error: 'OPENGAME_GODOT_BIN must be an absolute path to a Godot executable' };
    const resolved = path.resolve(configured);
    if (!(await executableFile(resolved))) return { error: 'OPENGAME_GODOT_BIN does not point to an executable file' };
    return { path: resolved, source: 'env', name: path.basename(resolved) };
  }
  const names = process.platform === 'win32' ? ['godot.exe', 'godot4.exe', 'godot', 'godot4'] : ['godot', 'godot4'];
  for (const directory of (process.env.PATH ?? '').split(path.delimiter)) {
    if (!directory) continue;
    for (const name of names) {
      const candidate = path.join(directory, name);
      if (await executableFile(candidate)) return { path: candidate, source: 'path', name };
    }
  }
  return { error: 'No Godot executable was found through OPENGAME_GODOT_BIN or PATH (godot/godot4)' };
}

function redactRuntimeText(text: string, replacements: Array<[string, string]>): string {
  let redacted = text;
  for (const [from, to] of replacements) {
    if (from) redacted = redacted.split(from).join(to);
  }
  return redacted;
}

function runtimeOutputLines(output: string, pattern: RegExp): string[] {
  const lines: string[] = [];
  for (const raw of output.split(/\r?\n/)) {
    const line = raw.trim();
    if (!line || !pattern.test(line)) continue;
    const truncated = line.length > 300 ? line.slice(0, 297) + '...' : line;
    if (!lines.includes(truncated)) lines.push(truncated);
    if (lines.length >= 20) break;
  }
  return lines;
}

function analyzeRuntimeOutput(output: string) {
  return {
    errorLines: runtimeOutputLines(output, /(SCRIPT ERROR|Parse Error|ERROR):|Failed loading resource|Failed to load|Resource file not found|Cannot open file|Could not load|Failed to instantiate|Invalid scene/i),
    warningLines: runtimeOutputLines(output, /WARNING:/i),
  };
}

async function runGodotCommand(binary: string, args: string[], options: { timeoutMs: number; cwd: string; env: NodeJS.ProcessEnv }) {
  const startedAt = Date.now();
  return new Promise<{ exitCode: number | null; signal: string | null; timedOut: boolean; durationMs: number; outputTail: string; outputBytes: number; spawnError?: string }>(resolve => {
    const child = spawn(binary, args, { cwd: options.cwd, env: options.env, shell: false, windowsHide: true, detached: process.platform !== 'win32' });
    let output = Buffer.alloc(0);
    let outputBytes = 0;
    let timedOut = false;
    let finished = false;
    let spawnError: string | undefined;
    let killTimer: ReturnType<typeof setTimeout> | undefined;
    const finish = (exitCode: number | null, signal: string | null) => {
      if (finished) return;
      finished = true;
      clearTimeout(timeoutTimer);
      if (killTimer) clearTimeout(killTimer);
      resolve({
        exitCode,
        signal,
        timedOut,
        durationMs: Date.now() - startedAt,
        outputTail: output.toString('utf8'),
        outputBytes,
        ...(spawnError ? { spawnError } : {}),
      });
    };
    const append = (chunk: Buffer) => {
      outputBytes += chunk.length;
      output = Buffer.concat([output, chunk]);
      if (output.length > GODOT_RUNTIME_MAX_OUTPUT_BYTES) output = output.subarray(output.length - GODOT_RUNTIME_MAX_OUTPUT_BYTES);
    };
    child.stdout?.on('data', append);
    child.stderr?.on('data', append);
    child.on('error', error => {
      spawnError = error instanceof Error ? error.message : String(error);
      finish(null, null);
    });
    child.on('close', (code, signal) => finish(code, signal));
    const killChild = (signal: NodeJS.Signals) => {
      try {
        if (process.platform !== 'win32' && child.pid) process.kill(-child.pid, signal);
        else child.kill(signal);
      } catch {
        child.kill(signal);
      }
    };
    const timeoutTimer = setTimeout(() => {
      timedOut = true;
      killChild('SIGTERM');
      killTimer = setTimeout(() => killChild('SIGKILL'), 500);
    }, options.timeoutMs);
  });
}

async function copyGodotProjectSnapshot(directory: string, target: string) {
  const files = await revisionFiles(directory);
  const totalBytes = files.reduce((sum, file) => sum + file.size, 0);
  if (files.length > GODOT_RUNTIME_MAX_FILES || totalBytes > GODOT_RUNTIME_MAX_BYTES) {
    throw new Error(`Godot runtime snapshot exceeds the bounded copy limit (${files.length} files, ${totalBytes} bytes)`);
  }
  await mkdir(target, { recursive: true });
  for (const file of files) {
    const source = path.join(directory, ...file.path.split('/'));
    const destination = path.join(target, ...file.path.split('/'));
    await mkdir(path.dirname(destination), { recursive: true });
    await copyFile(source, destination);
    if (destination.toLowerCase().endsWith('.so')) await chmod(destination, 0o755).catch(() => {});
  }
  return { fileCount: files.length, totalBytes };
}

async function runGodotRuntimeValidation(directory: string, expectedRevision: string, options: GodotRuntimeOptions): Promise<GodotRuntimeValidation> {
  const base: GodotRuntimeValidation = {
    status: 'unavailable',
    iterations: options.iterations,
    timeoutMs: options.timeoutMs,
    commands: [],
    errors: [],
    warnings: [],
  };
  const resolved = await resolveGodotBinary();
  if ('error' in resolved) return { ...base, errors: ['GODOT_BINARY_UNAVAILABLE: ' + resolved.error] };

  let runtimeRoot: string | null = null;
  try {
    runtimeRoot = await mkdtemp(path.join(os.tmpdir(), 'opengame-godot-runtime-'));
    const projectCopy = path.join(runtimeRoot, 'project');
    const homeDirectory = path.join(runtimeRoot, 'home');
    await mkdir(homeDirectory, { recursive: true });
    const snapshot = await copyGodotProjectSnapshot(directory, projectCopy);
    const env: NodeJS.ProcessEnv = {
      ...process.env,
      ...(process.platform === 'win32' ? {} : {
        HOME: homeDirectory,
        XDG_DATA_HOME: path.join(homeDirectory, '.local', 'share'),
        XDG_CONFIG_HOME: path.join(homeDirectory, '.config'),
        XDG_CACHE_HOME: path.join(homeDirectory, '.cache'),
      }),
    };
    const replacements: Array<[string, string]> = [[projectCopy, '<project-copy>'], [resolved.path, resolved.name], [runtimeRoot, '<runtime-temp>']];
    const commands: GodotRuntimeCommand[] = [];
    const errors: string[] = [];
    const warnings: string[] = [];
    const runStep = async (name: GodotRuntimeCommand['name'], args: string[], publicArgs: string[], timeoutMs: number) => {
      const raw = await runGodotCommand(resolved.path, args, { timeoutMs, cwd: projectCopy, env });
      const outputTail = redactRuntimeText(raw.outputTail, replacements).slice(-4000);
      const analyzed = analyzeRuntimeOutput(outputTail);
      const command: GodotRuntimeCommand = {
        name,
        args: publicArgs,
        exitCode: raw.exitCode,
        signal: raw.signal,
        timedOut: raw.timedOut,
        durationMs: raw.durationMs,
        outputBytes: raw.outputBytes,
        outputTail,
        errorLines: analyzed.errorLines,
        warningLines: analyzed.warningLines,
        ...(raw.spawnError ? { spawnError: redactRuntimeText(raw.spawnError, replacements) } : {}),
      };
      commands.push(command);
      warnings.push(...analyzed.warningLines.map(line => `Godot ${name} warning: ${line}`));
      if (raw.spawnError) errors.push(`GODOT_BINARY_UNAVAILABLE: failed to start Godot ${name} command: ${command.spawnError}`);
      else if (raw.timedOut) errors.push(`Godot ${name} command timed out after ${timeoutMs} ms`);
      else if (raw.exitCode !== 0) errors.push(`Godot ${name} command exited with code ${raw.exitCode ?? 'unknown'}${raw.signal ? ` (signal ${raw.signal})` : ''}`);
      errors.push(...analyzed.errorLines.map(line => `Godot ${name} error: ${line}`));
      return command;
    };

    const versionCommand = await runStep('version', ['--version'], ['--version'], Math.min(10_000, options.timeoutMs));
    const version = versionCommand.outputTail.split(/\r?\n/).map(line => line.trim()).find(Boolean)?.slice(0, 120);
    if (!errors.length) await runStep('import', ['--headless', '--path', projectCopy, '--import'], ['--headless', '--path', '<project-copy>', '--import'], options.timeoutMs);
    if (!errors.length) await runStep('boot', ['--headless', '--path', projectCopy, '--quit-after', String(options.iterations)], ['--headless', '--path', '<project-copy>', '--quit-after', String(options.iterations)], options.timeoutMs);
    if (await projectRevision(directory) !== expectedRevision) {
      errors.push('Godot runtime validation changed the original project revision; runtime checks must run only in the temporary copy');
    }
    const uniqueErrors = [...new Set(errors)];
    const uniqueWarnings = [...new Set(warnings)].slice(0, 20);
    const timedOut = commands.some(command => command.timedOut);
    const unavailable = uniqueErrors.some(error => error.startsWith('GODOT_BINARY_UNAVAILABLE'));
    return {
      status: uniqueErrors.length ? (timedOut ? 'timed_out' : unavailable ? 'unavailable' : 'failed') : 'passed',
      iterations: options.iterations,
      timeoutMs: options.timeoutMs,
      binary: { source: resolved.source, name: resolved.name, ...(version ? { version } : {}) },
      copiedFiles: snapshot.fileCount,
      copiedBytes: snapshot.totalBytes,
      commands,
      errors: uniqueErrors,
      warnings: uniqueWarnings,
    };
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    return {
      ...base,
      binary: { source: resolved.source, name: resolved.name },
      status: message.includes('snapshot exceeds') ? 'unavailable' : 'failed',
      errors: ['Godot runtime validation failed before completion: ' + message],
    };
  } finally {
    if (runtimeRoot) await rm(runtimeRoot, { recursive: true, force: true }).catch(() => {});
  }
}

type GodotChange = { path: string; content?: string; source?: string };

async function transactionTarget(directory: string, relativePath: string) {
  const relative = cleanRelativePath(relativePath);
  const parts = relative.split('/');
  const missingParents: string[] = [];
  let current = directory;
  let missing = false;
  for (const part of parts.slice(0, -1)) {
    current = path.join(current, part);
    if (missing) { missingParents.push(current); continue; }
    const info = await lstat(current).catch(error => {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') return null;
      throw error;
    });
    if (!info) { missing = true; missingParents.push(current); continue; }
    if (!info.isDirectory() || info.isSymbolicLink()) throw new Error('Unsafe project directory: ' + part);
  }
  const target = path.join(directory, ...parts);
  if (!target.startsWith(directory + path.sep)) throw new Error('Project path escaped its root');
  const info = missing ? null : await lstat(target).catch(error => {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return null;
    throw error;
  });
  if (info?.isSymbolicLink() || info?.isDirectory()) throw new Error('Target is not a regular project file');
  return { relative, target, missingParents, exists: Boolean(info) };
}

async function rollbackTransaction(directory: string, transaction: string, journal: any) {
  for (let i = journal.changes.length - 1; i >= 0; i--) {
    const change = journal.changes[i];
    const target = path.join(directory, ...change.path.split('/'));
    const hash = await fileHash(target).catch(error => {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') return null;
      throw error;
    });
    if (hash !== change.before && hash !== change.after) {
      throw new Error('RECOVERY_CONFLICT: foreign change preserved during rollback: ' + change.path);
    }
    if (hash === change.after) {
      if (change.before === null) await rm(target, { force: true });
      else await cloneFile(path.join(transaction, 'old', String(i)), target);
    }
  }
  const metadataTarget = path.join(directory, 'project.json');
  const metadataHash = await fileHash(metadataTarget).catch(error => {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return null;
    throw error;
  });
  if (metadataHash !== journal.metadataBefore && metadataHash !== journal.metadataAfter) {
    throw new Error('RECOVERY_CONFLICT: foreign metadata change preserved during rollback');
  }
  if (metadataHash === journal.metadataAfter && journal.metadataBefore !== null && journal.metadataAfter !== journal.metadataBefore) {
    await cloneFile(path.join(transaction, 'metadata-old'), metadataTarget);
  }
  for (const parent of [...journal.directories].reverse()) {
    await rm(parent, { recursive: false }).catch(error => {
      if ((error as NodeJS.ErrnoException).code !== 'ENOTEMPTY' && (error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
      if ((error as NodeJS.ErrnoException).code === 'ENOTEMPTY') throw new Error('RECOVERY_CONFLICT: foreign file preserved in created directory');
    });
  }
  await rm(transaction, { recursive: true, force: true });
}

async function recoverTransactions(directory: string) {
  const root = path.join(directory, '.opengame-transactions');
  const entries = await readdir(root, { withFileTypes: true }).catch(error => {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return [];
    throw error;
  });
  for (const entry of entries) {
    if (!entry.isDirectory()) continue;
    const transaction = path.join(root, entry.name);
    const journal = await jsonFile<any>(path.join(transaction, 'journal.json'), null);
    if (!journal) continue;
    if (journal.state === 'committed') await rm(transaction, { recursive: true, force: true });
    else await rollbackTransaction(directory, transaction, journal);
  }
}

async function transact(directory: string, changes: GodotChange[], expectedRevision: string) {
  await recoverTransactions(directory);
  const currentRevision = await projectRevision(directory);
  if (currentRevision !== expectedRevision) throw new Error(`PROJECT_REVISION_CONFLICT: project revision is ${currentRevision}`);
  const prepared = [];
  const seen = new Set<string>();
  for (const change of changes) {
    const target = await transactionTarget(directory, change.path);
    if (seen.has(target.relative)) throw new Error('Duplicate path in transaction: ' + target.relative);
    seen.add(target.relative);
    prepared.push({ ...change, ...target });
  }
  for (const item of prepared) {
    for (const other of prepared) {
      if (item !== other && item.relative.startsWith(other.relative + '/')) throw new Error('Conflicting paths in transaction');
    }
  }
  const transaction = path.join(directory, '.opengame-transactions', randomUUID());
  const directories = [...new Set(prepared.flatMap(item => item.missingParents))];
  const journal: any = { state: 'prepared', changes: [], directories, metadataBefore: null, metadataAfter: null };
  let committed = false;
  try {
    const metadataTarget = path.join(directory, 'project.json');
    const metadata = await jsonFile<any>(metadataTarget, {});
    journal.metadataBefore = await fileHash(metadataTarget).catch(error => {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') return null;
      throw error;
    });
    if (journal.metadataBefore !== null) await cloneFile(metadataTarget, path.join(transaction, 'metadata-old'));
    const virtual = new Map((await revisionFiles(directory)).map(file => [file.path, file]));
    for (let i = 0; i < prepared.length; i++) {
      const item = prepared[i];
      const before = item.exists ? await fileHash(item.target) : null;
      if (item.exists) await cloneFile(item.target, path.join(transaction, 'old', String(i)));
      const next = path.join(transaction, 'new', String(i));
      await mkdir(path.dirname(next), { recursive: true });
      if (item.source) await cloneFile(item.source, next);
      else await writeFile(next, item.content ?? '', { mode: 0o600 });
      const after = await fileHash(next);
      const size = (await lstat(next)).size;
      journal.changes.push({ path: item.relative, before, after });
      virtual.set(item.relative, { path: item.relative, size, hash: after });
    }
    const afterRevision = createHash('sha256').update(JSON.stringify({
      id: metadata.id ?? null,
      displayName: metadata.displayName ?? null,
      engineVersion: metadata.engineVersion ?? null,
      files: [...virtual.values()].sort((a, b) => a.path.localeCompare(b.path)),
    })).digest('hex');
    const metadataAfter = { ...metadata, revision: afterRevision, updatedAt: new Date().toISOString() };
    await mkdir(transaction, { recursive: true });
    await writeFile(path.join(transaction, 'metadata-new'), JSON.stringify(metadataAfter, null, 2), { mode: 0o600 });
    journal.metadataAfter = await fileHash(path.join(transaction, 'metadata-new'));
    await atomicJson(path.join(transaction, 'journal.json'), journal);
    if (await projectRevision(directory) !== expectedRevision) throw new Error('PROJECT_REVISION_CONFLICT: project changed during transaction staging');
    for (const parent of directories) await mkdir(parent, { recursive: true });
    for (let i = 0; i < prepared.length; i++) {
      const item = prepared[i];
      const hash = await fileHash(item.target).catch(error => {
        if ((error as NodeJS.ErrnoException).code === 'ENOENT') return null;
        throw error;
      });
      if (hash !== journal.changes[i].before) throw new Error('PROJECT_REVISION_CONFLICT: file changed during transaction: ' + item.relative);
      await rename(path.join(transaction, 'new', String(i)), item.target);
    }
    const metadataHash = await fileHash(metadataTarget).catch(error => {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') return null;
      throw error;
    });
    if (metadataHash !== journal.metadataBefore) throw new Error('PROJECT_REVISION_CONFLICT: metadata changed during transaction');
    await rename(path.join(transaction, 'metadata-new'), metadataTarget);
    journal.state = 'committed';
    await atomicJson(path.join(transaction, 'journal.json'), journal);
    committed = true;
    return afterRevision;
  } catch (error) {
    const journalExists = await lstat(path.join(transaction, 'journal.json')).then(() => true).catch(() => false);
    if (journalExists) await rollbackTransaction(directory, transaction, journal);
    throw error;
  } finally {
    if (committed) await rm(transaction, { recursive: true, force: true });
  }
}

function godotGate(args: Record<string, unknown>, projectId: string) {
  const gate = {
    planId: args.planId as string,
    taskId: args.taskId as string,
    planRevision: args.planRevision as number,
    expectedRevision: args.expectedRevision as string,
    requestId: args.requestId as string,
    projectId,
    engine: 'godot' as const,
  };
  if (typeof gate.planId !== 'string' || typeof gate.taskId !== 'string' || !Number.isInteger(gate.planRevision) || typeof gate.requestId !== 'string') {
    throw new Error('EXECUTION_GATE_REQUIRED: planId, taskId, planRevision, expectedRevision, and requestId are required');
  }
  return gate;
}

function stripGodotGate(args: Record<string, unknown>) {
  const { planId: _planId, taskId: _taskId, planRevision: _planRevision, expectedRevision: _expectedRevision, requestId: _requestId, ...rest } = args;
  return rest;
}

const starterProject = (displayName: string) => `config_version=5

[application]

config/name=${JSON.stringify(displayName)}
run/main_scene="res://main.tscn"
config/features=PackedStringArray("4.7", "GL Compatibility")

[display]

window/size/viewport_width=1280
window/size/viewport_height=720

[rendering]

renderer/rendering_method="gl_compatibility"
renderer/rendering_method.mobile="gl_compatibility"
`;

const starterScene = `[gd_scene load_steps=2 format=3]

[ext_resource type="Script" path="res://scripts/main.gd" id="1_main"]

[node name="Main" type="Node2D"]
script = ExtResource("1_main")
`;

const starterScript = `extends Node2D

func _ready() -> void:
	print("Godot project started successfully.")
	queue_redraw()

func _draw() -> void:
	var center := Vector2(640, 360)
	draw_rect(Rect2(Vector2(0, 0), Vector2(1280, 720)), Color("#182433"), true)
	draw_circle(center, 72.0, Color("#26c6aa"))
`;

// Structured 2D scene builder. Generates deterministic .tscn text from a
// bounded node-tree description so agents do not hand-write scene syntax.
const SCENE_NODE_TYPES = new Set([
  'Node', 'Node2D', 'CharacterBody2D', 'StaticBody2D', 'Area2D',
  'CollisionShape2D', 'Polygon2D', 'Line2D', 'Sprite2D', 'Camera2D', 'Marker2D',
]);
const SCENE_ROOT_TYPES = new Set(['Node2D', 'CharacterBody2D', 'StaticBody2D', 'Area2D', 'Node']);
const COLLISION_OBJECT_TYPES = new Set(['CharacterBody2D', 'StaticBody2D', 'Area2D']);
const TEXTURE_EXTENSIONS = new Set(['.png', '.jpg', '.jpeg', '.webp', '.svg', '.bmp', '.tga']);
const MAX_SCENE_NODES = 200;
const MAX_SCENE_COORDINATE = 1_000_000;

function formatSceneNumber(value: number): string {
  return String(Number(value.toFixed(6)));
}

function sceneVector2(value: unknown, label: string): [number, number] {
  if (!Array.isArray(value) || value.length !== 2
    || value.some(item => typeof item !== 'number' || !Number.isFinite(item) || Math.abs(item) > MAX_SCENE_COORDINATE)) {
    throw new Error(`${label} must be a pair of finite numbers`);
  }
  return [value[0], value[1]];
}

function sceneColor(value: unknown, label: string): string {
  if (!Array.isArray(value) || (value.length !== 3 && value.length !== 4)
    || value.some(item => typeof item !== 'number' || !Number.isFinite(item) || item < 0 || item > 1)) {
    throw new Error(`${label} must contain 3 or 4 color components in the range 0-1`);
  }
  const [r, g, b, a = 1] = value as number[];
  return `Color(${formatSceneNumber(r)}, ${formatSceneNumber(g)}, ${formatSceneNumber(b)}, ${formatSceneNumber(a)})`;
}

function sceneNodeName(value: unknown, label: string): string {
  if (typeof value !== 'string' || !/^[A-Za-z0-9_][A-Za-z0-9_ -]{0,63}$/.test(value)) {
    throw new Error(`${label} must be a valid Godot node name`);
  }
  return value;
}

function sceneScriptPath(value: unknown, label: string): string {
  const relative = cleanRelativePath(value);
  if (path.extname(relative).toLowerCase() !== '.gd') throw new Error(`${label} must reference a .gd script`);
  return relative;
}

function buildGodotScene(args: Record<string, unknown>) {
  const scenePath = cleanRelativePath(args.scenePath);
  if (!scenePath.toLowerCase().endsWith('.tscn')) throw new Error('scenePath must reference a .tscn scene');
  const rootName = sceneNodeName(args.rootName, 'rootName');
  if (typeof args.rootType !== 'string' || !SCENE_ROOT_TYPES.has(args.rootType)) {
    throw new Error('rootType must be one of: ' + [...SCENE_ROOT_TYPES].join(', '));
  }
  if (!Array.isArray(args.nodes) || args.nodes.length > MAX_SCENE_NODES) {
    throw new Error(`nodes must be an array of at most ${MAX_SCENE_NODES} entries`);
  }

  const extResources: Array<{ id: string; type: string; path: string }> = [];
  const extByKey = new Map<string, string>();
  const extResource = (type: string, resourcePath: string): string => {
    const key = type + ':' + resourcePath;
    const existing = extByKey.get(key);
    if (existing) return existing;
    const id = `${extResources.length + 1}_ext${extResources.length + 1}`;
    extResources.push({ id, type, path: resourcePath });
    extByKey.set(key, id);
    return id;
  };
  const subResources: Array<{ id: string; type: string; lines: string[] }> = [];

  const rootLines: string[] = [];
  if (args.rootScript !== undefined) {
    rootLines.push(`script = ExtResource("${extResource('Script', sceneScriptPath(args.rootScript, 'rootScript'))}")`);
  }

  const nodeTypeByPath = new Map<string, string>();
  const nodeSections: string[] = [];
  for (const raw of args.nodes) {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) throw new Error('Each scene node must be an object');
    const node = raw as Record<string, unknown>;
    const name = sceneNodeName(node.name, 'node name');
    if (typeof node.type !== 'string' || !SCENE_NODE_TYPES.has(node.type)) {
      throw new Error('Unsupported scene node type: ' + String(node.type));
    }
    const type = node.type;
    const parent = node.parent === undefined ? '.' : node.parent;
    if (typeof parent !== 'string' || !parent) throw new Error('node parent must be a root-relative path');
    let parentType: string;
    if (parent === '.') parentType = args.rootType;
    else {
      const found = nodeTypeByPath.get(parent);
      if (!found) throw new Error(`Scene node parent is not declared before its children: ${parent}`);
      parentType = found;
    }
    const nodePath = parent === '.' ? name : parent + '/' + name;
    if (nodeTypeByPath.has(nodePath)) throw new Error('Duplicate scene node path: ' + nodePath);
    nodeTypeByPath.set(nodePath, type);

    const isCanvasItem = type !== 'Node';
    const lines: string[] = [];
    if (node.position !== undefined) {
      if (!isCanvasItem) throw new Error(`Node ${nodePath} of type Node does not support position`);
      const [x, y] = sceneVector2(node.position, `position of ${nodePath}`);
      lines.push(`position = Vector2(${formatSceneNumber(x)}, ${formatSceneNumber(y)})`);
    }
    if (node.rotation !== undefined) {
      if (!isCanvasItem || typeof node.rotation !== 'number' || !Number.isFinite(node.rotation)) {
        throw new Error(`rotation of ${nodePath} must be a finite number of radians on a 2D node`);
      }
      lines.push(`rotation = ${formatSceneNumber(node.rotation)}`);
    }
    if (node.scale !== undefined) {
      if (!isCanvasItem) throw new Error(`Node ${nodePath} of type Node does not support scale`);
      const [x, y] = sceneVector2(node.scale, `scale of ${nodePath}`);
      if (x === 0 || y === 0) throw new Error(`scale of ${nodePath} must not contain zero`);
      lines.push(`scale = Vector2(${formatSceneNumber(x)}, ${formatSceneNumber(y)})`);
    }
    if (node.visible !== undefined) {
      if (!isCanvasItem || typeof node.visible !== 'boolean') throw new Error(`visible of ${nodePath} must be a boolean on a 2D node`);
      if (!node.visible) lines.push('visible = false');
    }
    if (node.zIndex !== undefined) {
      if (!isCanvasItem || !Number.isInteger(node.zIndex) || (node.zIndex as number) < -4096 || (node.zIndex as number) > 4096) {
        throw new Error(`zIndex of ${nodePath} must be an integer between -4096 and 4096`);
      }
      lines.push(`z_index = ${node.zIndex}`);
    }
    if (node.script !== undefined) {
      lines.push(`script = ExtResource("${extResource('Script', sceneScriptPath(node.script, `script of ${nodePath}`))}")`);
    }

    if (type === 'CollisionShape2D') {
      if (!COLLISION_OBJECT_TYPES.has(parentType)) {
        throw new Error(`CollisionShape2D ${nodePath} must be a child of CharacterBody2D, StaticBody2D, or Area2D`);
      }
      const shape = node.shape as Record<string, unknown> | undefined;
      if (!shape || typeof shape !== 'object' || Array.isArray(shape)) throw new Error(`CollisionShape2D ${nodePath} requires a shape`);
      const shapeLines: string[] = [];
      let shapeType: string;
      if (shape.kind === 'rectangle') {
        const [width, height] = sceneVector2(shape.size, `rectangle size of ${nodePath}`);
        if (width <= 0 || height <= 0) throw new Error(`rectangle size of ${nodePath} must be positive`);
        shapeType = 'RectangleShape2D';
        shapeLines.push(`size = Vector2(${formatSceneNumber(width)}, ${formatSceneNumber(height)})`);
      } else if (shape.kind === 'circle' || shape.kind === 'capsule') {
        if (typeof shape.radius !== 'number' || !Number.isFinite(shape.radius) || shape.radius <= 0) {
          throw new Error(`${shape.kind} radius of ${nodePath} must be a positive number`);
        }
        shapeType = shape.kind === 'circle' ? 'CircleShape2D' : 'CapsuleShape2D';
        shapeLines.push(`radius = ${formatSceneNumber(shape.radius)}`);
        if (shape.kind === 'capsule') {
          if (typeof shape.height !== 'number' || !Number.isFinite(shape.height) || shape.height <= 0) {
            throw new Error(`capsule height of ${nodePath} must be a positive number`);
          }
          shapeLines.push(`height = ${formatSceneNumber(shape.height)}`);
        }
      } else {
        throw new Error(`shape kind of ${nodePath} must be rectangle, circle, or capsule`);
      }
      const shapeId = `${shapeType}_${subResources.length + 1}`;
      subResources.push({ id: shapeId, type: shapeType, lines: shapeLines });
      lines.push(`shape = SubResource("${shapeId}")`);
    } else if (node.shape !== undefined) {
      throw new Error(`shape is only supported on CollisionShape2D nodes: ${nodePath}`);
    }

    if (type === 'Polygon2D') {
      if (!Array.isArray(node.polygon) || node.polygon.length < 3 || node.polygon.length > 512) {
        throw new Error(`Polygon2D ${nodePath} requires 3-512 polygon points`);
      }
      const points = node.polygon.map((point, index) => sceneVector2(point, `polygon point ${index} of ${nodePath}`));
      lines.push(`polygon = PackedVector2Array(${points.map(([x, y]) => `${formatSceneNumber(x)}, ${formatSceneNumber(y)}`).join(', ')})`);
      if (node.color !== undefined) lines.push(`color = ${sceneColor(node.color, `color of ${nodePath}`)}`);
    } else if (node.polygon !== undefined) {
      throw new Error(`polygon is only supported on Polygon2D nodes: ${nodePath}`);
    }

    if (type === 'Line2D') {
      if (!Array.isArray(node.points) || node.points.length < 2 || node.points.length > 512) {
        throw new Error(`Line2D ${nodePath} requires 2-512 points`);
      }
      const points = node.points.map((point, index) => sceneVector2(point, `line point ${index} of ${nodePath}`));
      lines.push(`points = PackedVector2Array(${points.map(([x, y]) => `${formatSceneNumber(x)}, ${formatSceneNumber(y)}`).join(', ')})`);
      if (node.width !== undefined) {
        if (typeof node.width !== 'number' || !Number.isFinite(node.width) || node.width <= 0) {
          throw new Error(`width of ${nodePath} must be a positive number`);
        }
        lines.push(`width = ${formatSceneNumber(node.width)}`);
      }
      if (node.color !== undefined) lines.push(`default_color = ${sceneColor(node.color, `color of ${nodePath}`)}`);
    } else {
      if (node.points !== undefined) throw new Error(`points is only supported on Line2D nodes: ${nodePath}`);
      if (node.width !== undefined) throw new Error(`width is only supported on Line2D nodes: ${nodePath}`);
    }

    if (type === 'Sprite2D') {
      if (node.texture !== undefined) {
        const texturePath = cleanRelativePath(node.texture);
        if (!TEXTURE_EXTENSIONS.has(path.extname(texturePath).toLowerCase())) {
          throw new Error(`texture of ${nodePath} must reference a supported image file`);
        }
        lines.push(`texture = ExtResource("${extResource('Texture2D', texturePath)}")`);
      }
      if (node.color !== undefined) lines.push(`modulate = ${sceneColor(node.color, `color of ${nodePath}`)}`);
    } else {
      if (node.texture !== undefined) throw new Error(`texture is only supported on Sprite2D nodes: ${nodePath}`);
      if (node.color !== undefined && type !== 'Polygon2D' && type !== 'Line2D') {
        throw new Error(`color is only supported on Polygon2D, Line2D, and Sprite2D nodes: ${nodePath}`);
      }
    }

    nodeSections.push(`[node name="${name}" type="${type}" parent="${parent}"]` + (lines.length ? '\n' + lines.join('\n') : ''));
  }

  const sections: string[] = [`[gd_scene load_steps=${extResources.length + subResources.length + 1} format=3]`];
  for (const resource of extResources) {
    sections.push(`[ext_resource type="${resource.type}" path="res://${resource.path}" id="${resource.id}"]`);
  }
  for (const resource of subResources) {
    sections.push(`[sub_resource type="${resource.type}" id="${resource.id}"]\n${resource.lines.join('\n')}`);
  }
  sections.push(`[node name="${rootName}" type="${args.rootType}"]` + (rootLines.length ? '\n' + rootLines.join('\n') : ''));
  sections.push(...nodeSections);
  return {
    scenePath,
    content: sections.join('\n\n') + '\n',
    nodeCount: args.nodes.length + 1,
    extResources,
    subResources: subResources.map(resource => ({ id: resource.id, type: resource.type })),
  };
}

export async function dispatchGodotTool(name: string, args: Record<string, unknown>, workspace: string) {
  const store = new GameExecutionStore(workspace);
  if (name === 'motion_godot_create_project') {
    assertProjectId(args.name);
    const planId = args.planId;
    if (typeof planId !== 'string') throw new Error('EXECUTION_GATE_REQUIRED: planId, taskId, planRevision, and requestId are required');
    const plan = await store.getPlan(planId);
    if (plan.projectId !== args.name) throw new Error('APPROVAL_BINDING_MISMATCH: plan is bound to a different Godot project');
    const gate = { ...godotGate(args, args.name), expectedRevision: '0'.repeat(64) };
    const displayName = typeof args.displayName === 'string' && args.displayName.trim()
      ? args.displayName.trim().slice(0, 80) : args.name;
    const root = await rootDirectory(workspace);
    const directory = path.join(root, args.name);
    return lockProject(directory, async () => {
      const { result, replayed } = await store.runMutation({
        scope: `godot:${args.name}:create`,
        gate,
        input: { operation: 'create', args: stripGodotGate(args) },
        currentRevision: async () => '0'.repeat(64),
        completeTask: true,
        operation: async () => {
          const existing = await lstat(directory).catch(error => {
            if ((error as NodeJS.ErrnoException).code === 'ENOENT') return null;
            throw error;
          });
          if (existing) throw new Error('GODOT_PROJECT_EXISTS: ' + args.name);
          const staging = path.join(root, '.create-' + randomUUID());
          try {
            await mkdir(staging);
            await atomicWrite(path.join(staging, 'project.godot'), starterProject(displayName));
            await atomicWrite(path.join(staging, 'main.tscn'), starterScene);
            await mkdir(path.join(staging, 'scripts'));
            await atomicWrite(path.join(staging, 'scripts', 'main.gd'), starterScript);
            const metadata = { id: args.name, displayName, engine: 'Godot', engineVersion: '4.7', createdAt: new Date().toISOString(), revision: '' };
            await atomicWrite(path.join(staging, 'project.json'), JSON.stringify(metadata, null, 2));
            metadata.revision = await projectRevision(staging);
            await atomicWrite(path.join(staging, 'project.json'), JSON.stringify(metadata, null, 2));
            await rename(staging, directory);
          } catch (error) {
            await rm(staging, { recursive: true, force: true });
            throw error;
          }
          return { id: args.name, displayName, revision: await projectRevision(directory), ...projectLocation(workspace, directory), files: ['project.godot', 'main.tscn', 'scripts/main.gd', 'project.json'], execution: { planId: gate.planId, taskId: gate.taskId, planRevision: gate.planRevision, projectRevision: await projectRevision(directory) } };
        },
      });
      return replayed ? { ...result, replayed: true } : result;
    });
  }

  if (name === 'motion_godot_get_project') {
    const directory = await projectDirectory(workspace, args.id);
    return lockProject(directory, async () => {
      await recoverTransactions(directory);
      const metadataFile = await safeTarget(directory, 'project.json');
      const metadata = JSON.parse(await readFile(metadataFile, 'utf8'));
      return { ...metadata, revision: await projectRevision(directory), ...projectLocation(workspace, directory), files: await inventory(directory) };
    });
  }

  if (name === 'motion_godot_read_file') {
    const directory = await projectDirectory(workspace, args.id);
    const relative = cleanRelativePath(args.path);
    if (!WRITABLE_EXTENSIONS.has(path.extname(relative).toLowerCase())) {
      throw new Error('Unsupported UTF-8 source file extension');
    }
    const target = await safeTarget(directory, relative);
    const info = await lstat(target);
    if (!info.isFile() || info.size > MAX_FILE_BYTES) throw new Error('File is not a readable UTF-8 source file or exceeds 8 MiB');
    return { id: args.id, path: cleanRelativePath(args.path), content: await readFile(target, 'utf8'), size: info.size };
  }

  if (name === 'motion_godot_write_files') {
    const directory = await projectDirectory(workspace, args.id);
    assertProjectId(args.id);
    const gate = godotGate(args, args.id);
    return lockProject(directory, async () => {
      const { result, replayed } = await store.runMutation({
        scope: `godot:${args.id}:write_files`,
        gate,
        input: { operation: 'write_files', args: stripGodotGate(args) },
        currentRevision: () => projectRevision(directory),
        operation: async () => {
          if (!Array.isArray(args.files) || args.files.length < 1 || args.files.length > 100) throw new Error('files must contain 1–100 entries');
          const seen = new Set<string>();
          let totalBytes = 0;
          const changes: GodotChange[] = [];
          for (const raw of args.files) {
            if (!raw || typeof raw !== 'object' || typeof (raw as any).path !== 'string' || typeof (raw as any).content !== 'string') {
              throw new Error('Each file requires a path and UTF-8 content');
            }
            const relative = cleanRelativePath((raw as any).path);
            const extension = path.extname(relative).toLowerCase();
            const basename = path.posix.basename(relative);
            if (!WRITABLE_EXTENSIONS.has(extension) && !WRITABLE_FILENAMES.has(basename)) {
              throw new Error('Unsupported text source extension or build file: ' + basename);
            }
            if (seen.has(relative)) throw new Error('Duplicate path in write batch: ' + relative);
            seen.add(relative);
            const bytes = Buffer.byteLength((raw as any).content, 'utf8');
            if (bytes > MAX_FILE_BYTES) throw new Error('File exceeds 8 MiB: ' + relative);
            totalBytes += bytes;
            if (totalBytes > MAX_BATCH_BYTES) throw new Error('Write batch exceeds 8 MiB');
            changes.push({ path: relative, content: (raw as any).content });
          }
          const revision = await transact(directory, changes, gate.expectedRevision);
          return { id: args.id, revision, written: changes.map(file => ({ path: file.path, bytes: Buffer.byteLength(file.content ?? '', 'utf8') })), execution: { planId: gate.planId, taskId: gate.taskId, planRevision: gate.planRevision, projectRevision: revision } };
        },
      });
      return replayed ? { ...result, replayed: true } : result;
    });
  }

  if (name === 'motion_godot_build_scene') {
    const directory = await projectDirectory(workspace, args.id);
    assertProjectId(args.id);
    const gate = godotGate(args, args.id);
    return lockProject(directory, async () => {
      const { result, replayed } = await store.runMutation({
        scope: `godot:${args.id}:build_scene`,
        gate,
        input: { operation: 'build_scene', args: stripGodotGate(args) },
        currentRevision: () => projectRevision(directory),
        operation: async () => {
          const scene = buildGodotScene(args);
          for (const resource of scene.extResources) {
            const target = await safeTarget(directory, resource.path).catch(() => null);
            const info = target ? await lstat(target).catch(() => null) : null;
            if (!info?.isFile()) throw new Error('Scene resource does not exist: ' + resource.path);
          }
          const revision = await transact(directory, [{ path: scene.scenePath, content: scene.content }], gate.expectedRevision);
          return {
            id: args.id,
            revision,
            scenePath: scene.scenePath,
            nodeCount: scene.nodeCount,
            extResources: scene.extResources,
            subResources: scene.subResources,
            execution: { planId: gate.planId, taskId: gate.taskId, planRevision: gate.planRevision, projectRevision: revision },
          };
        },
      });
      return replayed ? { ...result, replayed: true } : result;
    });
  }

  if (name === 'motion_godot_import_asset') {
    const directory = await projectDirectory(workspace, args.id);
    assertProjectId(args.id);
    const gate = godotGate(args, args.id);
    const inspected = await inspectGodotAsset(args.sourcePath);
    const targetPath = cleanRelativePath(args.targetPath);
    if (ASSET_KINDS[path.extname(targetPath).toLowerCase()] !== inspected.kind) {
      throw new Error('Asset targetPath extension must match the source asset type');
    }
    return lockProject(directory, async () => {
      const { result, replayed } = await store.runMutation({
        scope: `godot:${args.id}:import_asset`,
        gate,
        input: { operation: 'import_asset', args: { ...stripGodotGate(args), sourceHash: inspected.hash } },
        currentRevision: () => projectRevision(directory),
        operation: async () => {
          const current = await inspectGodotAsset(args.sourcePath);
          if (current.hash !== inspected.hash) throw new Error('Asset source changed during import');
          const revision = await transact(directory, [{ path: targetPath, source: current.path }], gate.expectedRevision);
          return {
            id: args.id,
            revision,
            path: targetPath,
            kind: current.kind,
            size: current.size,
            hash: current.hash,
            note: 'Binary asset copied and signature-checked. Godot generates import metadata when the project is opened in the editor.',
            execution: { planId: gate.planId, taskId: gate.taskId, planRevision: gate.planRevision, projectRevision: revision },
          };
        },
      });
      return replayed ? { ...result, replayed: true } : result;
    });
  }

  if (name === 'motion_godot_install_android_arm64_extension') {
    const directory = await projectDirectory(workspace, args.id);
    assertProjectId(args.id);
    const gate = godotGate(args, args.id);
    return lockProject(directory, async () => {
      const { result, replayed } = await store.runMutation({
        scope: `godot:${args.id}:install_android_arm64_extension`,
        gate,
        input: { operation: 'install_android_arm64_extension', args: stripGodotGate(args) },
        currentRevision: () => projectRevision(directory),
        operation: async () => {
          if (typeof args.extensionName !== 'string' || !/^[a-z][a-z0-9_-]{0,39}$/.test(args.extensionName)) {
            throw new Error('extensionName must be a lowercase project-safe identifier');
          }
          if (typeof args.entrySymbol !== 'string' || !/^[A-Za-z_][A-Za-z0-9_]{0,99}$/.test(args.entrySymbol)) {
            throw new Error('entrySymbol must be a valid C symbol');
          }
          if (args.className !== undefined && (typeof args.className !== 'string' || !/^[A-Za-z_][A-Za-z0-9_]{0,99}$/.test(args.className))) {
            throw new Error('className must be a valid Godot class identifier');
          }
          if (args.sourceDebugPath === args.sourceReleasePath) {
            throw new Error('Debug and Release source paths must refer to different build artifacts');
          }
          const debug = await inspectAndroidArm64Library(args.sourceDebugPath);
          const release = await inspectAndroidArm64Library(args.sourceReleasePath);
          const debugRelative = 'bin/android/lib' + args.extensionName + '.android.template_debug.arm64.so';
          const releaseRelative = 'bin/android/lib' + args.extensionName + '.android.template_release.arm64.so';
          const descriptorPath = 'bin/' + args.extensionName + '.gdextension';
          const descriptor = [
            '[configuration]',
            '',
            'entry_symbol = "' + args.entrySymbol + '"',
            'compatibility_minimum = "4.7"',
            'reloadable = false',
            '',
            '[libraries]',
            'android.arm64.single.debug = "./android/' + path.posix.basename(debugRelative) + '"',
            'android.arm64.single.release = "./android/' + path.posix.basename(releaseRelative) + '"',
            '',
          ].join('\n');
          const revision = await transact(directory, [
            { path: debugRelative, source: debug.path },
            { path: releaseRelative, source: release.path },
            { path: descriptorPath, content: descriptor },
          ], gate.expectedRevision);
          return {
            id: args.id,
            revision,
            extensionName: args.extensionName,
            descriptorPath,
            entrySymbol: args.entrySymbol,
            className: args.className ?? null,
            architecture: 'aarch64',
            libraries: [
              { configuration: 'debug', path: debugRelative, size: debug.size },
              { configuration: 'release', path: releaseRelative, size: release.size },
            ],
            note: 'ELF header and architecture checked. Godot loading and exported class registration still need to be tested in the engine.',
            execution: { planId: gate.planId, taskId: gate.taskId, planRevision: gate.planRevision, projectRevision: revision },
          };
        },
      });
      return replayed ? { ...result, replayed: true } : result;
    });
  }

  if (name === 'motion_godot_validate_project') {
    const directory = await projectDirectory(workspace, args.id);
    assertProjectId(args.id);
    const gate = godotGate(args, args.id);
    return lockProject(directory, async () => {
      const { result, replayed } = await store.runMutation({
        scope: `godot:${args.id}:validate_project`,
        gate,
        input: { operation: 'validate_project', args: stripGodotGate(args) },
        currentRevision: () => projectRevision(directory),
        operation: async () => {
          await recoverTransactions(directory);
          const errors: string[] = [];
          const warnings: string[] = [];
          const projectFile = path.join(directory, 'project.godot');
          const projectText = await readFile(projectFile, 'utf8').catch(() => '');
          if (!projectText) errors.push('Missing project.godot');
          if (!/^config_version=5$/m.test(projectText)) errors.push('project.godot must use config_version=5');
          const mainSceneMatch = projectText.match(/^run\/main_scene\s*=\s*"res:\/\/([^"]+)"$/m);
          if (!mainSceneMatch) {
            errors.push('Missing or invalid application/run/main_scene setting');
          } else {
            let sceneTarget: string | null = null;
            try {
              sceneTarget = await safeTarget(directory, cleanRelativePath(mainSceneMatch[1]));
            } catch { /* Report the unsafe or absent scene below. */ }
            if (!sceneTarget) errors.push('Main scene does not exist or uses an unsafe path: ' + mainSceneMatch[1]);
          }
          const allFiles = await inventory(directory);
          // Resource-graph checks for every scene: external resource files must
          // exist, ExtResource/SubResource references must be defined, and node
          // parents must resolve to earlier nodes.
          for (const sceneFile of allFiles.filter(item => item.path.endsWith('.tscn'))) {
            const sceneText = await readFile(path.join(directory, sceneFile.path), 'utf8');
            const resourcePaths = [...sceneText.matchAll(/(?:path|source_file)\s*=\s*"res:\/\/([^"]+)"/g)].map(match => match[1]);
            for (const reference of resourcePaths) {
              try {
                const target = await safeTarget(directory, cleanRelativePath(reference));
                const info = await lstat(target);
                if (!info.isFile()) errors.push('Scene resource is not a file: ' + reference);
              } catch { errors.push('Missing or unsafe scene resource: ' + reference); }
            }
            const extIds = new Set<string>();
            for (const match of sceneText.matchAll(/\[ext_resource[^\]]*\bid="([^"]+)"/g)) {
              if (extIds.has(match[1])) errors.push(`Duplicate ExtResource id in ${sceneFile.path}: ${match[1]}`);
              extIds.add(match[1]);
            }
            const subIds = new Set<string>();
            for (const match of sceneText.matchAll(/\[sub_resource[^\]]*\bid="([^"]+)"/g)) {
              if (subIds.has(match[1])) errors.push(`Duplicate SubResource id in ${sceneFile.path}: ${match[1]}`);
              subIds.add(match[1]);
            }
            for (const match of sceneText.matchAll(/ExtResource\("([^"]+)"\)/g)) {
              if (!extIds.has(match[1])) errors.push(`Scene ${sceneFile.path} references undefined ExtResource: ${match[1]}`);
            }
            for (const match of sceneText.matchAll(/SubResource\("([^"]+)"\)/g)) {
              if (!subIds.has(match[1])) errors.push(`Scene ${sceneFile.path} references undefined SubResource: ${match[1]}`);
            }
            const nodePaths = new Set<string>();
            let sawRoot = false;
            for (const match of sceneText.matchAll(/\[node ([^\]]+)\]/g)) {
              const attributes = match[1];
              const nodeName = attributes.match(/\bname="([^"]+)"/)?.[1];
              if (!nodeName) { errors.push(`Scene ${sceneFile.path} contains a node without a name`); continue; }
              const parent = attributes.match(/\bparent="([^"]+)"/)?.[1];
              if (parent === undefined) {
                if (sawRoot) errors.push(`Scene ${sceneFile.path} contains more than one root node`);
                sawRoot = true;
                continue;
              }
              if (parent !== '.' && !nodePaths.has(parent)) {
                errors.push(`Scene ${sceneFile.path} node ${nodeName} references unknown parent: ${parent}`);
                continue;
              }
              const nodePath = parent === '.' ? nodeName : parent + '/' + nodeName;
              if (nodePaths.has(nodePath)) errors.push(`Scene ${sceneFile.path} contains duplicate node path: ${nodePath}`);
              nodePaths.add(nodePath);
            }
            if (!sawRoot) errors.push(`Scene ${sceneFile.path} has no root node`);
          }
          for (const file of allFiles.filter(item => item.path.endsWith('.gdextension'))) {
            const descriptor = await readFile(path.join(directory, file.path), 'utf8');
            const base = path.posix.dirname(file.path);
            const libraryEntries = [...descriptor.matchAll(/^android\.arm64\.(?:single|double)\.(?:debug|release)\s*=\s*"([^"]+)"\s*$/gm)];
            for (const entry of libraryEntries) {
              const relativeLibrary = path.posix.normalize(path.posix.join(base, entry[1].replace(/^\.\//, '')));
              try {
                const target = await safeTarget(directory, relativeLibrary);
                const info = await lstat(target);
                if (!info.isFile()) errors.push('Android ARM64 library is not a file: ' + relativeLibrary);
              } catch { errors.push('Missing Android ARM64 library: ' + relativeLibrary); }
            }
            if (!libraryEntries.length) warnings.push('No Android ARM64 library entries found in ' + file.path);
          }
          for (const file of allFiles) {
            const kind = ASSET_KINDS[path.extname(file.path).toLowerCase()];
            if (kind) {
              const handle = await openFile(path.join(directory, file.path), 'r');
              const header = Buffer.alloc(16);
              let bytesRead = 0;
              try {
                ({ bytesRead } = await handle.read(header, 0, header.length, 0));
              } finally {
                await handle.close();
              }
              if (!assetSignatureMatches(kind, header.subarray(0, bytesRead))) {
                errors.push('Asset file signature does not match its extension: ' + file.path);
              }
            }
            if (file.path.endsWith('.import')) {
              const importText = await readFile(path.join(directory, file.path), 'utf8');
              const sourceMatch = importText.match(/^source_file\s*=\s*"res:\/\/([^"]+)"$/m);
              if (sourceMatch) {
                try {
                  const target = await safeTarget(directory, cleanRelativePath(sourceMatch[1]));
                  const info = await lstat(target);
                  if (!info.isFile()) errors.push('Import source is not a file: ' + sourceMatch[1]);
                } catch { errors.push('Missing or unsafe import source: ' + sourceMatch[1]); }
              }
            }
          }
          if (!/renderer\/rendering_method(?:\.mobile)?\s*=\s*"gl_compatibility"/.test(projectText)) {
            warnings.push('Compatibility renderer is not explicitly configured; test performance on the target Android device.');
          }
          const runtimeOptions = godotRuntimeOptions(args);
          let runtime: GodotRuntimeValidation = {
            status: 'not_requested',
            iterations: runtimeOptions.iterations,
            timeoutMs: runtimeOptions.timeoutMs,
            commands: [],
            errors: [],
            warnings: [],
          };
          if (runtimeOptions.requested) {
            if (errors.length) {
              runtime = { ...runtime, status: 'skipped', errors: ['Godot runtime validation skipped because static validation failed'] };
              warnings.push('Godot runtime validation was requested but skipped because static validation failed.');
            } else {
              const revisionBeforeRuntime = await projectRevision(directory);
              runtime = await runGodotRuntimeValidation(directory, revisionBeforeRuntime, runtimeOptions);
              errors.push(...runtime.errors);
              warnings.push(...runtime.warnings);
              if (runtime.status === 'passed') {
                warnings.push('Godot headless runtime validation passed for import and main-scene boot in a temporary copy; gameplay, visual output, Android export, and on-device GDExtension loading remain separate checks.');
              }
            }
          } else {
            warnings.push('Static validation only: open the project in Godot 4.7 to check engine parsing and runtime behavior.');
          }
          const revision = await projectRevision(directory);
          return { id: args.id, revision, ok: errors.length === 0, errors, warnings, fileCount: allFiles.length, runtime, execution: { planId: gate.planId, taskId: gate.taskId, planRevision: gate.planRevision, projectRevision: revision } };
        },
      });
      if (!replayed) {
        await store.recordEvidenceAndComplete({
          gate,
          projectRevision: result.revision,
          kind: result.runtime.status === 'not_requested' ? 'godot-validation' : 'godot-runtime-validation',
          passed: Boolean(result.ok),
          diagnostics: result.errors,
          warnings: result.warnings,
          details: {
            fileCount: result.fileCount,
            errors: result.errors.length,
            warnings: result.warnings.length,
            runtime: {
              status: result.runtime.status,
              binary: result.runtime.binary ?? null,
              copiedFiles: result.runtime.copiedFiles ?? null,
              copiedBytes: result.runtime.copiedBytes ?? null,
              commands: result.runtime.commands.map(command => ({
                name: command.name,
                exitCode: command.exitCode,
                signal: command.signal,
                timedOut: command.timedOut,
                durationMs: command.durationMs,
                outputBytes: command.outputBytes,
                errorLines: command.errorLines.length,
                warningLines: command.warningLines.length,
              })),
            },
          },
        });
      }
      return replayed ? { ...result, replayed: true } : result;
    });
  }

  throw new Error('Unknown Godot tool: ' + name);
}
