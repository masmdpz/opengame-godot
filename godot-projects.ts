import { spawn } from 'node:child_process';
import { createHash, randomUUID } from 'node:crypto';
import { constants } from 'node:fs';
import { access, chmod, copyFile, lstat, mkdir, mkdtemp, open as openFile, readFile, readdir, realpath, rename, rm, stat, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { atomicJson, cloneFile, fileHash, jsonFile } from './phase1-versions.ts';
import { GameExecutionStore } from './gateway/game-execution.ts';
import { findGodotTemplate, godotTemplateTargetPath } from './shared/godot-templates.ts';
import { zip } from './scripts/zip.mjs';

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
  '.glb': 'glb', '.gltf': 'gltf', '.obj': 'obj',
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

async function readAssetRange(filePath: string, length: number, position = 0): Promise<Buffer> {
  const handle = await openFile(filePath, 'r');
  const buffer = Buffer.alloc(length);
  try {
    const { bytesRead } = await handle.read(buffer, 0, length, position);
    return buffer.subarray(0, bytesRead);
  } finally {
    await handle.close();
  }
}

/**
 * glTF extensions the pipeline cannot import honestly: compressed
 * geometry / textures would need decoder support the pipeline does not
 * verify, so they are rejected by name instead of failing opaquely in
 * Godot. (Maker briefs that declare them degrade at plan time instead;
 * see classifyMakerAsset in shared/maker-planner.ts.)
 */
const UNSUPPORTED_GLB_EXTENSIONS = new Set([
  'KHR_draco_mesh_compression',
  'EXT_meshopt_compression',
  'KHR_texture_basisu',
]);

type GltfDocument = {
  asset?: { version?: unknown };
  buffers?: Array<{ uri?: unknown }>;
  images?: Array<{ uri?: unknown }>;
  extensionsUsed?: unknown;
  extensionsRequired?: unknown;
  skins?: unknown;
  animations?: unknown;
  meshes?: unknown;
  scenes?: unknown;
};

/**
 * Shared glTF document validation for GLB and .gltf: self-contained
 * buffers and images, no unsupported compression extensions, and real
 * meshes + scenes to instance. Skins and animations are supported:
 * Godot imports glTF skeletal animation natively.
 */
function validateGltfDocument(parsed: GltfDocument, invalid: (reason: string) => Error): void {
  if (parsed.asset?.version !== '2.0') throw invalid('asset.version must be "2.0"');
  if ((parsed.buffers !== undefined && !Array.isArray(parsed.buffers))
    || (parsed.images !== undefined && !Array.isArray(parsed.images))) {
    throw invalid('buffers/images must be arrays');
  }
  // Self-contained only: external buffer/image references would break
  // when Godot imports the archive on the user's device, because the
  // referenced files are not part of the project. Embedded (no uri)
  // and data: URIs are fine.
  const external = (entries?: Array<{ uri?: unknown }>) =>
    (entries ?? []).some(entry => typeof entry?.uri === 'string' && entry.uri !== '' && !entry.uri.startsWith('data:'));
  if (external(parsed.buffers) || external(parsed.images)) {
    throw invalid('model must be self-contained; external buffer/image URIs are not supported (re-export as a self-contained GLB)');
  }
  const declaredExtensions = [
    ...(Array.isArray(parsed.extensionsRequired) ? parsed.extensionsRequired : []),
    ...(Array.isArray(parsed.extensionsUsed) ? parsed.extensionsUsed : []),
  ].filter((entry): entry is string => typeof entry === 'string');
  const unsupportedExtension = declaredExtensions.find(entry =>
    UNSUPPORTED_GLB_EXTENSIONS.has(entry) || /draco|meshopt|basisu/i.test(entry));
  if (unsupportedExtension) {
    throw invalid(`extension ${unsupportedExtension} is not supported (no Draco/Meshopt/BasisU decoding); re-export the model without compression`);
  }
  if (!Array.isArray(parsed.meshes) || parsed.meshes.length === 0) {
    throw invalid('model declares no meshes; there is nothing to instance');
  }
  if (!Array.isArray(parsed.scenes) || parsed.scenes.length === 0) {
    throw invalid('model declares no scenes; there is nothing to instance');
  }
}

/**
 * Validate a GLB container beyond its header. Throws with the specific
 * reason; returns nothing on pass.
 */
async function inspectGlbContainer(filePath: string, size: number): Promise<void> {
  const name = path.basename(filePath);
  const invalid = (reason: string): Error => new Error(`Invalid GLB asset ${name}: ${reason}`);
  if (size < 20 || size > MAX_ASSET_BYTES) throw invalid('file size is outside the GLB container bounds');
  const header = await readAssetRange(filePath, 20);
  if (header.length < 20 || header.toString('ascii', 0, 4) !== 'glTF') {
    throw invalid('missing glTF binary magic');
  }
  if (header.readUInt32LE(4) !== 2) throw invalid('only GLB version 2 is supported');
  if (header.readUInt32LE(8) !== size) throw invalid('declared container length does not match the file size');
  const jsonLength = header.readUInt32LE(12);
  if (header.readUInt32LE(16) !== 0x4e4f534a) throw invalid('first chunk is not the JSON chunk');
  if (jsonLength === 0 || jsonLength > size - 20 || jsonLength > MAX_ASSET_BYTES) {
    throw invalid('JSON chunk length is outside the container');
  }
  const jsonBytes = await readAssetRange(filePath, jsonLength, 20);
  if (jsonBytes.length !== jsonLength) throw invalid('JSON chunk is truncated');
  let parsed: GltfDocument;
  try {
    parsed = JSON.parse(jsonBytes.toString('utf8'));
  } catch {
    throw invalid('JSON chunk does not parse');
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw invalid('JSON chunk is not a glTF object');
  }
  validateGltfDocument(parsed, invalid);
}

/**
 * Validate a text .gltf document. Only self-contained documents pass
 * (embedded/data-URI buffers and images); the common multi-file glTF
 * layout (.bin + textures beside it) is rejected by name because those
 * files would not travel with the project archive.
 */
async function inspectGltfDocument(filePath: string, size: number): Promise<void> {
  const name = path.basename(filePath);
  const invalid = (reason: string): Error => new Error(`Invalid glTF asset ${name}: ${reason}`);
  if (size < 2 || size > MAX_ASSET_BYTES) throw invalid('file size is outside the glTF document bounds');
  const bytes = await readAssetRange(filePath, size);
  if (bytes.length !== size) throw invalid('document is truncated');
  let parsed: GltfDocument;
  try {
    parsed = JSON.parse(bytes.toString('utf8'));
  } catch {
    throw invalid('document does not parse as JSON');
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw invalid('document is not a glTF object');
  }
  validateGltfDocument(parsed, invalid);
}

/**
 * Validate a Wavefront OBJ mesh: plain text with vertex and face lines.
 * Godot imports OBJ natively as an ArrayMesh. An external .mtl library
 * is not bundled by this pipeline, so mtllib references are allowed
 * here but materials may fall back in Godot (the Maker planner labels
 * that caveat in its plan warnings).
 */
async function inspectObjMesh(filePath: string, size: number): Promise<void> {
  const name = path.basename(filePath);
  const invalid = (reason: string): Error => new Error(`Invalid OBJ asset ${name}: ${reason}`);
  if (size < 12 || size > MAX_ASSET_BYTES) throw invalid('file size is outside the OBJ bounds');
  const bytes = await readAssetRange(filePath, size);
  if (bytes.length !== size) throw invalid('file is truncated');
  if (bytes.includes(0)) throw invalid('file contains NUL bytes; OBJ must be plain text');
  const text = bytes.toString('utf8');
  if (!/^v\s+-?[\d.]/m.test(text)) throw invalid('OBJ declares no vertices (v lines)');
  if (!/^f\s+\d/m.test(text)) throw invalid('OBJ declares no faces (f lines)');
}

const GODOT_TEMPLATES_DIRECTORY = path.join(fileURLToPath(new URL('./', import.meta.url)), 'godot-templates');

async function readGodotTemplate(template: { file: string }): Promise<{ content: string; sha256: string }> {
  const sourcePath = path.join(GODOT_TEMPLATES_DIRECTORY, template.file);
  const content = await readFile(sourcePath, 'utf8').catch(() => {
    throw new Error('GODOT_TEMPLATE_UNAVAILABLE: template file is missing from the host: ' + template.file);
  });
  if (!content) throw new Error('GODOT_TEMPLATE_UNAVAILABLE: template file is empty: ' + template.file);
  return { content, sha256: createHash('sha256').update(content, 'utf8').digest('hex') };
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
  if (kind === 'glb') {
    await inspectGlbContainer(resolved, info.size);
  } else if (kind === 'gltf') {
    await inspectGltfDocument(resolved, info.size);
  } else if (kind === 'obj') {
    await inspectObjMesh(resolved, info.size);
  } else if (!assetSignatureMatches(kind, await readAssetRange(resolved, 16))) {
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
  // expectedRevision deliberately stays in the fingerprinted input: a
  // requestId replayed after the project changed (new expectedRevision)
  // must conflict explicitly instead of returning the stale receipt.
  const { planId: _planId, taskId: _taskId, planRevision: _planRevision, requestId: _requestId, ...rest } = args;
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
textures/vram_compression/import_etc2_astc=true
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

function sceneString(value: unknown, label: string): string {
  if (typeof value !== 'string') throw new Error(`${label} must be a string`);
  return `"${value.replace(/\\/g, '\\\\').replace(/"/g, '\\"').replace(/\n/g, '\\n').replace(/\r/g, '\\r').replace(/\t/g, '\\t')}"`;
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

function sceneShaderPath(value: unknown, label: string): string {
  const relative = cleanRelativePath(value);
  if (path.extname(relative).toLowerCase() !== '.gdshader') throw new Error(`${label} must reference a .gdshader shader`);
  return relative;
}

const MODEL_EXTENSIONS = new Set(['.glb', '.gltf', '.obj']);

function sceneModelPath(value: unknown, label: string): string {
  // Godot's own res:// spelling is accepted and normalized away.
  const relative = cleanRelativePath(
    typeof value === 'string' ? value.trim().replace(/^res:\/\//, '') : value);
  if (!MODEL_EXTENSIONS.has(path.extname(relative).toLowerCase())) {
    throw new Error(`${label} must reference a supported model file`);
  }
  return relative;
}

function sceneTexturePath(value: unknown, label: string): string {
  const relative = cleanRelativePath(value);
  if (!TEXTURE_EXTENSIONS.has(path.extname(relative).toLowerCase())) {
    throw new Error(`${label} must reference a supported image file`);
  }
  return relative;
}

const AUDIO_EXTENSIONS = new Set(['.wav', '.ogg']);

function sceneAudioPath(value: unknown, label: string): string {
  const relative = cleanRelativePath(value);
  if (!AUDIO_EXTENSIONS.has(path.extname(relative).toLowerCase())) {
    throw new Error(`${label} must reference a supported audio file`);
  }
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
        lines.push(`texture = ExtResource("${extResource('Texture2D', sceneTexturePath(node.texture, `texture of ${nodePath}`))}")`);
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

// Structured 3D scene builder. Generates deterministic .tscn text for the
// Batch 5 foundation subset while reusing the same gate and transaction path.
const SCENE_3D_NODE_TYPES = new Set([
  'Node3D', 'MeshInstance3D', 'ImportedModel3D', 'StaticBody3D', 'RigidBody3D', 'CharacterBody3D',
  'Area3D', 'CollisionShape3D', 'Camera3D', 'DirectionalLight3D', 'OmniLight3D', 'SpotLight3D',
  'AudioStreamPlayer3D', 'AudioStreamPlayer', 'RayCast3D', 'WorldEnvironment', 'Marker3D', 'AnimationPlayer', 'AnimationTree', 'NavigationRegion3D', 'NavigationAgent3D',
  'Skeleton3D', 'BoneAttachment3D', 'MultiplayerSpawner', 'MultiplayerSynchronizer',
  'CanvasLayer', 'Panel', 'Label', 'Button', 'ProgressBar', 'TextureRect', 'GPUParticles3D', 'Label3D', 'Sprite3D',
  'CSGBox3D', 'CSGSphere3D', 'CSGCylinder3D', 'Decal', 'ReflectionProbe', 'MultiMeshInstance3D', 'FogVolume', 'Path3D', 'PathFollow3D',
]);
const CONTROL_TYPES = new Set(['Panel', 'Label', 'Button', 'ProgressBar', 'TextureRect']);
const CSG_TYPES = new Set(['CSGBox3D', 'CSGSphere3D', 'CSGCylinder3D']);
const GEOMETRY_TYPES = new Set(['MeshInstance3D', 'CSGBox3D', 'CSGSphere3D', 'CSGCylinder3D', 'MultiMeshInstance3D']);
const UI_TYPES = new Set(['CanvasLayer', 'Panel', 'Label', 'Button', 'ProgressBar', 'TextureRect']);
const SCENE_3D_ROOT_TYPES = new Set(['Node3D', 'CharacterBody3D', 'StaticBody3D', 'RigidBody3D', 'Area3D']);
const NODE_3D_TYPES = new Set([
  'Node3D', 'MeshInstance3D', 'ImportedModel3D', 'StaticBody3D', 'RigidBody3D', 'CharacterBody3D',
  'Area3D', 'CollisionShape3D', 'Camera3D', 'DirectionalLight3D', 'OmniLight3D', 'SpotLight3D',
  'AudioStreamPlayer3D', 'RayCast3D', 'Marker3D', 'NavigationRegion3D', 'GPUParticles3D', 'Label3D', 'Sprite3D',
  'Skeleton3D', 'BoneAttachment3D',
  'CSGBox3D', 'CSGSphere3D', 'CSGCylinder3D', 'Decal', 'ReflectionProbe', 'MultiMeshInstance3D', 'FogVolume', 'Path3D', 'PathFollow3D',
]);
const LIGHT_3D_TYPES = new Set(['DirectionalLight3D', 'OmniLight3D', 'SpotLight3D']);
const COLLISION_OBJECT_3D_TYPES = new Set(['CharacterBody3D', 'StaticBody3D', 'RigidBody3D', 'Area3D']);

function sceneVector3(value: unknown, label: string): [number, number, number] {
  if (!Array.isArray(value) || value.length !== 3
    || value.some(item => typeof item !== 'number' || !Number.isFinite(item) || Math.abs(item) > MAX_SCENE_COORDINATE)) {
    throw new Error(`${label} must be a triplet of finite numbers`);
  }
  return [value[0], value[1], value[2]];
}

function sceneQuaternion(value: unknown, label: string): [number, number, number, number] {
  if (!Array.isArray(value) || value.length !== 4
    || value.some(item => typeof item !== 'number' || !Number.isFinite(item))) {
    throw new Error(`${label} must be a unit quaternion [x, y, z, w]`);
  }
  const magnitude = Math.hypot(value[0], value[1], value[2], value[3]);
  if (Math.abs(magnitude - 1) > 0.001) throw new Error(`${label} must be a unit quaternion`);
  return [value[0], value[1], value[2], value[3]];
}

function sceneAnimationTargetPath(playerPath: string, targetPath: string): string {
  // Animation track paths resolve relative to the AnimationPlayer's root
  // node, which defaults to the player's parent. The player itself is never
  // the base, so a sibling target is "Box", not "../Box".
  const parentPath = playerPath.includes('/') ? playerPath.slice(0, playerPath.lastIndexOf('/')) : '';
  const from = parentPath === '' ? [] : parentPath.split('/');
  const to = targetPath === '' ? [] : targetPath.split('/');
  let common = 0;
  while (common < from.length && common < to.length && from[common] === to[common]) common++;
  const parts = [...Array.from({ length: from.length - common }, () => '..'), ...to.slice(common)];
  if (parts.length === 0) return '.';
  return parts.join('/');
}

function sceneRelativeNodePath(fromPath: string, toPath: string): string {
  const from = fromPath === '' ? [] : fromPath.split('/');
  const to = toPath === '' ? [] : toPath.split('/');
  let common = 0;
  while (common < from.length && common < to.length && from[common] === to[common]) common++;
  const parts = [...Array.from({ length: from.length - common }, () => '..'), ...to.slice(common)];
  return parts.length === 0 ? '.' : parts.join('/');
}

function scenePositiveVector3(value: unknown, label: string): [number, number, number] {
  const vector = sceneVector3(value, label);
  if (vector.some(item => item <= 0)) throw new Error(`${label} must contain positive numbers`);
  return vector;
}

function sceneFiniteNumber(value: unknown, label: string, minimum: number, maximum: number): number {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < minimum || value > maximum) {
    throw new Error(`${label} must be a finite number between ${minimum} and ${maximum}`);
  }
  return value;
}

function scenePositiveNumber(value: unknown, label: string, maximum = MAX_SCENE_COORDINATE): number {
  if (typeof value !== 'number' || !Number.isFinite(value) || value <= 0 || value > maximum) {
    throw new Error(`${label} must be a positive number`);
  }
  return value;
}

function sceneObject(value: unknown, label: string): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error(`${label} must be an object`);
  return value as Record<string, unknown>;
}

function assertSceneOnlyKeys(value: Record<string, unknown>, allowed: string[], label: string): void {
  const allowedSet = new Set(allowed);
  for (const key of Object.keys(value)) {
    if (!allowedSet.has(key)) throw new Error(`${key} is not supported for ${label}`);
  }
}

function sceneEulerBasis(rotation: [number, number, number]): [[number, number, number], [number, number, number], [number, number, number]] {
  const [rx, ry, rz] = rotation;
  const cx = Math.cos(rx), sx = Math.sin(rx);
  const cy = Math.cos(ry), sy = Math.sin(ry);
  const cz = Math.cos(rz), sz = Math.sin(rz);
  // Godot's default Euler order is YXZ; the triples below are the basis
  // AXES (columns of the rotation matrix), matching Basis.from_euler.
  // Both Transform3D serialization and the MultiMesh buffer store the
  // matrix ROWS instead, so emitters must transpose via
  // sceneBasisRowValues. Emitting the axes directly inverted every
  // rotated node and MultiMesh instance (OG-P1-004, verified against
  // Godot 4.7.2 Basis/Transform3D/MultiMesh buffer readback).
  return [
    [cy * cz + sy * sx * sz, cx * sz, -sy * cz + cy * sx * sz],
    [-cy * sz + sy * sx * cz, cx * cz, sy * sz + cy * sx * cz],
    [sy * cx, -sx, cy * cx],
  ];
}

/** Quaternion [x, y, z, w] for an Euler triple in Godot's YXZ order. */
function sceneEulerQuaternion(rotation: [number, number, number]): [number, number, number, number] {
  const [rx, ry, rz] = rotation;
  const qx: [number, number, number, number] = [Math.sin(rx / 2), 0, 0, Math.cos(rx / 2)];
  const qy: [number, number, number, number] = [0, Math.sin(ry / 2), 0, Math.cos(ry / 2)];
  const qz: [number, number, number, number] = [0, 0, Math.sin(rz / 2), Math.cos(rz / 2)];
  const multiply = (
    a: [number, number, number, number], b: [number, number, number, number],
  ): [number, number, number, number] => [
    a[3] * b[0] + a[0] * b[3] + a[1] * b[2] - a[2] * b[1],
    a[3] * b[1] - a[0] * b[2] + a[1] * b[3] + a[2] * b[0],
    a[3] * b[2] + a[0] * b[1] - a[1] * b[0] + a[2] * b[3],
    a[3] * b[3] - a[0] * b[0] - a[1] * b[1] - a[2] * b[2],
  ];
  return multiply(multiply(qy, qx), qz);
}

/**
 * Rotation-matrix rows (9 values) for Transform3D serialization and the
 * MultiMesh buffer, which both store rows, not basis axes. Each axis is
 * scaled by its own scale component before transposing.
 */
function sceneBasisRowValues(
  rotation: [number, number, number],
  scale: [number, number, number],
): number[] {
  const axes = sceneEulerBasis(rotation);
  return [
    axes[0][0] * scale[0], axes[1][0] * scale[1], axes[2][0] * scale[2],
    axes[0][1] * scale[0], axes[1][1] * scale[1], axes[2][1] * scale[2],
    axes[0][2] * scale[0], axes[1][2] * scale[1], axes[2][2] * scale[2],
  ];
}

function sceneTransform3d(node: Record<string, unknown>, nodePath: string): string | null {
  if (node.position === undefined && node.rotation === undefined && node.scale === undefined) return null;
  const position = node.position === undefined ? [0, 0, 0] : sceneVector3(node.position, `position of ${nodePath}`);
  const rotation: [number, number, number] = node.rotation === undefined ? [0, 0, 0] : sceneVector3(node.rotation, `rotation of ${nodePath}`);
  const scale: [number, number, number] = node.scale === undefined ? [1, 1, 1] : sceneVector3(node.scale, `scale of ${nodePath}`);
  if (scale.some(item => item === 0)) throw new Error(`scale of ${nodePath} must not contain zero`);
  const values = [
    ...sceneBasisRowValues(rotation, scale),
    position[0], position[1], position[2],
  ];
  return `transform = Transform3D(${values.map(formatSceneNumber).join(', ')})`;
}

function buildGodotScene3d(args: Record<string, unknown>) {
  const scenePath = cleanRelativePath(args.scenePath);
  if (!scenePath.toLowerCase().endsWith('.tscn')) throw new Error('scenePath must reference a .tscn scene');
  const rootName = sceneNodeName(args.rootName, 'rootName');
  if (typeof args.rootType !== 'string' || !SCENE_3D_ROOT_TYPES.has(args.rootType)) {
    throw new Error('rootType must be one of: ' + [...SCENE_3D_ROOT_TYPES].join(', '));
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
  const addSubResource = (type: string, lines: string[]): string => {
    const id = `${type}_${subResources.length + 1}`;
    subResources.push({ id, type, lines });
    return id;
  };

  const buildPrimitiveMesh = (rawMesh: unknown, nodePath: string): string => {
    const mesh = sceneObject(rawMesh, `mesh of ${nodePath}`);
    const kind = mesh.kind;
    if (kind === 'box') {
      assertSceneOnlyKeys(mesh, ['kind', 'size'], `box mesh of ${nodePath}`);
      const [x, y, z] = scenePositiveVector3(mesh.size, `box mesh size of ${nodePath}`);
      return addSubResource('BoxMesh', [`size = Vector3(${formatSceneNumber(x)}, ${formatSceneNumber(y)}, ${formatSceneNumber(z)})`]);
    }
    if (kind === 'sphere') {
      assertSceneOnlyKeys(mesh, ['kind', 'radius', 'height', 'radialSegments', 'rings'], `sphere mesh of ${nodePath}`);
      const radius = scenePositiveNumber(mesh.radius, `sphere mesh radius of ${nodePath}`);
      const height = mesh.height === undefined ? radius * 2 : scenePositiveNumber(mesh.height, `sphere mesh height of ${nodePath}`);
      const lines = [`radius = ${formatSceneNumber(radius)}`, `height = ${formatSceneNumber(height)}`];
      if (mesh.radialSegments !== undefined) {
        if (!Number.isInteger(mesh.radialSegments) || (mesh.radialSegments as number) < 3 || (mesh.radialSegments as number) > 512) throw new Error(`radialSegments of ${nodePath} must be an integer between 3 and 512`);
        lines.push(`radial_segments = ${mesh.radialSegments}`);
      }
      if (mesh.rings !== undefined) {
        if (!Number.isInteger(mesh.rings) || (mesh.rings as number) < 1 || (mesh.rings as number) > 512) throw new Error(`rings of ${nodePath} must be an integer between 1 and 512`);
        lines.push(`rings = ${mesh.rings}`);
      }
      return addSubResource('SphereMesh', lines);
    }
    if (kind === 'cylinder') {
      assertSceneOnlyKeys(mesh, ['kind', 'topRadius', 'bottomRadius', 'height', 'radialSegments'], `cylinder mesh of ${nodePath}`);
      const topRadius = sceneFiniteNumber(mesh.topRadius, `cylinder topRadius of ${nodePath}`, 0, MAX_SCENE_COORDINATE);
      const bottomRadius = sceneFiniteNumber(mesh.bottomRadius, `cylinder bottomRadius of ${nodePath}`, 0, MAX_SCENE_COORDINATE);
      if (topRadius === 0 && bottomRadius === 0) throw new Error(`cylinder mesh of ${nodePath} must have a positive top or bottom radius`);
      const height = scenePositiveNumber(mesh.height, `cylinder mesh height of ${nodePath}`);
      const lines = [
        `top_radius = ${formatSceneNumber(topRadius)}`,
        `bottom_radius = ${formatSceneNumber(bottomRadius)}`,
        `height = ${formatSceneNumber(height)}`,
      ];
      if (mesh.radialSegments !== undefined) {
        if (!Number.isInteger(mesh.radialSegments) || (mesh.radialSegments as number) < 3 || (mesh.radialSegments as number) > 512) throw new Error(`radialSegments of ${nodePath} must be an integer between 3 and 512`);
        lines.push(`radial_segments = ${mesh.radialSegments}`);
      }
      return addSubResource('CylinderMesh', lines);
    }
    if (kind === 'capsule') {
      assertSceneOnlyKeys(mesh, ['kind', 'radius', 'height'], `capsule mesh of ${nodePath}`);
      const radius = scenePositiveNumber(mesh.radius, `capsule mesh radius of ${nodePath}`);
      const height = scenePositiveNumber(mesh.height, `capsule mesh height of ${nodePath}`);
      if (height < radius * 2) throw new Error(`capsule mesh height of ${nodePath} must be at least twice its radius`);
      return addSubResource('CapsuleMesh', [`radius = ${formatSceneNumber(radius)}`, `height = ${formatSceneNumber(height)}`]);
    }
    if (kind === 'plane') {
      assertSceneOnlyKeys(mesh, ['kind', 'size'], `plane mesh of ${nodePath}`);
      const [x, z] = sceneVector2(mesh.size, `plane mesh size of ${nodePath}`);
      if (x <= 0 || z <= 0) throw new Error(`plane mesh size of ${nodePath} must be positive`);
      return addSubResource('PlaneMesh', [`size = Vector2(${formatSceneNumber(x)}, ${formatSceneNumber(z)})`]);
    }
    throw new Error(`mesh kind of ${nodePath} must be box, sphere, cylinder, capsule, or plane`);
  };

  const buildMaterial = (rawMaterial: unknown, nodePath: string): string => {
    const material = sceneObject(rawMaterial, `material of ${nodePath}`);
    assertSceneOnlyKeys(material, [
      'albedoColor', 'albedoTexture', 'roughness', 'metallic', 'metallicSpecular',
      'roughnessTexture', 'metallicTexture', 'aoTexture', 'aoLightAffect',
      'normalTexture', 'normalScale', 'emissionColor', 'emissionTexture', 'emissionEnergy',
      'uvScale', 'uvOffset', 'textureRepeat', 'shader', 'shaderParams',
    ], `material of ${nodePath}`);
    if (Object.keys(material).length === 0) throw new Error(`material of ${nodePath} requires at least one property`);
    if (material.aoLightAffect !== undefined && material.aoTexture === undefined) {
      throw new Error(`material aoLightAffect of ${nodePath} requires aoTexture`);
    }
    if (material.shader !== undefined) {
      assertSceneOnlyKeys(material, ['shader', 'shaderParams'], `material of ${nodePath}`);
      const shaderLines: string[] = [
        `shader = ExtResource("${extResource('Shader', sceneShaderPath(material.shader, `material shader of ${nodePath}`))}")`,
      ];
      if (material.shaderParams !== undefined) {
        const params = sceneObject(material.shaderParams, `material shaderParams of ${nodePath}`);
        for (const name of Object.keys(params).sort()) {
          if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(name)) {
            throw new Error(`material shader parameter name of ${nodePath} must be a valid shader identifier`);
          }
          const param = sceneObject(params[name], `material shader parameter ${name} of ${nodePath}`);
          assertSceneOnlyKeys(param, ['kind', 'value'], `material shader parameter ${name} of ${nodePath}`);
          const label = `material shader parameter ${name} of ${nodePath}`;
          let formatted: string;
          if (param.kind === 'float') {
            formatted = formatSceneNumber(sceneFiniteNumber(param.value, label, -1000000, 1000000));
          } else if (param.kind === 'int') {
            if (typeof param.value !== 'number' || !Number.isInteger(param.value)) {
              throw new Error(`${label} must be an integer`);
            }
            formatted = String(param.value);
          } else if (param.kind === 'bool') {
            if (typeof param.value !== 'boolean') throw new Error(`${label} must be a boolean`);
            formatted = param.value ? 'true' : 'false';
          } else if (param.kind === 'vec2') {
            const [x, y] = sceneVector2(param.value, label);
            formatted = `Vector2(${formatSceneNumber(x)}, ${formatSceneNumber(y)})`;
          } else if (param.kind === 'vec3') {
            const [x, y, z] = sceneVector3(param.value, label);
            formatted = `Vector3(${formatSceneNumber(x)}, ${formatSceneNumber(y)}, ${formatSceneNumber(z)})`;
          } else if (param.kind === 'vec4') {
            if (!Array.isArray(param.value) || param.value.length !== 4
              || param.value.some(item => typeof item !== 'number' || !Number.isFinite(item) || Math.abs(item) > MAX_SCENE_COORDINATE)) {
              throw new Error(`${label} must contain 4 finite numbers`);
            }
            formatted = `Vector4(${param.value.map((item: number) => formatSceneNumber(item)).join(', ')})`;
          } else if (param.kind === 'color') {
            formatted = sceneColor(param.value, label);
          } else if (param.kind === 'texture') {
            formatted = `ExtResource("${extResource('Texture2D', sceneTexturePath(param.value, label))}")`;
          } else {
            throw new Error(`${label} kind must be float, int, bool, vec2, vec3, vec4, color, or texture`);
          }
          shaderLines.push(`shader_parameter/${name} = ${formatted}`);
        }
      }
      return addSubResource('ShaderMaterial', shaderLines);
    }
    if (material.shaderParams !== undefined) {
      throw new Error(`material shaderParams of ${nodePath} requires shader`);
    }
    if (material.normalScale !== undefined && material.normalTexture === undefined) {
      throw new Error(`material normalScale of ${nodePath} requires normalTexture`);
    }
    if (material.emissionEnergy !== undefined && material.emissionColor === undefined && material.emissionTexture === undefined) {
      throw new Error(`material emissionEnergy of ${nodePath} requires emissionColor or emissionTexture`);
    }
    const lines: string[] = [];
    if (material.albedoColor !== undefined) lines.push(`albedo_color = ${sceneColor(material.albedoColor, `material albedoColor of ${nodePath}`)}`);
    if (material.albedoTexture !== undefined) {
      lines.push(`albedo_texture = ExtResource("${extResource('Texture2D', sceneTexturePath(material.albedoTexture, `material albedoTexture of ${nodePath}`))}")`);
    }
    if (material.roughness !== undefined) lines.push(`roughness = ${formatSceneNumber(sceneFiniteNumber(material.roughness, `material roughness of ${nodePath}`, 0, 1))}`);
    if (material.roughnessTexture !== undefined) {
      lines.push(`roughness_texture = ExtResource("${extResource('Texture2D', sceneTexturePath(material.roughnessTexture, `material roughnessTexture of ${nodePath}`))}")`);
    }
    if (material.metallic !== undefined) lines.push(`metallic = ${formatSceneNumber(sceneFiniteNumber(material.metallic, `material metallic of ${nodePath}`, 0, 1))}`);
    if (material.metallicTexture !== undefined) {
      lines.push(`metallic_texture = ExtResource("${extResource('Texture2D', sceneTexturePath(material.metallicTexture, `material metallicTexture of ${nodePath}`))}")`);
    }
    if (material.metallicSpecular !== undefined) lines.push(`metallic_specular = ${formatSceneNumber(sceneFiniteNumber(material.metallicSpecular, `material metallicSpecular of ${nodePath}`, 0, 1))}`);
    if (material.normalTexture !== undefined) {
      lines.push('normal_enabled = true');
      lines.push(`normal_texture = ExtResource("${extResource('Texture2D', sceneTexturePath(material.normalTexture, `material normalTexture of ${nodePath}`))}")`);
      if (material.normalScale !== undefined) lines.push(`normal_scale = ${formatSceneNumber(sceneFiniteNumber(material.normalScale, `material normalScale of ${nodePath}`, -16, 16))}`);
    }
    if (material.emissionColor !== undefined || material.emissionTexture !== undefined) {
      lines.push('emission_enabled = true');
      if (material.emissionColor !== undefined) lines.push(`emission = ${sceneColor(material.emissionColor, `material emissionColor of ${nodePath}`)}`);
      if (material.emissionTexture !== undefined) {
        lines.push(`emission_texture = ExtResource("${extResource('Texture2D', sceneTexturePath(material.emissionTexture, `material emissionTexture of ${nodePath}`))}")`);
      }
      if (material.emissionEnergy !== undefined) lines.push(`emission_energy_multiplier = ${formatSceneNumber(sceneFiniteNumber(material.emissionEnergy, `material emissionEnergy of ${nodePath}`, 0, 16))}`);
    }
    if (material.aoLightAffect !== undefined) lines.push(`ao_light_affect = ${formatSceneNumber(sceneFiniteNumber(material.aoLightAffect, `material aoLightAffect of ${nodePath}`, 0, 1))}`);
    if (material.aoTexture !== undefined) {
      lines.push(`ao_texture = ExtResource("${extResource('Texture2D', sceneTexturePath(material.aoTexture, `material aoTexture of ${nodePath}`))}")`);
    }
    if (material.uvScale !== undefined) {
      const [x, y] = sceneVector2(material.uvScale, `material uvScale of ${nodePath}`);
      lines.push(`uv1_scale = Vector3(${formatSceneNumber(x)}, ${formatSceneNumber(y)}, 1)`);
    }
    if (material.uvOffset !== undefined) {
      const [x, y] = sceneVector2(material.uvOffset, `material uvOffset of ${nodePath}`);
      lines.push(`uv1_offset = Vector3(${formatSceneNumber(x)}, ${formatSceneNumber(y)}, 0)`);
    }
    if (material.textureRepeat !== undefined) {
      const repeatModes: Record<string, number> = { disabled: 0, enabled: 1, mirror: 2 };
      if (typeof material.textureRepeat !== 'string' || !(material.textureRepeat in repeatModes)) {
        throw new Error(`material textureRepeat of ${nodePath} must be disabled, enabled, or mirror`);
      }
      lines.push(`texture_repeat = ${repeatModes[material.textureRepeat]}`);
    }
    return addSubResource('StandardMaterial3D', lines);
  };

  const buildShape3d = (rawShape: unknown, nodePath: string): string => {
    const shape = sceneObject(rawShape, `shape of ${nodePath}`);
    if (shape.kind === 'box') {
      assertSceneOnlyKeys(shape, ['kind', 'size'], `box shape of ${nodePath}`);
      const [x, y, z] = scenePositiveVector3(shape.size, `box shape size of ${nodePath}`);
      return addSubResource('BoxShape3D', [`size = Vector3(${formatSceneNumber(x)}, ${formatSceneNumber(y)}, ${formatSceneNumber(z)})`]);
    }
    if (shape.kind === 'sphere') {
      assertSceneOnlyKeys(shape, ['kind', 'radius'], `sphere shape of ${nodePath}`);
      const radius = scenePositiveNumber(shape.radius, `sphere shape radius of ${nodePath}`);
      return addSubResource('SphereShape3D', [`radius = ${formatSceneNumber(radius)}`]);
    }
    if (shape.kind === 'capsule') {
      assertSceneOnlyKeys(shape, ['kind', 'radius', 'height'], `capsule shape of ${nodePath}`);
      const radius = scenePositiveNumber(shape.radius, `capsule shape radius of ${nodePath}`);
      const height = scenePositiveNumber(shape.height, `capsule shape height of ${nodePath}`);
      if (height < radius * 2) throw new Error(`capsule shape height of ${nodePath} must be at least twice its radius`);
      return addSubResource('CapsuleShape3D', [`radius = ${formatSceneNumber(radius)}`, `height = ${formatSceneNumber(height)}`]);
    }
    throw new Error(`shape kind of ${nodePath} must be box, sphere, or capsule`);
  };

  const rootLines: string[] = [];
  if (args.rootScript !== undefined) {
    rootLines.push(`script = ExtResource("${extResource('Script', sceneScriptPath(args.rootScript, 'rootScript'))}")`);
  }

  const nodeTypeByPath = new Map<string, string>();
  const nodeModelExtensionByPath = new Map<string, string>();
  const animationPlayerAnimations = new Map<string, Set<string>>();
  const nodeSections: string[] = [];
  for (const raw of args.nodes) {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) throw new Error('Each scene node must be an object');
    const node = raw as Record<string, unknown>;
    const name = sceneNodeName(node.name, 'node name');
    if (typeof node.type !== 'string' || !SCENE_3D_NODE_TYPES.has(node.type)) {
      throw new Error('Unsupported 3D scene node type: ' + String(node.type));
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
    if (parentType === 'ImportedModel3D' && nodeModelExtensionByPath.get(parent) !== '.obj') {
      throw new Error(`Scene node ${nodePath} cannot be a child of ImportedModel3D because imported model children are not editable in the structured builder`);
    }
    if (parentType === 'WorldEnvironment' || parentType === 'CollisionShape3D') {
      throw new Error(`Scene node ${nodePath} cannot be a child of ${parentType}`);
    }
    if (type === 'CanvasLayer' && !NODE_3D_TYPES.has(parentType)) {
      throw new Error(`CanvasLayer ${nodePath} must be a child of a 3D node`);
    }
    if (CONTROL_TYPES.has(type) && !UI_TYPES.has(parentType)) {
      throw new Error(`Control ${nodePath} of type ${type} must be a child of a CanvasLayer or another Control`);
    }
    nodeTypeByPath.set(nodePath, type);

    const isNode3d = NODE_3D_TYPES.has(type);
    const isUi = UI_TYPES.has(type);
    const lines: string[] = [];
    let modelId: string | null = null;
    let modelExtension = '';
    if (type === 'ImportedModel3D') {
      if (node.model === undefined) throw new Error(`ImportedModel3D ${nodePath} requires a model`);
      const modelPath = sceneModelPath(node.model, `model of ${nodePath}`);
      modelExtension = path.extname(modelPath).toLowerCase();
      nodeModelExtensionByPath.set(nodePath, modelExtension);
      // GLB/glTF import as PackedScenes (skins/animations included);
      // OBJ imports as an ArrayMesh on a MeshInstance3D node.
      modelId = extResource(modelExtension === '.obj' ? 'ArrayMesh' : 'PackedScene', modelPath);
    } else if (node.model !== undefined) {
      throw new Error(`model is only supported on ImportedModel3D nodes: ${nodePath}`);
    }
    if (CONTROL_TYPES.has(type)) {
      if (node.rotation !== undefined || node.scale !== undefined) {
        throw new Error(`Node ${nodePath} of type ${type} does not support a 3D transform`);
      }
    } else if (node.position !== undefined || node.rotation !== undefined || node.scale !== undefined) {
      if (!isNode3d) throw new Error(`Node ${nodePath} of type ${type} does not support a 3D transform`);
      const transform = sceneTransform3d(node, nodePath);
      if (transform) lines.push(transform);
    }
    if (node.visible !== undefined) {
      if ((!isNode3d && !isUi) || typeof node.visible !== 'boolean') throw new Error(`visible of ${nodePath} must be a boolean on a 3D or UI node`);
      if (!node.visible) lines.push('visible = false');
    }
    if (node.script !== undefined) {
      if (type === 'ImportedModel3D' && modelExtension !== '.obj') {
        throw new Error(`script is not supported on ImportedModel3D nodes: ${nodePath}`);
      }
      lines.push(`script = ExtResource("${extResource('Script', sceneScriptPath(node.script, `script of ${nodePath}`))}")`);
    }
    if (type === 'ImportedModel3D' && modelExtension === '.obj' && modelId) {
      lines.push(`mesh = ExtResource("${modelId}")`);
    }

    if (CONTROL_TYPES.has(type)) {
      const controlPresets: Record<string, [number, number, number, number]> = {
        topLeft: [0, 0, 0, 0], topRight: [1, 0, 1, 0], bottomLeft: [0, 1, 0, 1], bottomRight: [1, 1, 1, 1],
        centerLeft: [0, 0.5, 0, 0.5], centerTop: [0.5, 0, 0.5, 0], centerRight: [1, 0.5, 1, 0.5],
        centerBottom: [0.5, 1, 0.5, 1], center: [0.5, 0.5, 0.5, 0.5],
        leftWide: [0, 0, 0, 1], topWide: [0, 0, 1, 0], rightWide: [1, 0, 1, 1], bottomWide: [0, 1, 1, 1],
        vcenterWide: [0, 0.5, 1, 0.5], hcenterWide: [0.5, 0, 0.5, 1], fullRect: [0, 0, 1, 1],
      };
      const presetNames = Object.keys(controlPresets);
      const preset = node.anchorsPreset === undefined ? 'topLeft' : node.anchorsPreset;
      if (typeof preset !== 'string' || !(preset in controlPresets)) {
        throw new Error(`anchorsPreset of ${nodePath} must be one of: ${presetNames.join(', ')}`);
      }
      if (node.position !== undefined) {
        const [x, y] = sceneVector2(node.position, `position of ${nodePath}`);
        if (node.size !== undefined) {
          const [w, h] = sceneVector2(node.size, `size of ${nodePath}`);
          if (w < 0 || h < 0) throw new Error(`size of ${nodePath} must not be negative`);
        }
      } else if (node.size !== undefined) {
        sceneVector2(node.size, `size of ${nodePath}`);
      }
      if (node.text !== undefined && type !== 'Label' && type !== 'Button') {
        throw new Error(`text is only supported on Label and Button nodes: ${nodePath}`);
      }
      if ((node.minValue !== undefined || node.maxValue !== undefined || node.value !== undefined || node.showPercentage !== undefined) && type !== 'ProgressBar') {
        throw new Error(`ProgressBar values are only supported on ProgressBar nodes: ${nodePath}`);
      }
      if (type === 'TextureRect' && node.texture === undefined) {
        throw new Error(`TextureRect ${nodePath} requires a texture`);
      }
      if ((node.texture !== undefined || node.expandMode !== undefined || node.stretchMode !== undefined) && type !== 'TextureRect') {
        throw new Error(`texture, expandMode, and stretchMode are only supported on TextureRect nodes: ${nodePath}`);
      }
      if (CONTROL_TYPES.has(parentType)) lines.push('layout_mode = 0');
      const [anchorLeft, anchorTop, anchorRight, anchorBottom] = controlPresets[preset];
      if (preset !== 'topLeft') lines.push(`anchors_preset = ${presetNames.indexOf(preset)}`);
      if (anchorLeft !== 0) lines.push(`anchor_left = ${formatSceneNumber(anchorLeft)}`);
      if (anchorTop !== 0) lines.push(`anchor_top = ${formatSceneNumber(anchorTop)}`);
      if (anchorRight !== 0) lines.push(`anchor_right = ${formatSceneNumber(anchorRight)}`);
      if (anchorBottom !== 0) lines.push(`anchor_bottom = ${formatSceneNumber(anchorBottom)}`);
      const [offsetX, offsetY] = node.position === undefined ? [0, 0] : sceneVector2(node.position, `position of ${nodePath}`);
      const [width, height] = node.size === undefined ? [0, 0] : sceneVector2(node.size, `size of ${nodePath}`);
      const [offsetRight, offsetBottom] = [offsetX + width, offsetY + height];
      if (offsetX !== 0) lines.push(`offset_left = ${formatSceneNumber(offsetX)}`);
      if (offsetY !== 0) lines.push(`offset_top = ${formatSceneNumber(offsetY)}`);
      if (offsetRight !== 0) lines.push(`offset_right = ${formatSceneNumber(offsetRight)}`);
      if (offsetBottom !== 0) lines.push(`offset_bottom = ${formatSceneNumber(offsetBottom)}`);
      if (type === 'TextureRect') {
        lines.push(`texture = ExtResource("${extResource('Texture2D', sceneTexturePath(node.texture, `texture of ${nodePath}`))}")`);
        const expandModes: Record<string, number> = { keepSize: 0, ignoreSize: 1, fitWidth: 2, fitWidthProportional: 3, fitHeight: 4, fitHeightProportional: 5 };
        const stretchModes: Record<string, number> = { scale: 0, tile: 1, keep: 2, keepCentered: 3, keepAspect: 4, keepAspectCentered: 5, keepAspectCovered: 6 };
        if (node.expandMode !== undefined) {
          if (typeof node.expandMode !== 'string' || !(node.expandMode in expandModes)) {
            throw new Error(`expandMode of ${nodePath} must be keepSize, ignoreSize, fitWidth, fitWidthProportional, fitHeight, or fitHeightProportional`);
          }
          if (expandModes[node.expandMode] !== 0) lines.push(`expand_mode = ${expandModes[node.expandMode]}`);
        }
        if (node.stretchMode !== undefined) {
          if (typeof node.stretchMode !== 'string' || !(node.stretchMode in stretchModes)) {
            throw new Error(`stretchMode of ${nodePath} must be scale, tile, keep, keepCentered, keepAspect, keepAspectCentered, or keepAspectCovered`);
          }
          if (stretchModes[node.stretchMode] !== 0) lines.push(`stretch_mode = ${stretchModes[node.stretchMode]}`);
        }
      }
      if (node.text !== undefined) lines.push(`text = ${sceneString(node.text, `text of ${nodePath}`)}`);
      if (type === 'ProgressBar') {
        const min = node.minValue === undefined ? 0 : sceneFiniteNumber(node.minValue, `minValue of ${nodePath}`, -1000000, 1000000);
        const max = node.maxValue === undefined ? 100 : sceneFiniteNumber(node.maxValue, `maxValue of ${nodePath}`, -1000000, 1000000);
        const current = node.value === undefined ? 0 : sceneFiniteNumber(node.value, `value of ${nodePath}`, -1000000, 1000000);
        if (max <= min) throw new Error(`maxValue of ${nodePath} must be greater than minValue`);
        if (current < min || current > max) throw new Error(`value of ${nodePath} must be between minValue and maxValue`);
        if (min !== 0) lines.push(`min_value = ${formatSceneNumber(min)}`);
        if (max !== 100) lines.push(`max_value = ${formatSceneNumber(max)}`);
        if (current !== 0) lines.push(`value = ${formatSceneNumber(current)}`);
        if (node.showPercentage !== undefined) {
          if (typeof node.showPercentage !== 'boolean') throw new Error(`showPercentage of ${nodePath} must be a boolean`);
          if (!node.showPercentage) lines.push('show_percentage = false');
        }
      }
    }

    if (COLLISION_OBJECT_3D_TYPES.has(type)) {
      for (const [field, property] of [['collisionLayer', 'collision_layer'], ['collisionMask', 'collision_mask']] as const) {
        if (node[field] !== undefined) {
          if (!Number.isInteger(node[field]) || (node[field] as number) < 0 || (node[field] as number) > 4294967295) {
            throw new Error(`${field} of ${nodePath} must be an integer between 0 and 4294967295`);
          }
          lines.push(`${property} = ${node[field]}`);
        }
      }
    } else {
      if (node.collisionLayer !== undefined) throw new Error(`collisionLayer is only supported on collision object nodes: ${nodePath}`);
      if (node.collisionMask !== undefined) throw new Error(`collisionMask is only supported on collision object nodes: ${nodePath}`);
    }

    if (COLLISION_OBJECT_3D_TYPES.has(type)) {
      if (node.physicsMaterial !== undefined) {
        const material = sceneObject(node.physicsMaterial, `physicsMaterial of ${nodePath}`);
        assertSceneOnlyKeys(material, ['friction', 'bounce', 'rough', 'absorbent'], `physicsMaterial of ${nodePath}`);
        const materialLines: string[] = [];
        if (material.friction !== undefined) {
          const friction = sceneFiniteNumber(material.friction, `friction of ${nodePath}`, 0, 16);
          if (friction !== 1) materialLines.push(`friction = ${formatSceneNumber(friction)}`);
        }
        if (material.rough !== undefined) {
          if (typeof material.rough !== 'boolean') throw new Error(`rough of ${nodePath} must be a boolean`);
          if (material.rough) materialLines.push('rough = true');
        }
        if (material.bounce !== undefined) {
          const bounce = sceneFiniteNumber(material.bounce, `bounce of ${nodePath}`, 0, 16);
          if (bounce !== 0) materialLines.push(`bounce = ${formatSceneNumber(bounce)}`);
        }
        if (material.absorbent !== undefined) {
          if (typeof material.absorbent !== 'boolean') throw new Error(`absorbent of ${nodePath} must be a boolean`);
          if (material.absorbent) materialLines.push('absorbent = true');
        }
        lines.push(`physics_material_override = SubResource("${addSubResource('PhysicsMaterial', materialLines)}")`);
      }
    } else if (node.physicsMaterial !== undefined) {
      throw new Error(`physicsMaterial is only supported on physics body nodes: ${nodePath}`);
    }

    if (type === 'CharacterBody3D') {
      if (node.motionMode !== undefined) {
        const motionModes: Record<string, number> = { grounded: 0, floating: 1 };
        if (typeof node.motionMode !== 'string' || !(node.motionMode in motionModes)) {
          throw new Error(`motionMode of ${nodePath} must be grounded or floating`);
        }
        lines.push(`motion_mode = ${motionModes[node.motionMode]}`);
      }
      if (node.upDirection !== undefined) {
        const [x, y, z] = sceneVector3(node.upDirection, `upDirection of ${nodePath}`);
        if (x === 0 && y === 0 && z === 0) throw new Error(`upDirection of ${nodePath} must not be zero`);
        lines.push(`up_direction = Vector3(${formatSceneNumber(x)}, ${formatSceneNumber(y)}, ${formatSceneNumber(z)})`);
      }
      for (const [field, property, emitWhen] of [
        ['slideOnCeiling', 'slide_on_ceiling', false],
        ['floorStopOnSlope', 'floor_stop_on_slope', false],
        ['floorConstantSpeed', 'floor_constant_speed', true],
        ['floorBlockOnWall', 'floor_block_on_wall', false],
      ] as const) {
        if (node[field] !== undefined) {
          if (typeof node[field] !== 'boolean') throw new Error(`${field} of ${nodePath} must be a boolean`);
          if (node[field] === emitWhen) lines.push(`${property} = ${emitWhen}`);
        }
      }
      if (node.floorMaxAngleDegrees !== undefined) {
        const degrees = sceneFiniteNumber(node.floorMaxAngleDegrees, `floorMaxAngleDegrees of ${nodePath}`, 0, 180);
        lines.push(`floor_max_angle = ${formatSceneNumber(degrees * Math.PI / 180)}`);
      }
      if (node.wallMinSlideAngleDegrees !== undefined) {
        const degrees = sceneFiniteNumber(node.wallMinSlideAngleDegrees, `wallMinSlideAngleDegrees of ${nodePath}`, 0, 180);
        lines.push(`wall_min_slide_angle = ${formatSceneNumber(degrees * Math.PI / 180)}`);
      }
      if (node.floorSnapLength !== undefined) lines.push(`floor_snap_length = ${formatSceneNumber(sceneFiniteNumber(node.floorSnapLength, `floorSnapLength of ${nodePath}`, 0, 1000))}`);
      if (node.safeMargin !== undefined) lines.push(`safe_margin = ${formatSceneNumber(sceneFiniteNumber(node.safeMargin, `safeMargin of ${nodePath}`, 0.001, 256))}`);
      if (node.maxSlides !== undefined) {
        if (!Number.isInteger(node.maxSlides) || (node.maxSlides as number) < 1 || (node.maxSlides as number) > 128) {
          throw new Error(`maxSlides of ${nodePath} must be an integer between 1 and 128`);
        }
        lines.push(`max_slides = ${node.maxSlides}`);
      }
      if (node.platformOnLeave !== undefined) {
        const platformModes: Record<string, number> = { addVelocity: 0, addUpwardVelocity: 1, doNothing: 2 };
        if (typeof node.platformOnLeave !== 'string' || !(node.platformOnLeave in platformModes)) {
          throw new Error(`platformOnLeave of ${nodePath} must be addVelocity, addUpwardVelocity, or doNothing`);
        }
        lines.push(`platform_on_leave = ${platformModes[node.platformOnLeave]}`);
      }
      for (const [field, property] of [['platformFloorLayers', 'platform_floor_layers'], ['platformWallLayers', 'platform_wall_layers']] as const) {
        if (node[field] !== undefined) {
          if (!Number.isInteger(node[field]) || (node[field] as number) < 0 || (node[field] as number) > 4294967295) {
            throw new Error(`${field} of ${nodePath} must be an integer between 0 and 4294967295`);
          }
          lines.push(`${property} = ${node[field]}`);
        }
      }
    } else {
      if (node.motionMode !== undefined) throw new Error(`motionMode is only supported on CharacterBody3D nodes: ${nodePath}`);
      if (node.upDirection !== undefined) throw new Error(`upDirection is only supported on CharacterBody3D nodes: ${nodePath}`);
      if (node.slideOnCeiling !== undefined) throw new Error(`slideOnCeiling is only supported on CharacterBody3D nodes: ${nodePath}`);
      if (node.floorStopOnSlope !== undefined) throw new Error(`floorStopOnSlope is only supported on CharacterBody3D nodes: ${nodePath}`);
      if (node.floorConstantSpeed !== undefined) throw new Error(`floorConstantSpeed is only supported on CharacterBody3D nodes: ${nodePath}`);
      if (node.floorBlockOnWall !== undefined) throw new Error(`floorBlockOnWall is only supported on CharacterBody3D nodes: ${nodePath}`);
      if (node.floorMaxAngleDegrees !== undefined) throw new Error(`floorMaxAngleDegrees is only supported on CharacterBody3D nodes: ${nodePath}`);
      if (node.wallMinSlideAngleDegrees !== undefined) throw new Error(`wallMinSlideAngleDegrees is only supported on CharacterBody3D nodes: ${nodePath}`);
      if (node.floorSnapLength !== undefined) throw new Error(`floorSnapLength is only supported on CharacterBody3D nodes: ${nodePath}`);
      if (node.safeMargin !== undefined) throw new Error(`safeMargin is only supported on CharacterBody3D nodes: ${nodePath}`);
      if (node.maxSlides !== undefined) throw new Error(`maxSlides is only supported on CharacterBody3D nodes: ${nodePath}`);
      if (node.platformOnLeave !== undefined) throw new Error(`platformOnLeave is only supported on CharacterBody3D nodes: ${nodePath}`);
      if (node.platformFloorLayers !== undefined) throw new Error(`platformFloorLayers is only supported on CharacterBody3D nodes: ${nodePath}`);
      if (node.platformWallLayers !== undefined) throw new Error(`platformWallLayers is only supported on CharacterBody3D nodes: ${nodePath}`);
    }

    if (type === 'RigidBody3D') {
      if (node.mass !== undefined) lines.push(`mass = ${formatSceneNumber(scenePositiveNumber(node.mass, `mass of ${nodePath}`, 1000000))}`);
      if (node.gravityScale !== undefined) lines.push(`gravity_scale = ${formatSceneNumber(sceneFiniteNumber(node.gravityScale, `gravityScale of ${nodePath}`, -100, 100))}`);
      if (node.freeze !== undefined) {
        if (typeof node.freeze !== 'boolean') throw new Error(`freeze of ${nodePath} must be a boolean`);
        if (node.freeze) lines.push('freeze = true');
      }
    } else {
      if (node.mass !== undefined) throw new Error(`mass is only supported on RigidBody3D nodes: ${nodePath}`);
      if (node.gravityScale !== undefined) throw new Error(`gravityScale is only supported on RigidBody3D nodes: ${nodePath}`);
      if (node.freeze !== undefined) throw new Error(`freeze is only supported on RigidBody3D nodes: ${nodePath}`);
    }

    if (type === 'Area3D') {
      for (const field of ['monitoring', 'monitorable'] as const) {
        if (node[field] !== undefined) {
          if (typeof node[field] !== 'boolean') throw new Error(`${field} of ${nodePath} must be a boolean`);
          if (!node[field]) lines.push(`${field} = false`);
        }
      }
    } else {
      if (node.monitoring !== undefined) throw new Error(`monitoring is only supported on Area3D nodes: ${nodePath}`);
      if (node.monitorable !== undefined) throw new Error(`monitorable is only supported on Area3D nodes: ${nodePath}`);
    }

    if (GEOMETRY_TYPES.has(type)) {
      const shadowModes: Record<string, number> = { off: 0, on: 1, doubleSided: 2, shadowsOnly: 3 };
      if (node.castShadow !== undefined) {
        if (typeof node.castShadow !== 'string' || !(node.castShadow in shadowModes)) {
          throw new Error(`castShadow of ${nodePath} must be off, on, doubleSided, or shadowsOnly`);
        }
        if (shadowModes[node.castShadow] !== 1) lines.push(`cast_shadow = ${shadowModes[node.castShadow]}`);
      }
      const giModes: Record<string, number> = { disabled: 0, static: 1, dynamic: 2 };
      if (node.giMode !== undefined) {
        if (typeof node.giMode !== 'string' || !(node.giMode in giModes)) {
          throw new Error(`giMode of ${nodePath} must be disabled, static, or dynamic`);
        }
        if (giModes[node.giMode] !== 1) lines.push(`gi_mode = ${giModes[node.giMode]}`);
      }
    } else {
      if (node.castShadow !== undefined) throw new Error(`castShadow is only supported on mesh nodes: ${nodePath}`);
      if (node.giMode !== undefined) throw new Error(`giMode is only supported on mesh nodes: ${nodePath}`);
    }

    if (type === 'MeshInstance3D') {
      if (node.mesh === undefined) throw new Error(`MeshInstance3D ${nodePath} requires a primitive mesh`);
      const meshId = buildPrimitiveMesh(node.mesh, nodePath);
      lines.push(`mesh = SubResource("${meshId}")`);
      if (node.material !== undefined) lines.push(`surface_material_override/0 = SubResource("${buildMaterial(node.material, nodePath)}")`);
    } else {
      if (node.mesh !== undefined) throw new Error(`mesh is only supported on MeshInstance3D nodes: ${nodePath}`);
      if (type === 'ImportedModel3D' && modelExtension === '.obj' && node.material !== undefined) {
        lines.push(`surface_material_override/0 = SubResource("${buildMaterial(node.material, nodePath)}")`);
      } else if (node.material !== undefined && !CSG_TYPES.has(type)) {
        throw new Error(`material is only supported on MeshInstance3D and CSG nodes: ${nodePath}`);
      }
    }

    if (CSG_TYPES.has(type)) {
      if (type === 'CSGBox3D') {
        if (node.csgSize !== undefined) {
          const [x, y, z] = scenePositiveVector3(node.csgSize, `csgSize of ${nodePath}`);
          if (x !== 1 || y !== 1 || z !== 1) lines.push(`size = Vector3(${formatSceneNumber(x)}, ${formatSceneNumber(y)}, ${formatSceneNumber(z)})`);
        }
      } else if (node.csgSize !== undefined) {
        throw new Error(`csgSize is only supported on CSGBox3D nodes: ${nodePath}`);
      }
      if (type === 'CSGSphere3D' || type === 'CSGCylinder3D') {
        if (node.csgRadius !== undefined) {
          const radius = sceneFiniteNumber(node.csgRadius, `csgRadius of ${nodePath}`, 0.01, 100000);
          if (radius !== 0.5) lines.push(`radius = ${formatSceneNumber(radius)}`);
        }
      } else if (node.csgRadius !== undefined) {
        throw new Error(`csgRadius is only supported on CSGSphere3D and CSGCylinder3D nodes: ${nodePath}`);
      }
      if (type === 'CSGCylinder3D') {
        if (node.csgHeight !== undefined) {
          const height = sceneFiniteNumber(node.csgHeight, `csgHeight of ${nodePath}`, 0.01, 100000);
          if (height !== 2) lines.push(`height = ${formatSceneNumber(height)}`);
        }
      } else if (node.csgHeight !== undefined) {
        throw new Error(`csgHeight is only supported on CSGCylinder3D nodes: ${nodePath}`);
      }
      if (type === 'CSGSphere3D') {
        if (node.radialSegments !== undefined) {
          if (!Number.isInteger(node.radialSegments) || (node.radialSegments as number) < 3 || (node.radialSegments as number) > 1024) {
            throw new Error(`radialSegments of ${nodePath} must be an integer between 3 and 1024`);
          }
          if (node.radialSegments !== 12) lines.push(`radial_segments = ${node.radialSegments}`);
        }
        if (node.rings !== undefined) {
          if (!Number.isInteger(node.rings) || (node.rings as number) < 1 || (node.rings as number) > 1024) {
            throw new Error(`rings of ${nodePath} must be an integer between 1 and 1024`);
          }
          if (node.rings !== 6) lines.push(`rings = ${node.rings}`);
        }
      } else {
        if (node.radialSegments !== undefined) throw new Error(`radialSegments is only supported on CSGSphere3D nodes: ${nodePath}`);
        if (node.rings !== undefined) throw new Error(`rings is only supported on CSGSphere3D nodes: ${nodePath}`);
      }
      if (type === 'CSGCylinder3D') {
        if (node.sides !== undefined) {
          if (!Number.isInteger(node.sides) || (node.sides as number) < 3 || (node.sides as number) > 1024) {
            throw new Error(`sides of ${nodePath} must be an integer between 3 and 1024`);
          }
          if (node.sides !== 12) lines.push(`sides = ${node.sides}`);
        }
      } else if (node.sides !== undefined) {
        throw new Error(`sides is only supported on CSGCylinder3D nodes: ${nodePath}`);
      }
      if (node.material !== undefined) lines.push(`material = SubResource("${buildMaterial(node.material, nodePath)}")`);
    } else {
      if (node.csgSize !== undefined) throw new Error(`csgSize is only supported on CSGBox3D nodes: ${nodePath}`);
      if (node.csgRadius !== undefined) throw new Error(`csgRadius is only supported on CSGSphere3D and CSGCylinder3D nodes: ${nodePath}`);
      if (node.csgHeight !== undefined) throw new Error(`csgHeight is only supported on CSGCylinder3D nodes: ${nodePath}`);
      if (node.radialSegments !== undefined) throw new Error(`radialSegments is only supported on CSGSphere3D nodes: ${nodePath}`);
      if (node.rings !== undefined) throw new Error(`rings is only supported on CSGSphere3D nodes: ${nodePath}`);
      if (node.sides !== undefined) throw new Error(`sides is only supported on CSGCylinder3D nodes: ${nodePath}`);
    }

    if (type === 'CollisionShape3D') {
      if (!COLLISION_OBJECT_3D_TYPES.has(parentType)) {
        throw new Error(`CollisionShape3D ${nodePath} must be a child of CharacterBody3D, StaticBody3D, RigidBody3D, or Area3D`);
      }
      if (node.shape === undefined) throw new Error(`CollisionShape3D ${nodePath} requires a shape`);
      lines.push(`shape = SubResource("${buildShape3d(node.shape, nodePath)}")`);
    } else if (node.shape !== undefined) {
      throw new Error(`shape is only supported on CollisionShape3D nodes: ${nodePath}`);
    }

    if (type === 'Camera3D') {
      if (node.current !== undefined) {
        if (typeof node.current !== 'boolean') throw new Error(`current of ${nodePath} must be a boolean`);
        if (node.current) lines.push('current = true');
      }
      if (node.projection !== undefined && node.projection !== 'perspective' && node.projection !== 'orthogonal') {
        throw new Error(`projection of ${nodePath} must be perspective or orthogonal`);
      }
      if (node.projection === 'orthogonal') lines.push('projection = 1');
      if (node.fov !== undefined && node.projection === 'orthogonal') {
        throw new Error(`fov of ${nodePath} requires projection perspective`);
      }
      if (node.size !== undefined && node.projection !== 'orthogonal') {
        throw new Error(`size of ${nodePath} requires projection orthogonal`);
      }
      if (node.fov !== undefined) lines.push(`fov = ${formatSceneNumber(sceneFiniteNumber(node.fov, `fov of ${nodePath}`, 1, 179))}`);
      if (node.size !== undefined) lines.push(`size = ${formatSceneNumber(sceneFiniteNumber(node.size, `size of ${nodePath}`, 0.01, 100000))}`);
      const near = node.near === undefined ? 0.05 : scenePositiveNumber(node.near, `near of ${nodePath}`, 1000);
      const far = node.far === undefined ? 4000 : scenePositiveNumber(node.far, `far of ${nodePath}`, 100000);
      if (far <= near) throw new Error(`far of ${nodePath} must be greater than near`);
      if (node.near !== undefined) lines.push(`near = ${formatSceneNumber(near)}`);
      if (node.far !== undefined) lines.push(`far = ${formatSceneNumber(far)}`);
      if (node.cameraAttributes !== undefined) {
        const attrs = sceneObject(node.cameraAttributes, `cameraAttributes of ${nodePath}`);
        assertSceneOnlyKeys(attrs, ['exposureSensitivity', 'exposureMultiplier', 'autoExposureEnabled', 'autoExposureScale', 'autoExposureSpeed', 'frustumFocusDistance', 'frustumFocalLength', 'frustumNear', 'frustumFar', 'exposureAperture', 'exposureShutterSpeed', 'autoExposureMinEv', 'autoExposureMaxEv'], `cameraAttributes of ${nodePath}`);
        const attrLines: string[] = [];
        if (attrs.exposureSensitivity !== undefined) {
          const value = sceneFiniteNumber(attrs.exposureSensitivity, `exposureSensitivity of ${nodePath}`, 0, 100000);
          if (value !== 100) attrLines.push(`exposure_sensitivity = ${formatSceneNumber(value)}`);
        }
        if (attrs.exposureMultiplier !== undefined) {
          const value = sceneFiniteNumber(attrs.exposureMultiplier, `exposureMultiplier of ${nodePath}`, 0, 16);
          if (value !== 1) attrLines.push(`exposure_multiplier = ${formatSceneNumber(value)}`);
        }
        if (attrs.autoExposureEnabled !== undefined) {
          if (typeof attrs.autoExposureEnabled !== 'boolean') throw new Error(`autoExposureEnabled of ${nodePath} must be a boolean`);
          if (attrs.autoExposureEnabled) attrLines.push('auto_exposure_enabled = true');
        }
        if (attrs.autoExposureScale !== undefined) {
          const value = sceneFiniteNumber(attrs.autoExposureScale, `autoExposureScale of ${nodePath}`, 0, 1);
          if (value !== 0.4) attrLines.push(`auto_exposure_scale = ${formatSceneNumber(value)}`);
        }
        if (attrs.autoExposureSpeed !== undefined) {
          const value = sceneFiniteNumber(attrs.autoExposureSpeed, `autoExposureSpeed of ${nodePath}`, 0, 1);
          if (value !== 0.5) attrLines.push(`auto_exposure_speed = ${formatSceneNumber(value)}`);
        }
        if (attrs.frustumFocusDistance !== undefined) {
          const value = sceneFiniteNumber(attrs.frustumFocusDistance, `frustumFocusDistance of ${nodePath}`, 0, 10000);
          if (value !== 10) attrLines.push(`frustum_focus_distance = ${formatSceneNumber(value)}`);
        }
        if (attrs.frustumFocalLength !== undefined) {
          const value = sceneFiniteNumber(attrs.frustumFocalLength, `frustumFocalLength of ${nodePath}`, 0, 400);
          if (value !== 35) attrLines.push(`frustum_focal_length = ${formatSceneNumber(value)}`);
        }
        if (attrs.frustumNear !== undefined) {
          const value = sceneFiniteNumber(attrs.frustumNear, `frustumNear of ${nodePath}`, 0, 10000);
          if (value !== 0.05) attrLines.push(`frustum_near = ${formatSceneNumber(value)}`);
        }
        if (attrs.frustumFar !== undefined) {
          const value = sceneFiniteNumber(attrs.frustumFar, `frustumFar of ${nodePath}`, 0, 100000);
          if (value !== 4000) attrLines.push(`frustum_far = ${formatSceneNumber(value)}`);
        }
        if (attrs.exposureAperture !== undefined) {
          const value = sceneFiniteNumber(attrs.exposureAperture, `exposureAperture of ${nodePath}`, 0, 64);
          if (value !== 16) attrLines.push(`exposure_aperture = ${formatSceneNumber(value)}`);
        }
        if (attrs.exposureShutterSpeed !== undefined) {
          const value = sceneFiniteNumber(attrs.exposureShutterSpeed, `exposureShutterSpeed of ${nodePath}`, 0, 10000);
          if (value !== 100) attrLines.push(`exposure_shutter_speed = ${formatSceneNumber(value)}`);
        }
        if (attrs.autoExposureMinEv !== undefined) {
          const value = sceneFiniteNumber(attrs.autoExposureMinEv, `autoExposureMinEv of ${nodePath}`, -20, 20);
          if (value !== -8) attrLines.push(`auto_exposure_min_exposure_value = ${formatSceneNumber(value)}`);
        }
        if (attrs.autoExposureMaxEv !== undefined) {
          const value = sceneFiniteNumber(attrs.autoExposureMaxEv, `autoExposureMaxEv of ${nodePath}`, -20, 20);
          if (value !== 10) attrLines.push(`auto_exposure_max_exposure_value = ${formatSceneNumber(value)}`);
        }
        lines.push(`attributes = SubResource("${addSubResource('CameraAttributesPhysical', attrLines)}")`);
      }
    } else {
      if (node.current !== undefined) throw new Error(`current is only supported on Camera3D nodes: ${nodePath}`);
      if (node.fov !== undefined) throw new Error(`fov is only supported on Camera3D nodes: ${nodePath}`);
      if (node.near !== undefined) throw new Error(`near is only supported on Camera3D nodes: ${nodePath}`);
      if (node.far !== undefined) throw new Error(`far is only supported on Camera3D nodes: ${nodePath}`);
      if (node.cameraAttributes !== undefined) throw new Error(`cameraAttributes is only supported on Camera3D nodes: ${nodePath}`);
    }

    if (LIGHT_3D_TYPES.has(type)) {
      if (node.lightColor !== undefined) lines.push(`light_color = ${sceneColor(node.lightColor, `lightColor of ${nodePath}`)}`);
      if (node.lightEnergy !== undefined) lines.push(`light_energy = ${formatSceneNumber(sceneFiniteNumber(node.lightEnergy, `lightEnergy of ${nodePath}`, 0, 16))}`);
      if (node.shadowEnabled !== undefined) {
        if (typeof node.shadowEnabled !== 'boolean') throw new Error(`shadowEnabled of ${nodePath} must be a boolean`);
        if (node.shadowEnabled) lines.push('shadow_enabled = true');
      }
      if (node.shadowBias !== undefined) {
        const value = sceneFiniteNumber(node.shadowBias, `shadowBias of ${nodePath}`, 0, 1);
        if (value !== 0.1) lines.push(`shadow_bias = ${formatSceneNumber(value)}`);
      }
      if (node.shadowNormalBias !== undefined) {
        const value = sceneFiniteNumber(node.shadowNormalBias, `shadowNormalBias of ${nodePath}`, 0, 16);
        if (value !== 2) lines.push(`shadow_normal_bias = ${formatSceneNumber(value)}`);
      }
      if (node.shadowOpacity !== undefined) {
        const value = sceneFiniteNumber(node.shadowOpacity, `shadowOpacity of ${nodePath}`, 0, 1);
        if (value !== 1) lines.push(`shadow_opacity = ${formatSceneNumber(value)}`);
      }
      if (node.shadowBlur !== undefined) {
        const value = sceneFiniteNumber(node.shadowBlur, `shadowBlur of ${nodePath}`, 0, 16);
        if (value !== 1) lines.push(`shadow_blur = ${formatSceneNumber(value)}`);
      }
      if (node.shadowReverseCullFace !== undefined) {
        if (typeof node.shadowReverseCullFace !== 'boolean') throw new Error(`shadowReverseCullFace of ${nodePath} must be a boolean`);
        if (node.shadowReverseCullFace) lines.push('shadow_reverse_cull_face = true');
      }
    } else {
      if (node.lightColor !== undefined) throw new Error(`lightColor is only supported on light nodes: ${nodePath}`);
      if (node.lightEnergy !== undefined) throw new Error(`lightEnergy is only supported on light nodes: ${nodePath}`);
      if (node.shadowEnabled !== undefined) throw new Error(`shadowEnabled is only supported on light nodes: ${nodePath}`);
      if (node.shadowBlur !== undefined) throw new Error(`shadowBlur is only supported on light nodes: ${nodePath}`);
      if (node.shadowBias !== undefined) throw new Error(`shadowBias is only supported on light nodes: ${nodePath}`);
      if (node.shadowNormalBias !== undefined) throw new Error(`shadowNormalBias is only supported on light nodes: ${nodePath}`);
      if (node.shadowOpacity !== undefined) throw new Error(`shadowOpacity is only supported on light nodes: ${nodePath}`);
      if (node.shadowReverseCullFace !== undefined) throw new Error(`shadowReverseCullFace is only supported on light nodes: ${nodePath}`);
    }

    if (type === 'DirectionalLight3D') {
      const directionalModes: Record<string, number> = { orthogonal: 0, parallel2: 1, parallel4: 2 };
      if (node.directionalShadowMode !== undefined) {
        if (typeof node.directionalShadowMode !== 'string' || !(node.directionalShadowMode in directionalModes)) {
          throw new Error(`directionalShadowMode of ${nodePath} must be orthogonal, parallel2, or parallel4`);
        }
        if (directionalModes[node.directionalShadowMode] !== 2) lines.push(`directional_shadow_mode = ${directionalModes[node.directionalShadowMode]}`);
      }
      if (node.directionalShadowMaxDistance !== undefined) {
        const value = sceneFiniteNumber(node.directionalShadowMaxDistance, `directionalShadowMaxDistance of ${nodePath}`, 0, 100000);
        if (value !== 100) lines.push(`directional_shadow_max_distance = ${formatSceneNumber(value)}`);
      }
    } else {
      if (node.directionalShadowMode !== undefined) throw new Error(`directionalShadowMode is only supported on DirectionalLight3D nodes: ${nodePath}`);
      if (node.directionalShadowMaxDistance !== undefined) throw new Error(`directionalShadowMaxDistance is only supported on DirectionalLight3D nodes: ${nodePath}`);
    }

    if (type === 'OmniLight3D') {
      if (node.omniRange !== undefined) lines.push(`omni_range = ${formatSceneNumber(scenePositiveNumber(node.omniRange, `omniRange of ${nodePath}`, 100000))}`);
      if (node.omniAttenuation !== undefined) lines.push(`omni_attenuation = ${formatSceneNumber(sceneFiniteNumber(node.omniAttenuation, `omniAttenuation of ${nodePath}`, 0, 16))}`);
    } else {
      if (node.omniRange !== undefined) throw new Error(`omniRange is only supported on OmniLight3D nodes: ${nodePath}`);
      if (node.omniAttenuation !== undefined) throw new Error(`omniAttenuation is only supported on OmniLight3D nodes: ${nodePath}`);
    }

    if (type === 'SpotLight3D') {
      if (node.spotRange !== undefined) lines.push(`spot_range = ${formatSceneNumber(scenePositiveNumber(node.spotRange, `spotRange of ${nodePath}`, 100000))}`);
      if (node.spotAngle !== undefined) lines.push(`spot_angle = ${formatSceneNumber(scenePositiveNumber(node.spotAngle, `spotAngle of ${nodePath}`, 180))}`);
      if (node.spotAttenuation !== undefined) lines.push(`spot_attenuation = ${formatSceneNumber(sceneFiniteNumber(node.spotAttenuation, `spotAttenuation of ${nodePath}`, 0, 16))}`);
    } else {
      if (node.spotRange !== undefined) throw new Error(`spotRange is only supported on SpotLight3D nodes: ${nodePath}`);
      if (node.spotAngle !== undefined) throw new Error(`spotAngle is only supported on SpotLight3D nodes: ${nodePath}`);
      if (node.spotAttenuation !== undefined) throw new Error(`spotAttenuation is only supported on SpotLight3D nodes: ${nodePath}`);
    }

    if (type === 'RayCast3D') {
      if (node.raycastTargetPosition !== undefined) {
        const [x, y, z] = sceneVector3(node.raycastTargetPosition, `raycastTargetPosition of ${nodePath}`);
        if (x === 0 && y === 0 && z === 0) throw new Error(`raycastTargetPosition of ${nodePath} must not be zero`);
        lines.push(`target_position = Vector3(${formatSceneNumber(x)}, ${formatSceneNumber(y)}, ${formatSceneNumber(z)})`);
      }
      if (node.raycastCollisionMask !== undefined) {
        if (!Number.isInteger(node.raycastCollisionMask) || (node.raycastCollisionMask as number) < 0 || (node.raycastCollisionMask as number) > 4294967295) {
          throw new Error(`raycastCollisionMask of ${nodePath} must be an integer between 0 and 4294967295`);
        }
        lines.push(`collision_mask = ${node.raycastCollisionMask}`);
      }
      for (const [field, property, emitWhen] of [
        ['raycastEnabled', 'enabled', false],
        ['raycastExcludeParent', 'exclude_parent', false],
        ['raycastCollideWithAreas', 'collide_with_areas', true],
        ['raycastCollideWithBodies', 'collide_with_bodies', false],
        ['raycastHitFromInside', 'hit_from_inside', true],
        ['raycastHitBackFaces', 'hit_back_faces', false],
      ] as const) {
        if (node[field] !== undefined) {
          if (typeof node[field] !== 'boolean') throw new Error(`${field} of ${nodePath} must be a boolean`);
          if (node[field] === emitWhen) lines.push(`${property} = ${emitWhen}`);
        }
      }
    } else {
      if (node.raycastTargetPosition !== undefined) throw new Error(`raycastTargetPosition is only supported on RayCast3D nodes: ${nodePath}`);
      if (node.raycastCollisionMask !== undefined) throw new Error(`raycastCollisionMask is only supported on RayCast3D nodes: ${nodePath}`);
      if (node.raycastEnabled !== undefined) throw new Error(`raycastEnabled is only supported on RayCast3D nodes: ${nodePath}`);
      if (node.raycastExcludeParent !== undefined) throw new Error(`raycastExcludeParent is only supported on RayCast3D nodes: ${nodePath}`);
      if (node.raycastCollideWithAreas !== undefined) throw new Error(`raycastCollideWithAreas is only supported on RayCast3D nodes: ${nodePath}`);
      if (node.raycastCollideWithBodies !== undefined) throw new Error(`raycastCollideWithBodies is only supported on RayCast3D nodes: ${nodePath}`);
      if (node.raycastHitFromInside !== undefined) throw new Error(`raycastHitFromInside is only supported on RayCast3D nodes: ${nodePath}`);
      if (node.raycastHitBackFaces !== undefined) throw new Error(`raycastHitBackFaces is only supported on RayCast3D nodes: ${nodePath}`);
    }

    if (type === 'AudioStreamPlayer3D' || type === 'AudioStreamPlayer') {
      if (node.audioStream === undefined) throw new Error(`${type} ${nodePath} requires an audioStream`);
      lines.push(`stream = ExtResource("${extResource('AudioStream', sceneAudioPath(node.audioStream, `audioStream of ${nodePath}`))}")`);
      if (node.autoplay !== undefined) {
        if (typeof node.autoplay !== 'boolean') throw new Error(`autoplay of ${nodePath} must be a boolean`);
        if (node.autoplay) lines.push('autoplay = true');
      }
      if (node.volumeDb !== undefined) lines.push(`volume_db = ${formatSceneNumber(sceneFiniteNumber(node.volumeDb, `volumeDb of ${nodePath}`, -80, 80))}`);
      if (node.pitchScale !== undefined) lines.push(`pitch_scale = ${formatSceneNumber(sceneFiniteNumber(node.pitchScale, `pitchScale of ${nodePath}`, 0.01, 16))}`);
      if (node.bus !== undefined) {
        if (typeof node.bus !== 'string' || (node.bus as string).length < 1) throw new Error(`bus of ${nodePath} must be a non-empty string`);
        if (node.bus !== 'Master') lines.push(`bus = ${sceneString(node.bus, `bus of ${nodePath}`)}`);
      }
      if (type === 'AudioStreamPlayer3D') {
        if (node.maxDistance !== undefined) lines.push(`max_distance = ${formatSceneNumber(sceneFiniteNumber(node.maxDistance, `maxDistance of ${nodePath}`, 0, 100000))}`);
        if (node.unitSize !== undefined) lines.push(`unit_size = ${formatSceneNumber(sceneFiniteNumber(node.unitSize, `unitSize of ${nodePath}`, 0.1, 100000))}`);
        if (node.maxDb !== undefined) lines.push(`max_db = ${formatSceneNumber(sceneFiniteNumber(node.maxDb, `maxDb of ${nodePath}`, -24, 6))}`);
        if (node.panningStrength !== undefined) lines.push(`panning_strength = ${formatSceneNumber(sceneFiniteNumber(node.panningStrength, `panningStrength of ${nodePath}`, 0, 16))}`);
        if (node.attenuationModel !== undefined) {
          const attenuationModels: Record<string, number> = { inverse: 0, inverseSquare: 1, logarithmic: 2, disabled: 3 };
          if (typeof node.attenuationModel !== 'string' || !(node.attenuationModel in attenuationModels)) {
            throw new Error(`attenuationModel of ${nodePath} must be inverse, inverseSquare, logarithmic, or disabled`);
          }
          lines.push(`attenuation_model = ${attenuationModels[node.attenuationModel]}`);
        }
      } else {
        if (node.maxDistance !== undefined) throw new Error(`maxDistance is only supported on AudioStreamPlayer3D nodes: ${nodePath}`);
        if (node.unitSize !== undefined) throw new Error(`unitSize is only supported on AudioStreamPlayer3D nodes: ${nodePath}`);
        if (node.maxDb !== undefined) throw new Error(`maxDb is only supported on AudioStreamPlayer3D nodes: ${nodePath}`);
        if (node.panningStrength !== undefined) throw new Error(`panningStrength is only supported on AudioStreamPlayer3D nodes: ${nodePath}`);
        if (node.attenuationModel !== undefined) throw new Error(`attenuationModel is only supported on AudioStreamPlayer3D nodes: ${nodePath}`);
      }
      if (node.maxPolyphony !== undefined) {
        if (!Number.isInteger(node.maxPolyphony) || (node.maxPolyphony as number) < 1 || (node.maxPolyphony as number) > 1024) {
          throw new Error(`maxPolyphony of ${nodePath} must be an integer between 1 and 1024`);
        }
        lines.push(`max_polyphony = ${node.maxPolyphony}`);
      }
    } else {
      if (node.audioStream !== undefined) throw new Error(`audioStream is only supported on AudioStreamPlayer3D and AudioStreamPlayer nodes: ${nodePath}`);
      if (node.autoplay !== undefined && type !== 'AnimationPlayer') throw new Error(`autoplay is only supported on AudioStreamPlayer3D, AudioStreamPlayer, and AnimationPlayer nodes: ${nodePath}`);
      if (node.volumeDb !== undefined) throw new Error(`volumeDb is only supported on AudioStreamPlayer3D and AudioStreamPlayer nodes: ${nodePath}`);
      if (node.pitchScale !== undefined) throw new Error(`pitchScale is only supported on AudioStreamPlayer3D and AudioStreamPlayer nodes: ${nodePath}`);
      if (node.bus !== undefined) throw new Error(`bus is only supported on AudioStreamPlayer3D and AudioStreamPlayer nodes: ${nodePath}`);
      if (node.maxDistance !== undefined && type !== 'ReflectionProbe') throw new Error(`maxDistance is only supported on AudioStreamPlayer3D and ReflectionProbe nodes: ${nodePath}`);
      if (node.unitSize !== undefined) throw new Error(`unitSize is only supported on AudioStreamPlayer3D nodes: ${nodePath}`);
      if (node.maxDb !== undefined) throw new Error(`maxDb is only supported on AudioStreamPlayer3D nodes: ${nodePath}`);
      if (node.panningStrength !== undefined) throw new Error(`panningStrength is only supported on AudioStreamPlayer3D nodes: ${nodePath}`);
      if (node.attenuationModel !== undefined) throw new Error(`attenuationModel is only supported on AudioStreamPlayer3D nodes: ${nodePath}`);
      if (node.maxPolyphony !== undefined) throw new Error(`maxPolyphony is only supported on AudioStreamPlayer3D and AudioStreamPlayer nodes: ${nodePath}`);
    }

    if (type === 'Skeleton3D') {
      // Bones serialize in Godot's own bones/N/* form. Each bone may
      // name an earlier bone as parent; rest position/rotation are
      // relative to that parent bone.
      const bones = node.bones === undefined ? [] : node.bones;
      if (!Array.isArray(bones) || bones.length > 128) {
        throw new Error(`bones of ${nodePath} must be an array of at most 128 bones`);
      }
      const boneIndexByName = new Map<string, number>();
      bones.forEach((rawBone, boneIndex) => {
        const bone = sceneObject(rawBone, `bone ${boneIndex} of ${nodePath}`);
        assertSceneOnlyKeys(bone, ['name', 'parent', 'position', 'rotation', 'scale'], `bone ${boneIndex} of ${nodePath}`);
        const boneName = sceneNodeName(bone.name, `name of bone ${boneIndex} in ${nodePath}`);
        if (boneIndexByName.has(boneName)) throw new Error(`Duplicate bone name ${boneName} in ${nodePath}`);
        let parentIndex = -1;
        if (bone.parent !== undefined && bone.parent !== null && bone.parent !== -1) {
          if (typeof bone.parent !== 'string' || !boneIndexByName.has(bone.parent)) {
            throw new Error(`parent of bone ${boneName} in ${nodePath} must name an earlier bone`);
          }
          parentIndex = boneIndexByName.get(bone.parent) as number;
        }
        boneIndexByName.set(boneName, boneIndex);
        const position: [number, number, number] = bone.position === undefined
          ? [0, 0, 0] : sceneVector3(bone.position, `position of bone ${boneName} in ${nodePath}`);
        const rotation: [number, number, number] = bone.rotation === undefined
          ? [0, 0, 0] : sceneVector3(bone.rotation, `rotation of bone ${boneName} in ${nodePath}`);
        const boneScale: [number, number, number] = bone.scale === undefined
          ? [1, 1, 1] : sceneVector3(bone.scale, `scale of bone ${boneName} in ${nodePath}`);
        if (boneScale.some(item => item === 0)) throw new Error(`scale of bone ${boneName} in ${nodePath} must not contain zero`);
        const restValues = [...sceneBasisRowValues(rotation, boneScale), position[0], position[1], position[2]];
        const quaternion = sceneEulerQuaternion(rotation);
        lines.push(`bones/${boneIndex}/name = ${sceneString(boneName, `name of bone ${boneIndex} in ${nodePath}`)}`);
        lines.push(`bones/${boneIndex}/parent = ${parentIndex}`);
        lines.push(`bones/${boneIndex}/rest = Transform3D(${restValues.map(formatSceneNumber).join(', ')})`);
        lines.push(`bones/${boneIndex}/enabled = true`);
        lines.push(`bones/${boneIndex}/position = Vector3(${position.map(formatSceneNumber).join(', ')})`);
        lines.push(`bones/${boneIndex}/rotation = Quaternion(${quaternion.map(formatSceneNumber).join(', ')})`);
        lines.push(`bones/${boneIndex}/scale = Vector3(${boneScale.map(formatSceneNumber).join(', ')})`);
      });
    } else if (node.bones !== undefined) {
      throw new Error(`bones is only supported on Skeleton3D nodes: ${nodePath}`);
    }

    if (type === 'BoneAttachment3D') {
      if (typeof node.boneName !== 'string' || !node.boneName) {
        throw new Error(`BoneAttachment3D ${nodePath} requires a boneName`);
      }
      const boneName = sceneNodeName(node.boneName, `boneName of ${nodePath}`);
      if (node.externalSkeleton !== undefined) {
        if (typeof node.externalSkeleton !== 'string'
          || !/^[A-Za-z0-9_./-]+$/.test(node.externalSkeleton)) {
          throw new Error(`externalSkeleton of ${nodePath} must be a relative node path`);
        }
        lines.push('use_external_skeleton = true');
        lines.push(`external_skeleton = NodePath("${node.externalSkeleton}")`);
      } else if (parentType !== 'Skeleton3D') {
        throw new Error(`BoneAttachment3D ${nodePath} must be a child of a Skeleton3D or declare externalSkeleton`);
      }
      lines.push(`bone_name = ${sceneString(boneName, `boneName of ${nodePath}`)}`);
    } else {
      if (node.boneName !== undefined) throw new Error(`boneName is only supported on BoneAttachment3D nodes: ${nodePath}`);
      if (node.externalSkeleton !== undefined) throw new Error(`externalSkeleton is only supported on BoneAttachment3D nodes: ${nodePath}`);
    }

    if (type === 'MultiplayerSpawner') {
      const spawnPath = node.spawnPath === undefined ? '..' : node.spawnPath;
      if (typeof spawnPath !== 'string' || !/^[A-Za-z0-9_./-]+$/.test(spawnPath)) {
        throw new Error(`spawnPath of ${nodePath} must be a relative node path`);
      }
      lines.push(`spawn_path = NodePath("${spawnPath}")`);
      if (node.spawnLimit !== undefined) {
        if (!Number.isInteger(node.spawnLimit) || (node.spawnLimit as number) < 0 || (node.spawnLimit as number) > 1024) {
          throw new Error(`spawnLimit of ${nodePath} must be an integer between 0 and 1024`);
        }
        if (node.spawnLimit !== 0) lines.push(`spawn_limit = ${node.spawnLimit}`);
      }
    } else {
      if (node.spawnPath !== undefined) throw new Error(`spawnPath is only supported on MultiplayerSpawner nodes: ${nodePath}`);
      if (node.spawnLimit !== undefined) throw new Error(`spawnLimit is only supported on MultiplayerSpawner nodes: ${nodePath}`);
    }

    if (type === 'MultiplayerSynchronizer') {
      const rootPath = node.rootPath === undefined ? '..' : node.rootPath;
      if (typeof rootPath !== 'string' || !/^[A-Za-z0-9_./-]+$/.test(rootPath)) {
        throw new Error(`rootPath of ${nodePath} must be a relative node path`);
      }
      lines.push(`root_path = NodePath("${rootPath}")`);
      if (node.replicationInterval !== undefined) {
        const interval = sceneFiniteNumber(node.replicationInterval, `replicationInterval of ${nodePath}`, 0, 10);
        if (interval !== 0) lines.push(`replication_interval = ${formatSceneNumber(interval)}`);
      }
      if (node.replicationProperties !== undefined) {
        if (!Array.isArray(node.replicationProperties)
          || node.replicationProperties.length < 1 || node.replicationProperties.length > 64) {
          throw new Error(`replicationProperties of ${nodePath} must be an array of 1 to 64 property paths`);
        }
        const replicationModes: Record<string, number> = { never: 0, always: 1, onChange: 2 };
        const mode = node.replicationMode === undefined ? 'always' : node.replicationMode;
        if (typeof mode !== 'string' || !(mode in replicationModes)) {
          throw new Error(`replicationMode of ${nodePath} must be never, always, or onChange`);
        }
        const configLines: string[] = [];
        (node.replicationProperties as unknown[]).forEach((rawProperty, propertyIndex) => {
          if (typeof rawProperty !== 'string' || !/^[A-Za-z0-9_./:-]+$/.test(rawProperty)) {
            throw new Error(`replicationProperties[${propertyIndex}] of ${nodePath} must be a property path such as ".:position"`);
          }
          const propertyPath = rawProperty.includes(':') ? rawProperty : `.:${rawProperty}`;
          configLines.push(`properties/${propertyIndex}/path = NodePath("${propertyPath}")`);
          configLines.push(`properties/${propertyIndex}/spawn = true`);
          configLines.push(`properties/${propertyIndex}/replication_mode = ${replicationModes[mode]}`);
        });
        lines.push(`replication_config = SubResource("${addSubResource('SceneReplicationConfig', configLines)}")`);
      } else if (node.replicationMode !== undefined) {
        throw new Error(`replicationMode of ${nodePath} requires replicationProperties`);
      }
    } else {
      if (node.rootPath !== undefined) throw new Error(`rootPath is only supported on MultiplayerSynchronizer nodes: ${nodePath}`);
      if (node.replicationInterval !== undefined) throw new Error(`replicationInterval is only supported on MultiplayerSynchronizer nodes: ${nodePath}`);
      if (node.replicationProperties !== undefined) throw new Error(`replicationProperties is only supported on MultiplayerSynchronizer nodes: ${nodePath}`);
      if (node.replicationMode !== undefined) throw new Error(`replicationMode is only supported on MultiplayerSynchronizer nodes: ${nodePath}`);
    }

    if (type === 'AnimationPlayer') {
      if (!Array.isArray(node.animations) || node.animations.length < 1 || node.animations.length > 32) {
        throw new Error(`AnimationPlayer ${nodePath} requires 1 to 32 animations`);
      }
      const animationNames = new Set<string>();
      const libraryEntries: string[] = [];
      for (const rawAnimation of node.animations as unknown[]) {
        const animation = sceneObject(rawAnimation, `animation of ${nodePath}`);
        assertSceneOnlyKeys(animation, ['name', 'length', 'loopMode', 'tracks'], `animation of ${nodePath}`);
        const animationName = sceneNodeName(animation.name, `name of an animation in ${nodePath}`);
        if (animationNames.has(animationName)) throw new Error(`Duplicate animation name ${animationName} in AnimationPlayer ${nodePath}`);
        animationNames.add(animationName);
        const length = sceneFiniteNumber(animation.length, `length of animation ${animationName} in ${nodePath}`, 0.05, 600);
        const loopModes: Record<string, number> = { none: 0, linear: 1, pingpong: 2 };
        let loopMode = 0;
        if (animation.loopMode !== undefined) {
          if (typeof animation.loopMode !== 'string' || !(animation.loopMode in loopModes)) {
            throw new Error(`loopMode of animation ${animationName} in ${nodePath} must be none, linear, or pingpong`);
          }
          loopMode = loopModes[animation.loopMode];
        }
        if (!Array.isArray(animation.tracks) || animation.tracks.length < 1 || animation.tracks.length > 64) {
          throw new Error(`Animation ${animationName} in ${nodePath} requires 1 to 64 tracks`);
        }
        const animationLines = [`resource_name = "${animationName}"`];
        if (length !== 1) animationLines.push(`length = ${formatSceneNumber(length)}`);
        if (loopMode !== 0) animationLines.push(`loop_mode = ${loopMode}`);
        const seenTracks = new Set<string>();
        animation.tracks.forEach((rawTrack, trackIndex) => {
          const track = sceneObject(rawTrack, `track ${trackIndex} of animation ${animationName} in ${nodePath}`);
          assertSceneOnlyKeys(track, ['type', 'nodePath', 'bone', 'keys'], `track ${trackIndex} of animation ${animationName} in ${nodePath}`);
          const trackTypes: Record<string, string> = { position: 'position_3d', rotation: 'rotation_3d', scale: 'scale_3d' };
          if (typeof track.type !== 'string' || !(track.type in trackTypes)) {
            throw new Error(`type of track ${trackIndex} in animation ${animationName} in ${nodePath} must be position, rotation, or scale`);
          }
          if (typeof track.nodePath !== 'string' || track.nodePath.length > 240) {
            throw new Error(`nodePath of track ${trackIndex} in animation ${animationName} in ${nodePath} must be a root-relative node path of at most 240 characters`);
          }
          const targetPath = track.nodePath;
          if (targetPath === nodePath) throw new Error(`Animation track of ${nodePath} cannot target the AnimationPlayer itself`);
          if (targetPath !== '' && !nodeTypeByPath.has(targetPath)) {
            throw new Error(`Animation track target ${targetPath} of ${nodePath} must be declared before the AnimationPlayer`);
          }
          if (targetPath !== '' && !NODE_3D_TYPES.has(nodeTypeByPath.get(targetPath) as string)) {
            throw new Error(`Animation track target ${targetPath} of ${nodePath} must be a 3D node`);
          }
          let boneName = '';
          if (track.bone !== undefined) {
            boneName = sceneNodeName(track.bone, `bone of track ${trackIndex} in animation ${animationName} in ${nodePath}`);
            if (nodeTypeByPath.get(targetPath) !== 'Skeleton3D') {
              throw new Error(`Bone track ${trackIndex} in animation ${animationName} in ${nodePath} must target a Skeleton3D node`);
            }
          }
          const trackKey = `${track.type}:${targetPath}:${boneName}`;
          if (seenTracks.has(trackKey)) throw new Error(`Duplicate ${track.type} track for ${targetPath} in animation ${animationName} in ${nodePath}`);
          seenTracks.add(trackKey);
          if (!Array.isArray(track.keys) || track.keys.length < 1 || track.keys.length > 512) {
            throw new Error(`Track ${trackIndex} of animation ${animationName} in ${nodePath} requires 1 to 512 keys`);
          }
          const packedKeys: number[] = [];
          let previousTime = -1;
          for (const rawKey of track.keys as unknown[]) {
            const key = sceneObject(rawKey, `key of track ${trackIndex} in animation ${animationName} in ${nodePath}`);
            assertSceneOnlyKeys(key, ['time', 'value', 'transition'], `key of track ${trackIndex} in animation ${animationName} in ${nodePath}`);
            const time = sceneFiniteNumber(key.time, `time of a key in track ${trackIndex} of animation ${animationName} in ${nodePath}`, 0, length);
            if (time <= previousTime) throw new Error(`Keys of track ${trackIndex} in animation ${animationName} in ${nodePath} must have strictly increasing times`);
            previousTime = time;
            const transition = key.transition === undefined
              ? 1
              : sceneFiniteNumber(key.transition, `transition of a key in track ${trackIndex} of animation ${animationName} in ${nodePath}`, 0, 1);
            const value = track.type === 'rotation'
              ? sceneQuaternion(key.value, `value of a key in track ${trackIndex} of animation ${animationName} in ${nodePath}`)
              : sceneVector3(key.value, `value of a key in track ${trackIndex} of animation ${animationName} in ${nodePath}`);
            packedKeys.push(time, transition, ...value);
          }
          const relativePath = sceneAnimationTargetPath(nodePath, targetPath);
          const property = track.type === 'position' ? 'position' : track.type === 'rotation' ? 'rotation' : 'scale';
          animationLines.push(`tracks/${trackIndex}/type = "${trackTypes[track.type]}"`);
          animationLines.push(`tracks/${trackIndex}/imported = false`);
          animationLines.push(`tracks/${trackIndex}/enabled = true`);
          // Bone tracks address Skeleton3D:bone_name; the track type
          // (position_3d / rotation_3d / scale_3d) selects the channel.
          animationLines.push(boneName
            ? `tracks/${trackIndex}/path = NodePath("${relativePath}:${boneName}")`
            : `tracks/${trackIndex}/path = NodePath("${relativePath}:${property}")`);
          animationLines.push(`tracks/${trackIndex}/interp = 1`);
          animationLines.push(`tracks/${trackIndex}/loop_wrap = true`);
          animationLines.push(`tracks/${trackIndex}/keys = PackedFloat32Array(${packedKeys.map(formatSceneNumber).join(', ')})`);
        });
        libraryEntries.push(`&"${animationName}": SubResource("${addSubResource('Animation', animationLines)}")`);
      }
      const libraryLines = ['_data = {'];
      libraryEntries.forEach((entry, index) => libraryLines.push(entry + (index < libraryEntries.length - 1 ? ',' : '')));
      libraryLines.push('}');
      lines.push(`libraries/ = SubResource("${addSubResource('AnimationLibrary', libraryLines)}")`);
      if (node.autoplay !== undefined) {
        if (typeof node.autoplay !== 'string' || !animationNames.has(node.autoplay)) {
          throw new Error(`autoplay of ${nodePath} must name one of its animations`);
        }
        lines.push(`autoplay = &"${node.autoplay}"`);
      }
      animationPlayerAnimations.set(nodePath, animationNames);
    } else {
      if (node.animations !== undefined) throw new Error(`animations is only supported on AnimationPlayer nodes: ${nodePath}`);
    }

    if (type === 'AnimationTree') {
      if (typeof node.animPlayer !== 'string' || node.animPlayer.length === 0 || node.animPlayer.length > 240) {
        throw new Error(`AnimationTree ${nodePath} requires an animPlayer path`);
      }
      const playerPath = node.animPlayer;
      const playerAnimations = animationPlayerAnimations.get(playerPath);
      if (playerAnimations === undefined) {
        throw new Error(`animPlayer ${playerPath} of ${nodePath} must be an AnimationPlayer declared before the AnimationTree`);
      }
      const hasStateMachine = node.stateMachine !== undefined;
      const hasBlendTree = node.blendTree !== undefined;
      if (hasStateMachine === hasBlendTree) {
        throw new Error(`AnimationTree ${nodePath} requires exactly one of stateMachine or blendTree`);
      }
      const blendPositionLines: string[] = [];
      const conditionLines: string[] = [];
      if (hasStateMachine) {
      const stateMachine = sceneObject(node.stateMachine, `stateMachine of ${nodePath}`);
      assertSceneOnlyKeys(stateMachine, ['states', 'transitions', 'conditions'], `stateMachine of ${nodePath}`);
      if (!Array.isArray(stateMachine.states) || stateMachine.states.length < 1 || stateMachine.states.length > 32) {
        throw new Error(`AnimationTree ${nodePath} requires 1 to 32 states`);
      }
      const stateNames = new Set<string>();
      const stateMachineLines: string[] = [];
      stateMachine.states.forEach((rawState, stateIndex) => {
        const state = sceneObject(rawState, `state ${stateIndex} of ${nodePath}`);
        assertSceneOnlyKeys(state, ['name', 'animation', 'position'], `state ${stateIndex} of ${nodePath}`);
        const stateName = sceneNodeName(state.name, `name of state ${stateIndex} in ${nodePath}`);
        if (stateName === 'Start') throw new Error(`State name Start is reserved in AnimationTree ${nodePath}`);
        if (stateNames.has(stateName)) throw new Error(`Duplicate state name ${stateName} in AnimationTree ${nodePath}`);
        stateNames.add(stateName);
        const animationName = sceneNodeName(state.animation, `animation of state ${stateName} in ${nodePath}`);
        if (!playerAnimations.has(animationName)) {
          throw new Error(`Animation ${animationName} of state ${stateName} in ${nodePath} is not in the AnimationPlayer ${playerPath} library`);
        }
        const position = state.position === undefined
          ? [stateIndex * 180, 0]
          : sceneVector2(state.position, `position of state ${stateName} in ${nodePath}`);
        stateMachineLines.push(`states/${stateName}/node = SubResource("${addSubResource('AnimationNodeAnimation', [`animation = &"${animationName}"`])}")`);
        stateMachineLines.push(`states/${stateName}/position = Vector2(${formatSceneNumber(position[0])}, ${formatSceneNumber(position[1])})`);
      });
      if (!Array.isArray(stateMachine.transitions) || stateMachine.transitions.length < 1 || stateMachine.transitions.length > 64) {
        throw new Error(`AnimationTree ${nodePath} requires 1 to 64 transitions`);
      }
      const conditions = new Map<string, boolean>();
      if (stateMachine.conditions !== undefined) {
        const rawConditions = sceneObject(stateMachine.conditions, `conditions of ${nodePath}`);
        for (const [name, value] of Object.entries(rawConditions)) {
          if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(name)) throw new Error(`Condition ${name} of ${nodePath} must be a valid parameter name`);
          if (typeof value !== 'boolean') throw new Error(`Condition ${name} of ${nodePath} must be a boolean`);
          conditions.set(name, value);
        }
      }
      const advanceModes: Record<string, number> = { disabled: 0, manual: 1, auto: 2 };
      const switchModes: Record<string, number> = { immediate: 0, sync: 1, atEnd: 2 };
      const transitionParts: string[] = [];
      const seenTransitions = new Set<string>();
      let startCount = 0;
      stateMachine.transitions.forEach((rawTransition, transitionIndex) => {
        const transition = sceneObject(rawTransition, `transition ${transitionIndex} of ${nodePath}`);
        assertSceneOnlyKeys(transition, ['from', 'to', 'xfadeTime', 'advanceMode', 'advanceCondition', 'switchMode', 'priority'], `transition ${transitionIndex} of ${nodePath}`);
        const from = sceneNodeName(transition.from, `from of transition ${transitionIndex} in ${nodePath}`);
        const to = sceneNodeName(transition.to, `to of transition ${transitionIndex} in ${nodePath}`);
        if (from !== 'Start' && !stateNames.has(from)) throw new Error(`Transition ${transitionIndex} of ${nodePath} starts from unknown state ${from}`);
        if (!stateNames.has(to)) throw new Error(`Transition ${transitionIndex} of ${nodePath} ends at unknown state ${to}`);
        if (from === 'Start') startCount++;
        if (from === to) throw new Error(`Transition ${transitionIndex} of ${nodePath} cannot start and end at ${from}`);
        const transitionKey = `${from}->${to}`;
        if (seenTransitions.has(transitionKey)) throw new Error(`Duplicate transition ${from} -> ${to} in AnimationTree ${nodePath}`);
        seenTransitions.add(transitionKey);
        const transitionLines: string[] = [];
        if (transition.xfadeTime !== undefined) {
          transitionLines.push(`xfade_time = ${formatSceneNumber(sceneFiniteNumber(transition.xfadeTime, `xfadeTime of transition ${transitionIndex} in ${nodePath}`, 0, 60))}`);
        }
        // A Start transition must fire for playback to begin, so it defaults
        // to auto when the author does not set an advance mode.
        const advanceMode = transition.advanceMode === undefined && from === 'Start' ? 'auto' : transition.advanceMode;
        if (advanceMode !== undefined) {
          if (typeof advanceMode !== 'string' || !(advanceMode in advanceModes)) {
            throw new Error(`advanceMode of transition ${transitionIndex} in ${nodePath} must be disabled, manual, or auto`);
          }
          if (advanceModes[advanceMode] !== 0) transitionLines.push(`advance_mode = ${advanceModes[advanceMode]}`);
        }
        if (transition.advanceCondition !== undefined) {
          if (typeof transition.advanceCondition !== 'string' || !/^[A-Za-z_][A-Za-z0-9_]*$/.test(transition.advanceCondition)) {
            throw new Error(`advanceCondition of transition ${transitionIndex} in ${nodePath} must be a valid parameter name`);
          }
          transitionLines.push(`advance_condition = &"${transition.advanceCondition}"`);
          if (!conditions.has(transition.advanceCondition)) conditions.set(transition.advanceCondition, false);
        }
        if (transition.switchMode !== undefined) {
          if (typeof transition.switchMode !== 'string' || !(transition.switchMode in switchModes)) {
            throw new Error(`switchMode of transition ${transitionIndex} in ${nodePath} must be immediate, sync, or atEnd`);
          }
          if (switchModes[transition.switchMode] !== 0) transitionLines.push(`switch_mode = ${switchModes[transition.switchMode]}`);
        }
        if (transition.priority !== undefined) {
          if (!Number.isInteger(transition.priority) || (transition.priority as number) < 0) {
            throw new Error(`priority of transition ${transitionIndex} in ${nodePath} must be a non-negative integer`);
          }
          if (transition.priority !== 1) transitionLines.push(`priority = ${transition.priority}`);
        }
        transitionParts.push(`"${from}"`, `"${to}"`, `SubResource("${addSubResource('AnimationNodeStateMachineTransition', transitionLines)}")`);
      });
      if (startCount !== 1) throw new Error(`AnimationTree ${nodePath} requires exactly one transition from Start`);
      stateMachineLines.push(`transitions = [${transitionParts.join(', ')}]`);
      lines.push(`tree_root = SubResource("${addSubResource('AnimationNodeStateMachine', stateMachineLines)}")`);
      for (const [name, value] of [...conditions.entries()].sort(([a], [b]) => a.localeCompare(b))) {
        conditionLines.push(`parameters/conditions/${name} = ${value}`);
      }
      } else {
      const blendTree = sceneObject(node.blendTree, `blendTree of ${nodePath}`);
      assertSceneOnlyKeys(blendTree, ['nodes', 'connections'], `blendTree of ${nodePath}`);
      if (!Array.isArray(blendTree.nodes) || blendTree.nodes.length < 1 || blendTree.nodes.length > 32) {
        throw new Error(`AnimationTree ${nodePath} requires 1 to 32 blend tree nodes`);
      }
      const blendNodeIds = new Map<string, string>();
      const blendNodeKinds = new Map<string, string>();
      const blendNodePositions = new Map<string, [number, number]>();
      const spaceNodes: Array<{ name: string; space: Record<string, unknown> }> = [];
      blendTree.nodes.forEach((rawNode, nodeIndex) => {
        const blendNode = sceneObject(rawNode, `blend tree node ${nodeIndex} of ${nodePath}`);
        assertSceneOnlyKeys(blendNode, ['name', 'animation', 'blendSpace', 'position'], `blend tree node ${nodeIndex} of ${nodePath}`);
        const blendNodeName = sceneNodeName(blendNode.name, `name of blend tree node ${nodeIndex} in ${nodePath}`);
        if (blendNodeName === 'output') throw new Error(`Blend tree node name output is reserved in AnimationTree ${nodePath}`);
        if (blendNodeIds.has(blendNodeName) || spaceNodes.some(space => space.name === blendNodeName)) {
          throw new Error(`Duplicate blend tree node name ${blendNodeName} in AnimationTree ${nodePath}`);
        }
        const hasAnimation = blendNode.animation !== undefined;
        const hasSpace = blendNode.blendSpace !== undefined;
        if (hasAnimation === hasSpace) {
          throw new Error(`Blend tree node ${blendNodeName} in ${nodePath} requires exactly one of animation or blendSpace`);
        }
        const position: [number, number] = blendNode.position === undefined
          ? [nodeIndex * 180, 0]
          : sceneVector2(blendNode.position, `position of blend tree node ${blendNodeName} in ${nodePath}`);
        blendNodePositions.set(blendNodeName, position);
        if (hasAnimation) {
          const animationName = sceneNodeName(blendNode.animation, `animation of blend tree node ${blendNodeName} in ${nodePath}`);
          if (!playerAnimations.has(animationName)) {
            throw new Error(`Animation ${animationName} of blend tree node ${blendNodeName} in ${nodePath} is not in the AnimationPlayer ${playerPath} library`);
          }
          blendNodeIds.set(blendNodeName, addSubResource('AnimationNodeAnimation', [`animation = &"${animationName}"`]));
          blendNodeKinds.set(blendNodeName, 'animation');
        } else {
          spaceNodes.push({ name: blendNodeName, space: sceneObject(blendNode.blendSpace, `blendSpace of blend tree node ${blendNodeName} in ${nodePath}`) });
          blendNodeKinds.set(blendNodeName, 'blendSpace1D');
        }
      });
      const blendTreeLines: string[] = [];
      for (const { name: spaceName, space } of spaceNodes) {
        assertSceneOnlyKeys(space, ['min', 'max', 'blendPosition', 'points'], `blendSpace of blend tree node ${spaceName} in ${nodePath}`);
        const min = space.min === undefined ? -1 : sceneFiniteNumber(space.min, `min of blendSpace in ${spaceName} in ${nodePath}`, -1000, 1000);
        const max = space.max === undefined ? 1 : sceneFiniteNumber(space.max, `max of blendSpace in ${spaceName} in ${nodePath}`, -1000, 1000);
        if (min >= max) throw new Error(`min of blendSpace in ${spaceName} in ${nodePath} must be less than max`);
        const blendPosition = space.blendPosition === undefined ? 0 : sceneFiniteNumber(space.blendPosition, `blendPosition of blendSpace in ${spaceName} in ${nodePath}`, min, max);
        if (!Array.isArray(space.points) || space.points.length < 2 || space.points.length > 32) {
          throw new Error(`BlendSpace ${spaceName} in ${nodePath} requires 2 to 32 points`);
        }
        const spaceLines: string[] = [];
        if (min !== -1) spaceLines.push(`min_space = ${formatSceneNumber(min)}`);
        if (max !== 1) spaceLines.push(`max_space = ${formatSceneNumber(max)}`);
        let previousPosition = -Infinity;
        space.points.forEach((rawPoint, pointIndex) => {
          const point = sceneObject(rawPoint, `blend point ${pointIndex} of ${spaceName} in ${nodePath}`);
          assertSceneOnlyKeys(point, ['node', 'position', 'name'], `blend point ${pointIndex} of ${spaceName} in ${nodePath}`);
          const pointNode = sceneNodeName(point.node, `node of blend point ${pointIndex} in ${spaceName} in ${nodePath}`);
          if (!blendNodeIds.has(pointNode) || blendNodeKinds.get(pointNode) !== 'animation') {
            throw new Error(`Blend point ${pointIndex} of ${spaceName} in ${nodePath} must name an animation node in the blend tree`);
          }
          const pointPosition = sceneFiniteNumber(point.position, `position of blend point ${pointIndex} in ${spaceName} in ${nodePath}`, -1000, 1000);
          if (pointPosition <= previousPosition) throw new Error(`Blend points of ${spaceName} in ${nodePath} must have strictly increasing positions`);
          previousPosition = pointPosition;
          if (pointPosition < min || pointPosition > max) throw new Error(`Blend point ${pointIndex} of ${spaceName} in ${nodePath} must be within the blend space range`);
          const pointName = point.name === undefined ? String(pointIndex) : sceneNodeName(point.name, `name of blend point ${pointIndex} in ${spaceName} in ${nodePath}`);
          spaceLines.push(`blend_point_${pointIndex}/node = SubResource("${blendNodeIds.get(pointNode)}")`);
          spaceLines.push(`blend_point_${pointIndex}/pos = ${formatSceneNumber(pointPosition)}`);
          spaceLines.push(`blend_point_${pointIndex}/name = &"${pointName}"`);
        });
        blendNodeIds.set(spaceName, addSubResource('AnimationNodeBlendSpace1D', spaceLines));
        blendPositionLines.push(`parameters/${spaceName}/blend_position = ${formatSceneNumber(blendPosition)}`);
      }
      for (const blendNode of blendTree.nodes as Record<string, unknown>[]) {
        const blendNodeName = blendNode.name as string;
        const position = blendNodePositions.get(blendNodeName) as [number, number];
        blendTreeLines.push(`nodes/${blendNodeName}/node = SubResource("${blendNodeIds.get(blendNodeName)}")`);
        blendTreeLines.push(`nodes/${blendNodeName}/position = Vector2(${formatSceneNumber(position[0])}, ${formatSceneNumber(position[1])})`);
      }
      if (!Array.isArray(blendTree.connections) || blendTree.connections.length < 1 || blendTree.connections.length > 64) {
        throw new Error(`AnimationTree ${nodePath} requires 1 to 64 blend tree connections`);
      }
      const connectionParts: string[] = [];
      const seenConnections = new Set<string>();
      let outputCount = 0;
      blendTree.connections.forEach((rawConnection, connectionIndex) => {
        const connection = sceneObject(rawConnection, `blend tree connection ${connectionIndex} of ${nodePath}`);
        assertSceneOnlyKeys(connection, ['input', 'inputIndex', 'output'], `blend tree connection ${connectionIndex} of ${nodePath}`);
        const input = sceneNodeName(connection.input, `input of blend tree connection ${connectionIndex} in ${nodePath}`);
        const output = sceneNodeName(connection.output, `output of blend tree connection ${connectionIndex} in ${nodePath}`);
        if (input !== 'output') throw new Error(`Blend tree connection ${connectionIndex} of ${nodePath} must target the output; only the tree output is connectable in this slice`);
        if (connection.inputIndex !== 0) throw new Error(`Blend tree connection ${connectionIndex} of ${nodePath} must use inputIndex 0`);
        if (!blendNodeIds.has(output)) throw new Error(`Blend tree connection ${connectionIndex} of ${nodePath} has unknown output ${output}`);
        outputCount++;
        const connectionKey = `${input}:${connection.inputIndex}`;
        if (seenConnections.has(connectionKey)) throw new Error(`Duplicate blend tree connection for ${input} input ${connection.inputIndex} in ${nodePath}`);
        seenConnections.add(connectionKey);
        connectionParts.push(`&"${input}"`, String(connection.inputIndex), `&"${output}"`);
      });
      if (outputCount !== 1) throw new Error(`AnimationTree ${nodePath} requires exactly one connection from output`);
      blendTreeLines.push(`node_connections = [${connectionParts.join(', ')}]`);
      lines.push(`tree_root = SubResource("${addSubResource('AnimationNodeBlendTree', blendTreeLines)}")`);
      }
      lines.push(`anim_player = NodePath("${sceneRelativeNodePath(nodePath, playerPath)}")`);
      lines.push(...blendPositionLines);
      lines.push(...conditionLines);
      if (node.active !== undefined) {
        if (typeof node.active !== 'boolean') throw new Error(`active of ${nodePath} must be a boolean`);
        if (!node.active) lines.push('active = false');
      }
    } else {
      if (node.animPlayer !== undefined) throw new Error(`animPlayer is only supported on AnimationTree nodes: ${nodePath}`);
      if (node.active !== undefined) throw new Error(`active is only supported on AnimationTree nodes: ${nodePath}`);
      if (node.stateMachine !== undefined) throw new Error(`stateMachine is only supported on AnimationTree nodes: ${nodePath}`);
      if (node.blendTree !== undefined) throw new Error(`blendTree is only supported on AnimationTree nodes: ${nodePath}`);
    }

    if (type === 'NavigationRegion3D') {
      const navigationMesh = sceneObject(node.navigationMesh, `navigationMesh of ${nodePath}`);
      assertSceneOnlyKeys(navigationMesh, ['vertices', 'polygons'], `navigationMesh of ${nodePath}`);
      if (!Array.isArray(navigationMesh.vertices) || navigationMesh.vertices.length < 3 || navigationMesh.vertices.length > 4096) {
        throw new Error(`navigationMesh of ${nodePath} requires 3 to 4096 vertices`);
      }
      const vertices = (navigationMesh.vertices as unknown[]).map((rawVertex, index) =>
        sceneVector3(rawVertex, `vertex ${index} of navigationMesh in ${nodePath}`));
      if (!Array.isArray(navigationMesh.polygons) || navigationMesh.polygons.length < 1 || navigationMesh.polygons.length > 4096) {
        throw new Error(`navigationMesh of ${nodePath} requires 1 to 4096 polygons`);
      }
      const polygonStrings: string[] = [];
      (navigationMesh.polygons as unknown[]).forEach((rawPolygon, polygonIndex) => {
        if (!Array.isArray(rawPolygon) || rawPolygon.length < 3 || rawPolygon.length > 64) {
          throw new Error(`Polygon ${polygonIndex} of navigationMesh in ${nodePath} requires 3 to 64 vertex indices`);
        }
        for (const index of rawPolygon) {
          if (!Number.isInteger(index) || (index as number) < 0 || (index as number) >= vertices.length) {
            throw new Error(`Polygon ${polygonIndex} of navigationMesh in ${nodePath} references missing vertex ${String(index)}`);
          }
        }
        const [a, b, c] = [vertices[rawPolygon[0] as number], vertices[rawPolygon[1] as number], vertices[rawPolygon[2] as number]];
        const normalY = (b[2] - a[2]) * (c[0] - a[0]) - (b[0] - a[0]) * (c[2] - a[2]);
        if (normalY <= 0) throw new Error(`Polygon ${polygonIndex} of navigationMesh in ${nodePath} must wind so its normal faces up`);
        polygonStrings.push(`PackedInt32Array(${(rawPolygon as number[]).join(', ')})`);
      });
      const meshLines = [
        `vertices = PackedVector3Array(${vertices.flatMap(vertex => vertex.map(formatSceneNumber)).join(', ')})`,
        `polygons = [${polygonStrings.join(', ')}]`,
      ];
      lines.push(`navigation_mesh = SubResource("${addSubResource('NavigationMesh', meshLines)}")`);
      if (node.enabled !== undefined) {
        if (typeof node.enabled !== 'boolean') throw new Error(`enabled of ${nodePath} must be a boolean`);
        if (!node.enabled) lines.push('enabled = false');
      }
      if (node.useEdgeConnections !== undefined) {
        if (typeof node.useEdgeConnections !== 'boolean') throw new Error(`useEdgeConnections of ${nodePath} must be a boolean`);
        if (!node.useEdgeConnections) lines.push('use_edge_connections = false');
      }
      if (node.navigationLayers !== undefined) {
        if (!Number.isInteger(node.navigationLayers) || (node.navigationLayers as number) < 0 || (node.navigationLayers as number) > 4294967295) {
          throw new Error(`navigationLayers of ${nodePath} must be an integer between 0 and 4294967295`);
        }
        lines.push(`navigation_layers = ${node.navigationLayers}`);
      }
      if (node.enterCost !== undefined) lines.push(`enter_cost = ${formatSceneNumber(sceneFiniteNumber(node.enterCost, `enterCost of ${nodePath}`, 0, 100000))}`);
      if (node.travelCost !== undefined) lines.push(`travel_cost = ${formatSceneNumber(sceneFiniteNumber(node.travelCost, `travelCost of ${nodePath}`, 0, 100000))}`);
    } else {
      if (node.navigationMesh !== undefined) throw new Error(`navigationMesh is only supported on NavigationRegion3D nodes: ${nodePath}`);
      if (node.enabled !== undefined) throw new Error(`enabled is only supported on NavigationRegion3D nodes: ${nodePath}`);
      if (node.useEdgeConnections !== undefined) throw new Error(`useEdgeConnections is only supported on NavigationRegion3D nodes: ${nodePath}`);
      if (node.enterCost !== undefined) throw new Error(`enterCost is only supported on NavigationRegion3D nodes: ${nodePath}`);
      if (node.travelCost !== undefined) throw new Error(`travelCost is only supported on NavigationRegion3D nodes: ${nodePath}`);
    }
    if (node.navigationLayers !== undefined && type !== 'NavigationRegion3D' && type !== 'NavigationAgent3D') {
      throw new Error(`navigationLayers is only supported on NavigationRegion3D and NavigationAgent3D nodes: ${nodePath}`);
    }

    if (type === 'NavigationAgent3D') {
      const parentTypeForAgent = parent === '.' ? args.rootType as string : nodeTypeByPath.get(parent);
      if (parentTypeForAgent === undefined || !NODE_3D_TYPES.has(parentTypeForAgent)) {
        throw new Error(`NavigationAgent3D ${nodePath} must be a child of a Node3D node`);
      }
      if (node.radius !== undefined) lines.push(`radius = ${formatSceneNumber(sceneFiniteNumber(node.radius, `radius of ${nodePath}`, 0.01, 1000))}`);
      if (node.height !== undefined) lines.push(`height = ${formatSceneNumber(sceneFiniteNumber(node.height, `height of ${nodePath}`, 0.01, 1000))}`);
      if (node.pathDesiredDistance !== undefined) lines.push(`path_desired_distance = ${formatSceneNumber(sceneFiniteNumber(node.pathDesiredDistance, `pathDesiredDistance of ${nodePath}`, 0, 1000))}`);
      if (node.targetDesiredDistance !== undefined) lines.push(`target_desired_distance = ${formatSceneNumber(sceneFiniteNumber(node.targetDesiredDistance, `targetDesiredDistance of ${nodePath}`, 0, 1000))}`);
      if (node.pathMaxDistance !== undefined) lines.push(`path_max_distance = ${formatSceneNumber(sceneFiniteNumber(node.pathMaxDistance, `pathMaxDistance of ${nodePath}`, 0, 100000))}`);
      if (node.maxSpeed !== undefined) lines.push(`max_speed = ${formatSceneNumber(sceneFiniteNumber(node.maxSpeed, `maxSpeed of ${nodePath}`, 0, 1000))}`);
      if (node.navigationLayers !== undefined) {
        if (!Number.isInteger(node.navigationLayers) || (node.navigationLayers as number) < 0 || (node.navigationLayers as number) > 4294967295) {
          throw new Error(`navigationLayers of ${nodePath} must be an integer between 0 and 4294967295`);
        }
        lines.push(`navigation_layers = ${node.navigationLayers}`);
      }
      if (node.avoidanceEnabled !== undefined) {
        if (typeof node.avoidanceEnabled !== 'boolean') throw new Error(`avoidanceEnabled of ${nodePath} must be a boolean`);
        if (node.avoidanceEnabled) lines.push('avoidance_enabled = true');
      }
      if (node.targetPosition !== undefined) {
        const [x, y, z] = sceneVector3(node.targetPosition, `targetPosition of ${nodePath}`);
        lines.push(`target_position = Vector3(${formatSceneNumber(x)}, ${formatSceneNumber(y)}, ${formatSceneNumber(z)})`);
      }
    } else {
      if (node.radius !== undefined) throw new Error(`radius is only supported on NavigationAgent3D nodes: ${nodePath}`);
      if (node.height !== undefined) throw new Error(`height is only supported on NavigationAgent3D nodes: ${nodePath}`);
      if (node.pathDesiredDistance !== undefined) throw new Error(`pathDesiredDistance is only supported on NavigationAgent3D nodes: ${nodePath}`);
      if (node.targetDesiredDistance !== undefined) throw new Error(`targetDesiredDistance is only supported on NavigationAgent3D nodes: ${nodePath}`);
      if (node.pathMaxDistance !== undefined) throw new Error(`pathMaxDistance is only supported on NavigationAgent3D nodes: ${nodePath}`);
      if (node.maxSpeed !== undefined) throw new Error(`maxSpeed is only supported on NavigationAgent3D nodes: ${nodePath}`);
      if (node.avoidanceEnabled !== undefined) throw new Error(`avoidanceEnabled is only supported on NavigationAgent3D nodes: ${nodePath}`);
      if (node.targetPosition !== undefined) throw new Error(`targetPosition is only supported on NavigationAgent3D nodes: ${nodePath}`);
    }

    if (type === 'GPUParticles3D') {
      const particles = node.particles === undefined ? {} : sceneObject(node.particles, `particles of ${nodePath}`);
      assertSceneOnlyKeys(particles, ['amount', 'lifetime', 'explosiveness', 'randomness', 'oneShot', 'emitting', 'visibilityAabb', 'processMaterial', 'drawPassMesh'], `particles of ${nodePath}`);
      if (particles.processMaterial === undefined) {
        throw new Error(`particles of ${nodePath} requires a processMaterial`);
      }
      if (particles.amount !== undefined) {
        if (!Number.isInteger(particles.amount) || (particles.amount as number) < 1 || (particles.amount as number) > 100000) {
          throw new Error(`amount of ${nodePath} must be an integer between 1 and 100000`);
        }
        if (particles.amount !== 8) lines.push(`amount = ${particles.amount}`);
      }
      if (particles.lifetime !== undefined) {
        const lifetime = sceneFiniteNumber(particles.lifetime, `lifetime of ${nodePath}`, 0.01, 3600);
        if (lifetime !== 1) lines.push(`lifetime = ${formatSceneNumber(lifetime)}`);
      }
      if (particles.explosiveness !== undefined) lines.push(`explosiveness = ${formatSceneNumber(sceneFiniteNumber(particles.explosiveness, `explosiveness of ${nodePath}`, 0, 1))}`);
      if (particles.randomness !== undefined) lines.push(`randomness = ${formatSceneNumber(sceneFiniteNumber(particles.randomness, `randomness of ${nodePath}`, 0, 1))}`);
      if (particles.oneShot !== undefined) {
        if (typeof particles.oneShot !== 'boolean') throw new Error(`oneShot of ${nodePath} must be a boolean`);
        if (particles.oneShot) lines.push('one_shot = true');
      }
      if (particles.emitting !== undefined) {
        if (typeof particles.emitting !== 'boolean') throw new Error(`emitting of ${nodePath} must be a boolean`);
        if (!particles.emitting) lines.push('emitting = false');
      }
      if (particles.visibilityAabb !== undefined) {
        if (!Array.isArray(particles.visibilityAabb) || particles.visibilityAabb.length !== 6
          || particles.visibilityAabb.some(item => typeof item !== 'number' || !Number.isFinite(item))) {
          throw new Error(`visibilityAabb of ${nodePath} must be [minX, minY, minZ, sizeX, sizeY, sizeZ]`);
        }
        const [minX, minY, minZ, sizeX, sizeY, sizeZ] = particles.visibilityAabb as number[];
        lines.push(`visibility_aabb = AABB(${formatSceneNumber(minX)}, ${formatSceneNumber(minY)}, ${formatSceneNumber(minZ)}, ${formatSceneNumber(sizeX)}, ${formatSceneNumber(sizeY)}, ${formatSceneNumber(sizeZ)})`);
      }
      const material = sceneObject(particles.processMaterial, `processMaterial of ${nodePath}`);
      assertSceneOnlyKeys(material, ['emissionShape', 'emissionSphereRadius', 'emissionBoxExtents', 'direction', 'spread', 'gravity', 'initialVelocityMin', 'initialVelocityMax', 'scaleMin', 'scaleMax', 'color'], `processMaterial of ${nodePath}`);
      const materialLines: string[] = [];
      const emissionShapes: Record<string, number> = { point: 0, sphere: 1, box: 3 };
      if (material.emissionShape !== undefined) {
        if (typeof material.emissionShape !== 'string' || !(material.emissionShape in emissionShapes)) {
          throw new Error(`emissionShape of ${nodePath} must be point, sphere, or box`);
        }
        if (emissionShapes[material.emissionShape] !== 0) materialLines.push(`emission_shape = ${emissionShapes[material.emissionShape]}`);
      }
      if (material.emissionShape === 'sphere') {
        if (material.emissionSphereRadius === undefined) throw new Error(`emissionSphereRadius of ${nodePath} is required for the sphere emission shape`);
        materialLines.push(`emission_sphere_radius = ${formatSceneNumber(sceneFiniteNumber(material.emissionSphereRadius, `emissionSphereRadius of ${nodePath}`, 0.01, 100000))}`);
      } else if (material.emissionSphereRadius !== undefined) {
        throw new Error(`emissionSphereRadius of ${nodePath} is only supported for the sphere emission shape`);
      }
      if (material.emissionShape === 'box') {
        if (material.emissionBoxExtents === undefined) throw new Error(`emissionBoxExtents of ${nodePath} is required for the box emission shape`);
        const [x, y, z] = sceneVector3(material.emissionBoxExtents, `emissionBoxExtents of ${nodePath}`);
        materialLines.push(`emission_box_extents = Vector3(${formatSceneNumber(x)}, ${formatSceneNumber(y)}, ${formatSceneNumber(z)})`);
      } else if (material.emissionBoxExtents !== undefined) {
        throw new Error(`emissionBoxExtents of ${nodePath} is only supported for the box emission shape`);
      }
      if (material.direction !== undefined) {
        const [x, y, z] = sceneVector3(material.direction, `direction of ${nodePath}`);
        if (x !== 1 || y !== 0 || z !== 0) materialLines.push(`direction = Vector3(${formatSceneNumber(x)}, ${formatSceneNumber(y)}, ${formatSceneNumber(z)})`);
      }
      if (material.spread !== undefined) {
        const spread = sceneFiniteNumber(material.spread, `spread of ${nodePath}`, 0, 180);
        if (spread !== 45) materialLines.push(`spread = ${formatSceneNumber(spread)}`);
      }
      if (material.gravity !== undefined) {
        const [x, y, z] = sceneVector3(material.gravity, `gravity of ${nodePath}`);
        if (x !== 0 || y !== -9.8 || z !== 0) materialLines.push(`gravity = Vector3(${formatSceneNumber(x)}, ${formatSceneNumber(y)}, ${formatSceneNumber(z)})`);
      }
      if (material.initialVelocityMin !== undefined) {
        if (material.initialVelocityMax !== undefined && (material.initialVelocityMax as number) < (material.initialVelocityMin as number)) {
          throw new Error(`initialVelocityMax of ${nodePath} must be at least initialVelocityMin`);
        }
        materialLines.push(`initial_velocity_min = ${formatSceneNumber(sceneFiniteNumber(material.initialVelocityMin, `initialVelocityMin of ${nodePath}`, 0, 100000))}`);
      }
      if (material.initialVelocityMax !== undefined) materialLines.push(`initial_velocity_max = ${formatSceneNumber(sceneFiniteNumber(material.initialVelocityMax, `initialVelocityMax of ${nodePath}`, 0, 100000))}`);
      if (material.scaleMin !== undefined) {
        if (material.scaleMax !== undefined && (material.scaleMax as number) < (material.scaleMin as number)) {
          throw new Error(`scaleMax of ${nodePath} must be at least scaleMin`);
        }
        materialLines.push(`scale_min = ${formatSceneNumber(sceneFiniteNumber(material.scaleMin, `scaleMin of ${nodePath}`, 0.001, 100000))}`);
      }
      if (material.scaleMax !== undefined) materialLines.push(`scale_max = ${formatSceneNumber(sceneFiniteNumber(material.scaleMax, `scaleMax of ${nodePath}`, 0.001, 100000))}`);
      if (material.color !== undefined) materialLines.push(`color = ${sceneColor(material.color, `color of ${nodePath}`)}`);
      lines.push(`process_material = SubResource("${addSubResource('ParticleProcessMaterial', materialLines)}")`);
      if (particles.drawPassMesh !== undefined) {
        const drawPass = sceneObject(particles.drawPassMesh, `drawPassMesh of ${nodePath}`);
        assertSceneOnlyKeys(drawPass, ['kind', 'size'], `drawPassMesh of ${nodePath}`);
        if (drawPass.kind !== 'quad') throw new Error(`drawPassMesh kind of ${nodePath} must be quad`);
        const quadLines: string[] = [];
        if (drawPass.size !== undefined) {
          const [w, h] = sceneVector2(drawPass.size, `size of drawPassMesh in ${nodePath}`);
          if (w !== 1 || h !== 1) quadLines.push(`size = Vector2(${formatSceneNumber(w)}, ${formatSceneNumber(h)})`);
        }
        lines.push(`draw_pass_1 = SubResource("${addSubResource('QuadMesh', quadLines)}")`);
      }
    } else {
      if (node.particles !== undefined) throw new Error(`particles is only supported on GPUParticles3D nodes: ${nodePath}`);
    }

    if (type === 'Label3D') {
      if (node.text === undefined) {
        throw new Error(`Label3D ${nodePath} requires text`);
      }
      if (node.pixelSize !== undefined) {
        const pixelSize = sceneFiniteNumber(node.pixelSize, `pixelSize of ${nodePath}`, 0.0001, 1);
        if (pixelSize !== 0.005) lines.push(`pixel_size = ${formatSceneNumber(pixelSize)}`);
      }
      const billboardModes: Record<string, number> = { disabled: 0, enabled: 1, fixedY: 2, particles: 3 };
      if (node.billboard !== undefined) {
        if (typeof node.billboard !== 'string' || !(node.billboard in billboardModes)) {
          throw new Error(`billboard of ${nodePath} must be disabled, enabled, fixedY, or particles`);
        }
        if (billboardModes[node.billboard] !== 0) lines.push(`billboard = ${billboardModes[node.billboard]}`);
      }
      if (node.noDepthTest !== undefined) {
        if (typeof node.noDepthTest !== 'boolean') throw new Error(`noDepthTest of ${nodePath} must be a boolean`);
        if (node.noDepthTest) lines.push('no_depth_test = true');
      }
      if (node.modulate !== undefined) lines.push(`modulate = ${sceneColor(node.modulate, `modulate of ${nodePath}`)}`);
      lines.push(`text = ${sceneString(node.text, `text of ${nodePath}`)}`);
      if (node.fontSize !== undefined) {
        if (!Number.isInteger(node.fontSize) || (node.fontSize as number) < 1 || (node.fontSize as number) > 4096) {
          throw new Error(`fontSize of ${nodePath} must be an integer between 1 and 4096`);
        }
        if (node.fontSize !== 16) lines.push(`font_size = ${node.fontSize}`);
      }
      if (node.outlineSize !== undefined) {
        if (!Number.isInteger(node.outlineSize) || (node.outlineSize as number) < 0 || (node.outlineSize as number) > 1024) {
          throw new Error(`outlineSize of ${nodePath} must be an integer between 0 and 1024`);
        }
        if (node.outlineSize !== 0) lines.push(`outline_size = ${node.outlineSize}`);
      }
      const alignments: Record<string, number> = { left: 0, center: 1, right: 2, fill: 3 };
      if (node.horizontalAlignment !== undefined) {
        if (typeof node.horizontalAlignment !== 'string' || !(node.horizontalAlignment in alignments)) {
          throw new Error(`horizontalAlignment of ${nodePath} must be left, center, right, or fill`);
        }
        if (alignments[node.horizontalAlignment] !== 1) lines.push(`horizontal_alignment = ${alignments[node.horizontalAlignment]}`);
      }
    } else {
      if (node.fontSize !== undefined) throw new Error(`fontSize is only supported on Label3D nodes: ${nodePath}`);
      if (node.pixelSize !== undefined && type !== 'Sprite3D') throw new Error(`pixelSize is only supported on Label3D and Sprite3D nodes: ${nodePath}`);
      if (node.billboard !== undefined && type !== 'Sprite3D') throw new Error(`billboard is only supported on Label3D and Sprite3D nodes: ${nodePath}`);
      if (node.noDepthTest !== undefined && type !== 'Sprite3D') throw new Error(`noDepthTest is only supported on Label3D and Sprite3D nodes: ${nodePath}`);
      if (node.modulate !== undefined && type !== 'Sprite3D' && type !== 'Decal') throw new Error(`modulate is only supported on Label3D, Sprite3D, and Decal nodes: ${nodePath}`);
      if (node.outlineSize !== undefined) throw new Error(`outlineSize is only supported on Label3D nodes: ${nodePath}`);
      if (node.horizontalAlignment !== undefined) throw new Error(`horizontalAlignment is only supported on Label3D nodes: ${nodePath}`);
    }

    if (type === 'Sprite3D') {
      if (node.texture === undefined) {
        throw new Error(`Sprite3D ${nodePath} requires a texture`);
      }
      if (node.pixelSize !== undefined) {
        const pixelSize = sceneFiniteNumber(node.pixelSize, `pixelSize of ${nodePath}`, 0.0001, 1);
        if (pixelSize !== 0.01) lines.push(`pixel_size = ${formatSceneNumber(pixelSize)}`);
      }
      const billboardModes: Record<string, number> = { disabled: 0, enabled: 1, fixedY: 2, particles: 3 };
      if (node.billboard !== undefined) {
        if (typeof node.billboard !== 'string' || !(node.billboard in billboardModes)) {
          throw new Error(`billboard of ${nodePath} must be disabled, enabled, fixedY, or particles`);
        }
        if (billboardModes[node.billboard] !== 0) lines.push(`billboard = ${billboardModes[node.billboard]}`);
      }
      if (node.shaded !== undefined) {
        if (typeof node.shaded !== 'boolean') throw new Error(`shaded of ${nodePath} must be a boolean`);
        if (node.shaded) lines.push('shaded = true');
      }
      if (node.doubleSided !== undefined) {
        if (typeof node.doubleSided !== 'boolean') throw new Error(`doubleSided of ${nodePath} must be a boolean`);
        if (!node.doubleSided) lines.push('double_sided = false');
      }
      if (node.noDepthTest !== undefined) {
        if (typeof node.noDepthTest !== 'boolean') throw new Error(`noDepthTest of ${nodePath} must be a boolean`);
        if (node.noDepthTest) lines.push('no_depth_test = true');
      }
      if (node.modulate !== undefined) lines.push(`modulate = ${sceneColor(node.modulate, `modulate of ${nodePath}`)}`);
      const alphaCuts: Record<string, number> = { disabled: 0, discard: 1, opacity: 2 };
      if (node.alphaCut !== undefined) {
        if (typeof node.alphaCut !== 'string' || !(node.alphaCut in alphaCuts)) {
          throw new Error(`alphaCut of ${nodePath} must be disabled, discard, or opacity`);
        }
        if (alphaCuts[node.alphaCut] !== 0) lines.push(`alpha_cut = ${alphaCuts[node.alphaCut]}`);
      }
      lines.push(`texture = ExtResource("${extResource('Texture2D', sceneTexturePath(node.texture, `texture of ${nodePath}`))}")`);
    } else {
      if (node.shaded !== undefined) throw new Error(`shaded is only supported on Sprite3D nodes: ${nodePath}`);
      if (node.doubleSided !== undefined) throw new Error(`doubleSided is only supported on Sprite3D nodes: ${nodePath}`);
      if (node.alphaCut !== undefined) throw new Error(`alphaCut is only supported on Sprite3D nodes: ${nodePath}`);
    }

    if (type === 'Decal') {
      if (node.decalTexture === undefined) {
        throw new Error(`Decal ${nodePath} requires a decalTexture`);
      }
      if (node.decalSize !== undefined) {
        const [x, y, z] = sceneVector3(node.decalSize, `decalSize of ${nodePath}`);
        if (x !== 1 || y !== 1 || z !== 1) lines.push(`size = Vector3(${formatSceneNumber(x)}, ${formatSceneNumber(y)}, ${formatSceneNumber(z)})`);
      }
      lines.push(`texture_albedo = ExtResource("${extResource('Texture2D', sceneTexturePath(node.decalTexture, `decalTexture of ${nodePath}`))}")`);
      if (node.modulate !== undefined) lines.push(`modulate = ${sceneColor(node.modulate, `modulate of ${nodePath}`)}`);
      if (node.normalFade !== undefined) {
        const normalFade = sceneFiniteNumber(node.normalFade, `normalFade of ${nodePath}`, 0, 1);
        if (normalFade !== 0) lines.push(`normal_fade = ${formatSceneNumber(normalFade)}`);
      }
    } else {
      if (node.decalTexture !== undefined) throw new Error(`decalTexture is only supported on Decal nodes: ${nodePath}`);
      if (node.decalSize !== undefined) throw new Error(`decalSize is only supported on Decal nodes: ${nodePath}`);
      if (node.normalFade !== undefined) throw new Error(`normalFade is only supported on Decal nodes: ${nodePath}`);
    }

    if (type === 'ReflectionProbe') {
      const updateModes: Record<string, number> = { once: 0, always: 1 };
      if (node.updateMode !== undefined) {
        if (typeof node.updateMode !== 'string' || !(node.updateMode in updateModes)) {
          throw new Error(`updateMode of ${nodePath} must be once or always`);
        }
        if (updateModes[node.updateMode] !== 0) lines.push(`update_mode = ${updateModes[node.updateMode]}`);
      }
      if (node.intensity !== undefined) {
        const intensity = sceneFiniteNumber(node.intensity, `intensity of ${nodePath}`, 0, 100);
        if (intensity !== 1) lines.push(`intensity = ${formatSceneNumber(intensity)}`);
      }
      if (node.maxDistance !== undefined) {
        const maxDistance = sceneFiniteNumber(node.maxDistance, `maxDistance of ${nodePath}`, 0, 100000);
        if (maxDistance !== 0) lines.push(`max_distance = ${formatSceneNumber(maxDistance)}`);
      }
      if (node.probeSize !== undefined) {
        const [x, y, z] = sceneVector3(node.probeSize, `probeSize of ${nodePath}`);
        if (x !== 10 || y !== 10 || z !== 10) lines.push(`size = Vector3(${formatSceneNumber(x)}, ${formatSceneNumber(y)}, ${formatSceneNumber(z)})`);
      }
      if (node.originOffset !== undefined) {
        const [x, y, z] = sceneVector3(node.originOffset, `originOffset of ${nodePath}`);
        if (x !== 0 || y !== 0 || z !== 0) lines.push(`origin_offset = Vector3(${formatSceneNumber(x)}, ${formatSceneNumber(y)}, ${formatSceneNumber(z)})`);
      }
      if (node.boxProjection !== undefined) {
        if (typeof node.boxProjection !== 'boolean') throw new Error(`boxProjection of ${nodePath} must be a boolean`);
        if (node.boxProjection) lines.push('box_projection = true');
      }
      if (node.interior !== undefined) {
        if (typeof node.interior !== 'boolean') throw new Error(`interior of ${nodePath} must be a boolean`);
        if (node.interior) lines.push('interior = true');
      }
    } else {
      if (node.updateMode !== undefined) throw new Error(`updateMode is only supported on ReflectionProbe nodes: ${nodePath}`);
      if (node.intensity !== undefined) throw new Error(`intensity is only supported on ReflectionProbe nodes: ${nodePath}`);
      if (node.maxDistance !== undefined && type !== 'AudioStreamPlayer3D') throw new Error(`maxDistance is only supported on AudioStreamPlayer3D and ReflectionProbe nodes: ${nodePath}`);
      if (node.probeSize !== undefined) throw new Error(`probeSize is only supported on ReflectionProbe nodes: ${nodePath}`);
      if (node.originOffset !== undefined) throw new Error(`originOffset is only supported on ReflectionProbe nodes: ${nodePath}`);
      if (node.boxProjection !== undefined) throw new Error(`boxProjection is only supported on ReflectionProbe nodes: ${nodePath}`);
      if (node.interior !== undefined) throw new Error(`interior is only supported on ReflectionProbe nodes: ${nodePath}`);
    }

    if (type === 'MultiMeshInstance3D') {
      if (node.multimesh === undefined) throw new Error(`MultiMeshInstance3D ${nodePath} requires a multimesh`);
      const multimesh = sceneObject(node.multimesh, `multimesh of ${nodePath}`);
      assertSceneOnlyKeys(multimesh, ['mesh', 'instances'], `multimesh of ${nodePath}`);
      const meshId = buildPrimitiveMesh(multimesh.mesh, nodePath);
      if (!Array.isArray(multimesh.instances) || multimesh.instances.length < 1 || multimesh.instances.length > 1024) {
        throw new Error(`instances of ${nodePath} must be an array of 1 to 1024 instance transforms`);
      }
      // MultiMesh 3D instance data is 12 floats per instance: each
      // rotation-matrix row followed by the matching origin component,
      // per the engine's bulk-array layout (verified by buffer readback
      // from Godot 4.7.2; emitting basis axes transposed the rotation).
      const buffer: number[] = [];
      for (let instanceIndex = 0; instanceIndex < multimesh.instances.length; instanceIndex += 1) {
        const rawInstance = multimesh.instances[instanceIndex];
        if (typeof rawInstance !== 'object' || rawInstance === null || Array.isArray(rawInstance)) {
          throw new Error(`instance ${instanceIndex} of ${nodePath} must be an object`);
        }
        const instance = rawInstance as Record<string, unknown>;
        assertSceneOnlyKeys(instance, ['position', 'rotation', 'scale'], `instance ${instanceIndex} of ${nodePath}`);
        const position = sceneVector3(instance.position, `position of instance ${instanceIndex} of ${nodePath}`);
        const rotation: [number, number, number] = instance.rotation === undefined ? [0, 0, 0] : sceneVector3(instance.rotation, `rotation of instance ${instanceIndex} of ${nodePath}`);
        const scale: [number, number, number] = instance.scale === undefined ? [1, 1, 1] : sceneVector3(instance.scale, `scale of instance ${instanceIndex} of ${nodePath}`);
        if (scale.some(item => item === 0)) throw new Error(`scale of instance ${instanceIndex} of ${nodePath} must not contain zero`);
        const rows = sceneBasisRowValues(rotation, scale);
        buffer.push(
          rows[0], rows[1], rows[2], position[0],
          rows[3], rows[4], rows[5], position[1],
          rows[6], rows[7], rows[8], position[2],
        );
      }
      const multimeshId = addSubResource('MultiMesh', [
        'transform_format = 1',
        `instance_count = ${multimesh.instances.length}`,
        `mesh = SubResource("${meshId}")`,
        `buffer = PackedFloat32Array(${buffer.map(formatSceneNumber).join(', ')})`,
      ]);
      lines.push(`multimesh = SubResource("${multimeshId}")`);
    } else {
      if (node.multimesh !== undefined) throw new Error(`multimesh is only supported on MultiMeshInstance3D nodes: ${nodePath}`);
    }

    if (type === 'FogVolume') {
      if (node.fogMaterial === undefined) throw new Error(`FogVolume ${nodePath} requires a fogMaterial`);
      const fogMaterial = sceneObject(node.fogMaterial, `fogMaterial of ${nodePath}`);
      assertSceneOnlyKeys(fogMaterial, ['density', 'albedo', 'emission', 'heightFalloff', 'edgeFade'], `fogMaterial of ${nodePath}`);
      const materialLines: string[] = [];
      if (fogMaterial.density !== undefined) {
        const density = sceneFiniteNumber(fogMaterial.density, `density of ${nodePath}`, 0, 100);
        if (density !== 1) materialLines.push(`density = ${formatSceneNumber(density)}`);
      }
      if (fogMaterial.albedo !== undefined) {
        const albedo = sceneColor(fogMaterial.albedo, `albedo of ${nodePath}`);
        if (albedo !== 'Color(1, 1, 1, 1)') materialLines.push(`albedo = ${albedo}`);
      }
      if (fogMaterial.emission !== undefined) {
        const emission = sceneColor(fogMaterial.emission, `emission of ${nodePath}`);
        if (emission !== 'Color(0, 0, 0, 1)') materialLines.push(`emission = ${emission}`);
      }
      if (fogMaterial.heightFalloff !== undefined) {
        const heightFalloff = sceneFiniteNumber(fogMaterial.heightFalloff, `heightFalloff of ${nodePath}`, 0, 100);
        if (heightFalloff !== 0) materialLines.push(`height_falloff = ${formatSceneNumber(heightFalloff)}`);
      }
      if (fogMaterial.edgeFade !== undefined) {
        const edgeFade = sceneFiniteNumber(fogMaterial.edgeFade, `edgeFade of ${nodePath}`, 0, 1);
        if (edgeFade !== 0.1) materialLines.push(`edge_fade = ${formatSceneNumber(edgeFade)}`);
      }
      const materialId = addSubResource('FogMaterial', materialLines);
      if (node.fogSize !== undefined) {
        const [x, y, z] = sceneVector3(node.fogSize, `fogSize of ${nodePath}`);
        if (x !== 2 || y !== 2 || z !== 2) lines.push(`size = Vector3(${formatSceneNumber(x)}, ${formatSceneNumber(y)}, ${formatSceneNumber(z)})`);
      }
      lines.push(`material = SubResource("${materialId}")`);
    } else {
      if (node.fogSize !== undefined) throw new Error(`fogSize is only supported on FogVolume nodes: ${nodePath}`);
      if (node.fogMaterial !== undefined) throw new Error(`fogMaterial is only supported on FogVolume nodes: ${nodePath}`);
    }

    if (type === 'Path3D') {
      if (node.curvePoints === undefined) throw new Error(`Path3D ${nodePath} requires curvePoints`);
      if (!Array.isArray(node.curvePoints) || node.curvePoints.length < 2 || node.curvePoints.length > 64) {
        throw new Error(`curvePoints of ${nodePath} must be an array of 2 to 64 curve points`);
      }
      // Curve3D serializes each point as three Vector3s (in handle, out handle,
      // position) plus one tilt float per point, inside a _data dictionary.
      const pointFloats: number[] = [];
      const tiltFloats: number[] = [];
      for (let pointIndex = 0; pointIndex < node.curvePoints.length; pointIndex += 1) {
        const rawPoint = node.curvePoints[pointIndex];
        if (typeof rawPoint !== 'object' || rawPoint === null || Array.isArray(rawPoint)) {
          throw new Error(`curve point ${pointIndex} of ${nodePath} must be an object`);
        }
        const point = rawPoint as Record<string, unknown>;
        assertSceneOnlyKeys(point, ['position', 'in', 'out', 'tilt'], `curve point ${pointIndex} of ${nodePath}`);
        const position = sceneVector3(point.position, `position of curve point ${pointIndex} of ${nodePath}`);
        const inHandle = point.in === undefined ? [0, 0, 0] : sceneVector3(point.in, `in handle of curve point ${pointIndex} of ${nodePath}`);
        const outHandle = point.out === undefined ? [0, 0, 0] : sceneVector3(point.out, `out handle of curve point ${pointIndex} of ${nodePath}`);
        const tilt = point.tilt === undefined ? 0 : sceneFiniteNumber(point.tilt, `tilt of curve point ${pointIndex} of ${nodePath}`, -360, 360);
        pointFloats.push(...inHandle, ...outHandle, ...position);
        tiltFloats.push(tilt);
      }
      const curveLines = [
        `_data = {\n"points": PackedVector3Array(${pointFloats.map(formatSceneNumber).join(', ')}),\n"tilts": PackedFloat32Array(${tiltFloats.map(formatSceneNumber).join(', ')})\n}`,
        `point_count = ${node.curvePoints.length}`,
      ];
      if (node.bakeInterval !== undefined) {
        const bakeInterval = sceneFiniteNumber(node.bakeInterval, `bakeInterval of ${nodePath}`, 0, 10);
        if (bakeInterval !== 0.2) curveLines.push(`bake_interval = ${formatSceneNumber(bakeInterval)}`);
      }
      const curveId = addSubResource('Curve3D', curveLines);
      lines.push(`curve = SubResource("${curveId}")`);
    } else {
      if (node.curvePoints !== undefined) throw new Error(`curvePoints is only supported on Path3D nodes: ${nodePath}`);
      if (node.bakeInterval !== undefined) throw new Error(`bakeInterval is only supported on Path3D nodes: ${nodePath}`);
    }

    if (type === 'PathFollow3D') {
      if (parentType === undefined || parentType !== 'Path3D') {
        throw new Error(`PathFollow3D ${nodePath} must be a child of a Path3D node`);
      }
      if (node.progress !== undefined) {
        const progress = sceneFiniteNumber(node.progress, `progress of ${nodePath}`, 0, 100000);
        if (progress !== 0) lines.push(`progress = ${formatSceneNumber(progress)}`);
      }
      if (node.loop !== undefined) {
        if (typeof node.loop !== 'boolean') throw new Error(`loop of ${nodePath} must be a boolean`);
        if (!node.loop) lines.push('loop = false');
      }
      const rotationModes: Record<string, number> = { none: 0, y: 1, xy: 2, xyz: 3, oriented: 4 };
      if (node.rotationMode !== undefined) {
        if (typeof node.rotationMode !== 'string' || !(node.rotationMode in rotationModes)) {
          throw new Error(`rotationMode of ${nodePath} must be none, y, xy, xyz, or oriented`);
        }
        if (rotationModes[node.rotationMode] !== 3) lines.push(`rotation_mode = ${rotationModes[node.rotationMode]}`);
      }
    } else {
      if (node.progress !== undefined) throw new Error(`progress is only supported on PathFollow3D nodes: ${nodePath}`);
      if (node.loop !== undefined) throw new Error(`loop is only supported on PathFollow3D nodes: ${nodePath}`);
      if (node.rotationMode !== undefined) throw new Error(`rotationMode is only supported on PathFollow3D nodes: ${nodePath}`);
    }

    if (type === 'WorldEnvironment') {
      const environment = node.environment === undefined ? {} : sceneObject(node.environment, `environment of ${nodePath}`);
      assertSceneOnlyKeys(environment, [
        'backgroundColor', 'ambientColor', 'ambientEnergy', 'ambientLightSource', 'sky',
        'fogEnabled', 'fogLightColor', 'fogLightEnergy', 'fogSunScatter', 'fogDensity',
        'fogHeight', 'fogHeightDensity', 'fogAerialPerspective', 'fogSkyAffect',
        'glowEnabled', 'glowIntensity', 'glowStrength', 'glowBloom', 'glowBlendMode',
        'tonemapMode', 'tonemapExposure', 'tonemapWhite',
        'adjustmentEnabled', 'adjustmentBrightness', 'adjustmentContrast', 'adjustmentSaturation',
        'volumetricFogEnabled', 'volumetricFogDensity', 'volumetricFogAlbedo', 'volumetricFogEmission',
        'volumetricFogEmissionEnergy', 'volumetricFogGiInject', 'volumetricFogAnisotropy',
        'volumetricFogLength', 'volumetricFogDetailSpread', 'volumetricFogAmbientInject',
        'volumetricFogSkyAffect', 'volumetricFogTemporalReprojectionEnabled', 'volumetricFogTemporalReprojectionAmount',
        'ssaoEnabled', 'ssaoRadius', 'ssaoIntensity',
        'ssilEnabled', 'ssilRadius', 'ssilIntensity', 'ssilSharpness', 'ssilNormalRejection',
        'sdfgiEnabled', 'sdfgiUseOcclusion', 'sdfgiReadSkyLight', 'sdfgiBounceFeedback',
        'sdfgiCascades', 'sdfgiMinCellSize', 'sdfgiCascade0Distance', 'sdfgiMaxDistance',
        'sdfgiYScale', 'sdfgiEnergy', 'sdfgiNormalBias', 'sdfgiProbeBias',
      ], `environment of ${nodePath}`);
      if (environment.sky !== undefined && environment.backgroundColor !== undefined) {
        throw new Error(`environment backgroundColor of ${nodePath} conflicts with sky`);
      }
      const ambientSources: Record<string, number> = { background: 0, disabled: 1, color: 2 };
      const ambientSource = environment.ambientLightSource === undefined
        ? (environment.sky === undefined ? 'color' : 'background')
        : environment.ambientLightSource;
      if (typeof ambientSource !== 'string' || !(ambientSource in ambientSources)) {
        throw new Error(`environment ambientLightSource of ${nodePath} must be background, disabled, or color`);
      }
      if (environment.ambientColor !== undefined && ambientSource !== 'color') {
        throw new Error(`environment ambientColor of ${nodePath} requires ambientLightSource color`);
      }
      let skyId: string | null = null;
      if (environment.sky !== undefined) {
        const sky = sceneObject(environment.sky, `environment sky of ${nodePath}`);
        assertSceneOnlyKeys(sky, [
          'skyTopColor', 'skyHorizonColor', 'skyCurve', 'skyEnergyMultiplier',
          'groundBottomColor', 'groundHorizonColor', 'groundCurve', 'groundEnergyMultiplier',
          'sunAngleMax', 'sunCurve',
        ], `environment sky of ${nodePath}`);
        const skyMaterialLines: string[] = [];
        if (sky.skyTopColor !== undefined) skyMaterialLines.push(`sky_top_color = ${sceneColor(sky.skyTopColor, `environment sky skyTopColor of ${nodePath}`)}`);
        if (sky.skyHorizonColor !== undefined) skyMaterialLines.push(`sky_horizon_color = ${sceneColor(sky.skyHorizonColor, `environment sky skyHorizonColor of ${nodePath}`)}`);
        if (sky.skyCurve !== undefined) skyMaterialLines.push(`sky_curve = ${formatSceneNumber(sceneFiniteNumber(sky.skyCurve, `environment sky skyCurve of ${nodePath}`, 0, 1))}`);
        if (sky.skyEnergyMultiplier !== undefined) skyMaterialLines.push(`sky_energy_multiplier = ${formatSceneNumber(sceneFiniteNumber(sky.skyEnergyMultiplier, `environment sky skyEnergyMultiplier of ${nodePath}`, 0, 16))}`);
        if (sky.groundBottomColor !== undefined) skyMaterialLines.push(`ground_bottom_color = ${sceneColor(sky.groundBottomColor, `environment sky groundBottomColor of ${nodePath}`)}`);
        if (sky.groundHorizonColor !== undefined) skyMaterialLines.push(`ground_horizon_color = ${sceneColor(sky.groundHorizonColor, `environment sky groundHorizonColor of ${nodePath}`)}`);
        if (sky.groundCurve !== undefined) skyMaterialLines.push(`ground_curve = ${formatSceneNumber(sceneFiniteNumber(sky.groundCurve, `environment sky groundCurve of ${nodePath}`, 0, 1))}`);
        if (sky.groundEnergyMultiplier !== undefined) skyMaterialLines.push(`ground_energy_multiplier = ${formatSceneNumber(sceneFiniteNumber(sky.groundEnergyMultiplier, `environment sky groundEnergyMultiplier of ${nodePath}`, 0, 16))}`);
        if (sky.sunAngleMax !== undefined) skyMaterialLines.push(`sun_angle_max = ${formatSceneNumber(sceneFiniteNumber(sky.sunAngleMax, `environment sky sunAngleMax of ${nodePath}`, 0, 180))}`);
        if (sky.sunCurve !== undefined) skyMaterialLines.push(`sun_curve = ${formatSceneNumber(sceneFiniteNumber(sky.sunCurve, `environment sky sunCurve of ${nodePath}`, 0, 1))}`);
        const skyMaterialId = addSubResource('ProceduralSkyMaterial', skyMaterialLines);
        skyId = addSubResource('Sky', [`sky_material = SubResource("${skyMaterialId}")`]);
      }
      const fogKeys = ['fogLightColor', 'fogLightEnergy', 'fogSunScatter', 'fogDensity', 'fogHeight', 'fogHeightDensity', 'fogAerialPerspective', 'fogSkyAffect'];
      if (environment.fogEnabled !== true && fogKeys.some(key => environment[key] !== undefined)) {
        throw new Error(`environment fog settings of ${nodePath} require fogEnabled`);
      }
      const glowKeys = ['glowIntensity', 'glowStrength', 'glowBloom', 'glowBlendMode'];
      if (environment.glowEnabled !== true && glowKeys.some(key => environment[key] !== undefined)) {
        throw new Error(`environment glow settings of ${nodePath} require glowEnabled`);
      }
      const adjustmentKeys = ['adjustmentBrightness', 'adjustmentContrast', 'adjustmentSaturation'];
      if (environment.adjustmentEnabled !== true && adjustmentKeys.some(key => environment[key] !== undefined)) {
        throw new Error(`environment adjustment settings of ${nodePath} require adjustmentEnabled`);
      }
      const volumetricFogKeys = ['volumetricFogDensity', 'volumetricFogAlbedo', 'volumetricFogEmission', 'volumetricFogEmissionEnergy', 'volumetricFogGiInject', 'volumetricFogAnisotropy', 'volumetricFogLength', 'volumetricFogDetailSpread', 'volumetricFogAmbientInject', 'volumetricFogSkyAffect', 'volumetricFogTemporalReprojectionEnabled', 'volumetricFogTemporalReprojectionAmount'];
      if (environment.volumetricFogEnabled !== true && volumetricFogKeys.some(key => environment[key] !== undefined)) {
        throw new Error(`environment volumetric fog settings of ${nodePath} require volumetricFogEnabled`);
      }
      const ssaoKeys = ['ssaoRadius', 'ssaoIntensity'];
      if (environment.ssaoEnabled !== true && ssaoKeys.some(key => environment[key] !== undefined)) {
        throw new Error(`environment SSAO settings of ${nodePath} require ssaoEnabled`);
      }
      const ssilKeys = ['ssilRadius', 'ssilIntensity', 'ssilSharpness', 'ssilNormalRejection'];
      if (environment.ssilEnabled !== true && ssilKeys.some(key => environment[key] !== undefined)) {
        throw new Error(`environment SSIL settings of ${nodePath} require ssilEnabled`);
      }
      const sdfgiKeys = ['sdfgiUseOcclusion', 'sdfgiReadSkyLight', 'sdfgiBounceFeedback', 'sdfgiCascades', 'sdfgiMinCellSize', 'sdfgiCascade0Distance', 'sdfgiMaxDistance', 'sdfgiYScale', 'sdfgiEnergy', 'sdfgiNormalBias', 'sdfgiProbeBias'];
      if (environment.sdfgiEnabled !== true && sdfgiKeys.some(key => environment[key] !== undefined)) {
        throw new Error(`environment SDFGI settings of ${nodePath} require sdfgiEnabled`);
      }
      const tonemapModes: Record<string, number> = { linear: 0, reinhard: 1, filmic: 2, aces: 3, agx: 4 };
      const glowBlendModes: Record<string, number> = { additive: 0, screen: 1, softlight: 2, replace: 3, mix: 4 };
      const environmentLines = [
        skyId === null ? 'background_mode = 1' : 'background_mode = 2',
        ...(skyId === null ? [`background_color = ${environment.backgroundColor === undefined ? 'Color(0.05, 0.07, 0.1, 1)' : sceneColor(environment.backgroundColor, `environment backgroundColor of ${nodePath}`)}`] : [`sky = SubResource("${skyId}")`]),
        `ambient_light_source = ${ambientSources[ambientSource]}`,
        ...(ambientSource === 'color' ? [`ambient_light_color = ${environment.ambientColor === undefined ? 'Color(1, 1, 1, 1)' : sceneColor(environment.ambientColor, `environment ambientColor of ${nodePath}`)}`] : []),
        `ambient_light_energy = ${formatSceneNumber(environment.ambientEnergy === undefined ? 0.6 : sceneFiniteNumber(environment.ambientEnergy, `environment ambientEnergy of ${nodePath}`, 0, 16))}`,
      ];
      if (environment.tonemapMode !== undefined) {
        if (typeof environment.tonemapMode !== 'string' || !(environment.tonemapMode in tonemapModes)) {
          throw new Error(`environment tonemapMode of ${nodePath} must be linear, reinhard, filmic, aces, or agx`);
        }
        environmentLines.push(`tonemap_mode = ${tonemapModes[environment.tonemapMode]}`);
      }
      if (environment.tonemapExposure !== undefined) environmentLines.push(`tonemap_exposure = ${formatSceneNumber(sceneFiniteNumber(environment.tonemapExposure, `environment tonemapExposure of ${nodePath}`, 0, 16))}`);
      if (environment.tonemapWhite !== undefined) environmentLines.push(`tonemap_white = ${formatSceneNumber(sceneFiniteNumber(environment.tonemapWhite, `environment tonemapWhite of ${nodePath}`, 0, 16))}`);
      if (environment.glowEnabled !== undefined) environmentLines.push(`glow_enabled = ${environment.glowEnabled ? 'true' : 'false'}`);
      if (environment.glowIntensity !== undefined) environmentLines.push(`glow_intensity = ${formatSceneNumber(sceneFiniteNumber(environment.glowIntensity, `environment glowIntensity of ${nodePath}`, 0, 8))}`);
      if (environment.glowStrength !== undefined) environmentLines.push(`glow_strength = ${formatSceneNumber(sceneFiniteNumber(environment.glowStrength, `environment glowStrength of ${nodePath}`, 0, 2))}`);
      if (environment.glowBloom !== undefined) environmentLines.push(`glow_bloom = ${formatSceneNumber(sceneFiniteNumber(environment.glowBloom, `environment glowBloom of ${nodePath}`, 0, 1))}`);
      if (environment.glowBlendMode !== undefined) {
        if (typeof environment.glowBlendMode !== 'string' || !(environment.glowBlendMode in glowBlendModes)) {
          throw new Error(`environment glowBlendMode of ${nodePath} must be additive, screen, softlight, replace, or mix`);
        }
        environmentLines.push(`glow_blend_mode = ${glowBlendModes[environment.glowBlendMode]}`);
      }
      if (environment.fogEnabled !== undefined) environmentLines.push(`fog_enabled = ${environment.fogEnabled ? 'true' : 'false'}`);
      if (environment.fogLightColor !== undefined) environmentLines.push(`fog_light_color = ${sceneColor(environment.fogLightColor, `environment fogLightColor of ${nodePath}`)}`);
      if (environment.fogLightEnergy !== undefined) environmentLines.push(`fog_light_energy = ${formatSceneNumber(sceneFiniteNumber(environment.fogLightEnergy, `environment fogLightEnergy of ${nodePath}`, 0, 16))}`);
      if (environment.fogSunScatter !== undefined) environmentLines.push(`fog_sun_scatter = ${formatSceneNumber(sceneFiniteNumber(environment.fogSunScatter, `environment fogSunScatter of ${nodePath}`, 0, 1))}`);
      if (environment.fogDensity !== undefined) environmentLines.push(`fog_density = ${formatSceneNumber(sceneFiniteNumber(environment.fogDensity, `environment fogDensity of ${nodePath}`, 0, 1))}`);
      if (environment.fogAerialPerspective !== undefined) environmentLines.push(`fog_aerial_perspective = ${formatSceneNumber(sceneFiniteNumber(environment.fogAerialPerspective, `environment fogAerialPerspective of ${nodePath}`, 0, 1))}`);
      if (environment.fogSkyAffect !== undefined) environmentLines.push(`fog_sky_affect = ${formatSceneNumber(sceneFiniteNumber(environment.fogSkyAffect, `environment fogSkyAffect of ${nodePath}`, 0, 1))}`);
      if (environment.fogHeight !== undefined) environmentLines.push(`fog_height = ${formatSceneNumber(sceneFiniteNumber(environment.fogHeight, `environment fogHeight of ${nodePath}`, -10000, 10000))}`);
      if (environment.fogHeightDensity !== undefined) environmentLines.push(`fog_height_density = ${formatSceneNumber(sceneFiniteNumber(environment.fogHeightDensity, `environment fogHeightDensity of ${nodePath}`, 0, 1))}`);
      if (environment.adjustmentEnabled !== undefined) environmentLines.push(`adjustment_enabled = ${environment.adjustmentEnabled ? 'true' : 'false'}`);
      if (environment.adjustmentBrightness !== undefined) environmentLines.push(`adjustment_brightness = ${formatSceneNumber(sceneFiniteNumber(environment.adjustmentBrightness, `environment adjustmentBrightness of ${nodePath}`, 0, 8))}`);
      if (environment.adjustmentContrast !== undefined) environmentLines.push(`adjustment_contrast = ${formatSceneNumber(sceneFiniteNumber(environment.adjustmentContrast, `environment adjustmentContrast of ${nodePath}`, 0, 8))}`);
      if (environment.adjustmentSaturation !== undefined) environmentLines.push(`adjustment_saturation = ${formatSceneNumber(sceneFiniteNumber(environment.adjustmentSaturation, `environment adjustmentSaturation of ${nodePath}`, 0, 8))}`);
      if (environment.volumetricFogEnabled !== undefined) environmentLines.push(`volumetric_fog_enabled = ${environment.volumetricFogEnabled ? 'true' : 'false'}`);
      if (environment.volumetricFogDensity !== undefined) environmentLines.push(`volumetric_fog_density = ${formatSceneNumber(sceneFiniteNumber(environment.volumetricFogDensity, `environment volumetricFogDensity of ${nodePath}`, 0, 1))}`);
      if (environment.volumetricFogAlbedo !== undefined) environmentLines.push(`volumetric_fog_albedo = ${sceneColor(environment.volumetricFogAlbedo, `environment volumetricFogAlbedo of ${nodePath}`)}`);
      if (environment.volumetricFogEmission !== undefined) environmentLines.push(`volumetric_fog_emission = ${sceneColor(environment.volumetricFogEmission, `environment volumetricFogEmission of ${nodePath}`)}`);
      if (environment.volumetricFogEmissionEnergy !== undefined) environmentLines.push(`volumetric_fog_emission_energy = ${formatSceneNumber(sceneFiniteNumber(environment.volumetricFogEmissionEnergy, `environment volumetricFogEmissionEnergy of ${nodePath}`, 0, 16))}`);
      if (environment.volumetricFogGiInject !== undefined) environmentLines.push(`volumetric_fog_gi_inject = ${formatSceneNumber(sceneFiniteNumber(environment.volumetricFogGiInject, `environment volumetricFogGiInject of ${nodePath}`, 0, 1))}`);
      if (environment.volumetricFogAnisotropy !== undefined) environmentLines.push(`volumetric_fog_anisotropy = ${formatSceneNumber(sceneFiniteNumber(environment.volumetricFogAnisotropy, `environment volumetricFogAnisotropy of ${nodePath}`, 0, 1))}`);
      if (environment.volumetricFogLength !== undefined) environmentLines.push(`volumetric_fog_length = ${formatSceneNumber(sceneFiniteNumber(environment.volumetricFogLength, `environment volumetricFogLength of ${nodePath}`, 0, 1000))}`);
      if (environment.volumetricFogDetailSpread !== undefined) environmentLines.push(`volumetric_fog_detail_spread = ${formatSceneNumber(sceneFiniteNumber(environment.volumetricFogDetailSpread, `environment volumetricFogDetailSpread of ${nodePath}`, 0, 16))}`);
      if (environment.volumetricFogAmbientInject !== undefined) environmentLines.push(`volumetric_fog_ambient_inject = ${formatSceneNumber(sceneFiniteNumber(environment.volumetricFogAmbientInject, `environment volumetricFogAmbientInject of ${nodePath}`, 0, 1))}`);
      if (environment.volumetricFogSkyAffect !== undefined) environmentLines.push(`volumetric_fog_sky_affect = ${formatSceneNumber(sceneFiniteNumber(environment.volumetricFogSkyAffect, `environment volumetricFogSkyAffect of ${nodePath}`, 0, 1))}`);
      if (environment.volumetricFogTemporalReprojectionEnabled !== undefined) environmentLines.push(`volumetric_fog_temporal_reprojection_enabled = ${environment.volumetricFogTemporalReprojectionEnabled ? 'true' : 'false'}`);
      if (environment.volumetricFogTemporalReprojectionAmount !== undefined) environmentLines.push(`volumetric_fog_temporal_reprojection_amount = ${formatSceneNumber(sceneFiniteNumber(environment.volumetricFogTemporalReprojectionAmount, `environment volumetricFogTemporalReprojectionAmount of ${nodePath}`, 0, 1))}`);
      if (environment.ssaoEnabled !== undefined) environmentLines.push(`ssao_enabled = ${environment.ssaoEnabled ? 'true' : 'false'}`);
      if (environment.ssaoRadius !== undefined) environmentLines.push(`ssao_radius = ${formatSceneNumber(sceneFiniteNumber(environment.ssaoRadius, `environment ssaoRadius of ${nodePath}`, 0, 16))}`);
      if (environment.ssaoIntensity !== undefined) environmentLines.push(`ssao_intensity = ${formatSceneNumber(sceneFiniteNumber(environment.ssaoIntensity, `environment ssaoIntensity of ${nodePath}`, 0, 16))}`);
      if (environment.ssilEnabled !== undefined) environmentLines.push(`ssil_enabled = ${environment.ssilEnabled ? 'true' : 'false'}`);
      if (environment.ssilRadius !== undefined) environmentLines.push(`ssil_radius = ${formatSceneNumber(sceneFiniteNumber(environment.ssilRadius, `environment ssilRadius of ${nodePath}`, 0, 16))}`);
      if (environment.ssilIntensity !== undefined) environmentLines.push(`ssil_intensity = ${formatSceneNumber(sceneFiniteNumber(environment.ssilIntensity, `environment ssilIntensity of ${nodePath}`, 0, 16))}`);
      if (environment.ssilSharpness !== undefined) environmentLines.push(`ssil_sharpness = ${formatSceneNumber(sceneFiniteNumber(environment.ssilSharpness, `environment ssilSharpness of ${nodePath}`, 0, 1))}`);
      if (environment.ssilNormalRejection !== undefined) environmentLines.push(`ssil_normal_rejection = ${formatSceneNumber(sceneFiniteNumber(environment.ssilNormalRejection, `environment ssilNormalRejection of ${nodePath}`, 0, 16))}`);
      if (environment.sdfgiEnabled !== undefined) environmentLines.push(`sdfgi_enabled = ${environment.sdfgiEnabled ? 'true' : 'false'}`);
      if (environment.sdfgiUseOcclusion !== undefined) environmentLines.push(`sdfgi_use_occlusion = ${environment.sdfgiUseOcclusion ? 'true' : 'false'}`);
      if (environment.sdfgiReadSkyLight !== undefined) environmentLines.push(`sdfgi_read_sky_light = ${environment.sdfgiReadSkyLight ? 'true' : 'false'}`);
      if (environment.sdfgiBounceFeedback !== undefined) environmentLines.push(`sdfgi_bounce_feedback = ${formatSceneNumber(sceneFiniteNumber(environment.sdfgiBounceFeedback, `environment sdfgiBounceFeedback of ${nodePath}`, 0, 1))}`);
      if (environment.sdfgiCascades !== undefined) {
        if (!Number.isInteger(environment.sdfgiCascades) || (environment.sdfgiCascades as number) < 1 || (environment.sdfgiCascades as number) > 8) throw new Error(`environment sdfgiCascades of ${nodePath} must be an integer between 1 and 8`);
        environmentLines.push(`sdfgi_cascades = ${environment.sdfgiCascades}`);
      }
      if (environment.sdfgiMinCellSize !== undefined) environmentLines.push(`sdfgi_min_cell_size = ${formatSceneNumber(sceneFiniteNumber(environment.sdfgiMinCellSize, `environment sdfgiMinCellSize of ${nodePath}`, 0, 16))}`);
      if (environment.sdfgiCascade0Distance !== undefined) environmentLines.push(`sdfgi_cascade0_distance = ${formatSceneNumber(sceneFiniteNumber(environment.sdfgiCascade0Distance, `environment sdfgiCascade0Distance of ${nodePath}`, 0, 1000))}`);
      if (environment.sdfgiMaxDistance !== undefined) environmentLines.push(`sdfgi_max_distance = ${formatSceneNumber(sceneFiniteNumber(environment.sdfgiMaxDistance, `environment sdfgiMaxDistance of ${nodePath}`, 0, 10000))}`);
      if (environment.sdfgiYScale !== undefined) environmentLines.push(`sdfgi_y_scale = ${formatSceneNumber(sceneFiniteNumber(environment.sdfgiYScale, `environment sdfgiYScale of ${nodePath}`, 0, 16))}`);
      if (environment.sdfgiEnergy !== undefined) environmentLines.push(`sdfgi_energy = ${formatSceneNumber(sceneFiniteNumber(environment.sdfgiEnergy, `environment sdfgiEnergy of ${nodePath}`, 0, 16))}`);
      if (environment.sdfgiNormalBias !== undefined) environmentLines.push(`sdfgi_normal_bias = ${formatSceneNumber(sceneFiniteNumber(environment.sdfgiNormalBias, `environment sdfgiNormalBias of ${nodePath}`, 0, 16))}`);
      if (environment.sdfgiProbeBias !== undefined) environmentLines.push(`sdfgi_probe_bias = ${formatSceneNumber(sceneFiniteNumber(environment.sdfgiProbeBias, `environment sdfgiProbeBias of ${nodePath}`, 0, 16))}`);
      lines.push(`environment = SubResource("${addSubResource('Environment', environmentLines)}")`);
    } else if (node.environment !== undefined) {
      throw new Error(`environment is only supported on WorldEnvironment nodes: ${nodePath}`);
    }

    const nodeHeader = modelId && modelExtension !== '.obj'
      ? `[node name="${name}" parent="${parent}" instance=ExtResource("${modelId}")]`
      : `[node name="${name}" type="${type === 'ImportedModel3D' ? 'MeshInstance3D' : type}" parent="${parent}"]`;
    nodeSections.push(nodeHeader + (lines.length ? '\n' + lines.join('\n') : ''));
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

// Android export preparation. Generates a static Godot 4.7 Android preset and
// project settings through the gated transaction; it never runs Godot, never
// builds an APK/AAB, and never claims export success.
const ANDROID_PACKAGE_PATTERN = /^[a-z][a-z0-9_]*(\.[a-z][a-z0-9_]*)+$/;
const ANDROID_VERSION_NAME_PATTERN = /^[0-9A-Za-z][0-9A-Za-z.+-]{0,31}$/;
const ANDROID_ICON_EXTENSIONS = new Set(['.svg', '.png']);
const ANDROID_PLACEHOLDER_ICON = '<svg xmlns="http://www.w3.org/2000/svg" width="512" height="512" viewBox="0 0 512 512"><rect width="512" height="512" rx="96" fill="#182433"/><circle cx="256" cy="256" r="120" fill="#26c6aa"/></svg>\n';

type AndroidPresetInput = {
  projectId: string;
  displayName: string;
  packageName: string;
  versionName: string;
  versionCode: number;
  extensionsSupport: boolean;
};

function androidPresetBlocks(index: number, input: AndroidPresetInput) {
  const exportPath = `./builds/android/${input.projectId}.apk`;
  const preset = [
    `[preset.${index}]`,
    '',
    'name="Android"',
    'platform="Android"',
    'runnable=true',
    'dedicated_server=false',
    'custom_features=""',
    'export_filter="all_resources"',
    'include_filter=""',
    'exclude_filter=""',
    `export_path=${JSON.stringify(exportPath)}`,
    'encryption_include_filters=""',
    'encryption_exclude_filters=""',
    'encrypt_pck=false',
    'encrypt_directory=false',
    'script_export_mode=2',
  ].join('\n');
  const options = [
    `[preset.${index}.options]`,
    '',
    'custom_template/debug=""',
    'custom_template/release=""',
    `variant/extensions_support=${input.extensionsSupport ? 'true' : 'false'}`,
    'variant/thread_support=false',
    'gradle_build/use_gradle_build=false',
    'gradle_build/export_format=0',
    'architectures/armeabi-v7a=false',
    'architectures/arm64-v8a=true',
    'architectures/x86=false',
    'architectures/x86_64=false',
    `version/code=${input.versionCode}`,
    `version/name=${JSON.stringify(input.versionName)}`,
    `package/unique_name=${JSON.stringify(input.packageName)}`,
    `package/name=${JSON.stringify(input.displayName)}`,
    'package/signed=true',
    'package/app_category=2',
    'package/retain_data_on_uninstall=false',
    'package/exclude_from_recents=false',
    'package/show_in_android_tv=false',
    'package/show_in_app_library=true',
    'package/show_as_launcher_app=false',
    'launcher_icons/main_192x192=""',
    'launcher_icons/adaptive_foreground_432x432=""',
    'launcher_icons/adaptive_background_432x432=""',
    'graphics/opengl_debug=false',
    'screen/immersive_mode=true',
    'screen/support_small=true',
    'screen/support_normal=true',
    'screen/support_large=true',
    'screen/support_xlarge=true',
    'user_data_backup/allow=false',
    'command_line/extra_args=""',
    'permissions/custom_permissions=PackedStringArray()',
  ].join('\n');
  return { preset, options, exportPath };
}

function splitCfgBlocks(text: string): Array<{ header: string | null; text: string }> {
  const blocks: Array<{ header: string | null; text: string }> = [];
  const headerPattern = /^\[([^\]]+)\][^\S\r\n]*$/gm;
  let lastIndex = 0;
  let lastHeader: string | null = null;
  let match: RegExpExecArray | null;
  while ((match = headerPattern.exec(text)) !== null) {
    const blockText = text.slice(lastIndex, match.index);
    if (lastHeader !== null || blockText.trim()) blocks.push({ header: lastHeader, text: blockText });
    lastHeader = match[1];
    lastIndex = match.index;
  }
  const tail = text.slice(lastIndex);
  if (lastHeader !== null || tail.trim()) blocks.push({ header: lastHeader, text: tail });
  return blocks;
}

function cfgValue(blockText: string, key: string): string | null {
  const escaped = key.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const match = blockText.match(new RegExp(`^${escaped}\\s*=\\s*(.+)$`, 'm'));
  if (!match) return null;
  const raw = match[1].trim();
  if (raw.startsWith('"') && raw.endsWith('"') && raw.length >= 2) {
    try { return JSON.parse(raw) as string; } catch { return raw.slice(1, -1); }
  }
  return raw;
}

function upsertAndroidPreset(existingText: string | null, input: AndroidPresetInput) {
  const blocks = existingText ? splitCfgBlocks(existingText) : [];
  let androidIndex: number | null = null;
  let maxIndex = -1;
  for (const block of blocks) {
    const presetMatch = block.header?.match(/^preset\.(\d+)$/);
    if (!presetMatch) continue;
    const index = Number(presetMatch[1]);
    maxIndex = Math.max(maxIndex, index);
    if (cfgValue(block.text, 'platform') === 'Android') androidIndex = index;
  }
  const index = androidIndex ?? maxIndex + 1;
  const generated = androidPresetBlocks(index, input);
  const presetBlock = { header: `preset.${index}`, text: generated.preset };
  const optionsBlock = { header: `preset.${index}.options`, text: generated.options };
  if (androidIndex === null) {
    blocks.push(presetBlock, optionsBlock);
  } else {
    const presetPosition = blocks.findIndex(block => block.header === presetBlock.header);
    blocks[presetPosition] = presetBlock;
    const optionsPosition = blocks.findIndex(block => block.header === optionsBlock.header);
    if (optionsPosition === -1) blocks.splice(presetPosition + 1, 0, optionsBlock);
    else blocks[optionsPosition] = optionsBlock;
  }
  const content = blocks.map(block => block.text.replace(/\s+$/, '')).filter(Boolean).join('\n\n') + '\n';
  return { content, index, exportPath: generated.exportPath };
}

type AndroidPresetSummary = {
  index: number;
  name: string | null;
  packageName: string | null;
  versionCode: number | null;
  versionName: string | null;
  arm64: boolean;
  exportPath: string | null;
  extensionsSupport: boolean;
};

function parseAndroidPresets(text: string): AndroidPresetSummary[] {
  const blocks = splitCfgBlocks(text);
  const summaries: AndroidPresetSummary[] = [];
  for (const block of blocks) {
    const presetMatch = block.header?.match(/^preset\.(\d+)$/);
    if (!presetMatch || cfgValue(block.text, 'platform') !== 'Android') continue;
    const index = Number(presetMatch[1]);
    const options = blocks.find(item => item.header === `preset.${index}.options`);
    const versionCodeRaw = options ? cfgValue(options.text, 'version/code') : null;
    const versionCode = versionCodeRaw !== null && /^\d+$/.test(versionCodeRaw) ? Number(versionCodeRaw) : null;
    summaries.push({
      index,
      name: cfgValue(block.text, 'name'),
      packageName: options ? cfgValue(options.text, 'package/unique_name') : null,
      versionCode,
      versionName: options ? cfgValue(options.text, 'version/name') : null,
      arm64: options ? cfgValue(options.text, 'architectures/arm64-v8a') === 'true' : false,
      exportPath: cfgValue(block.text, 'export_path'),
      extensionsSupport: options ? cfgValue(options.text, 'variant/extensions_support') === 'true' : false,
    });
  }
  return summaries;
}

function setProjectSetting(text: string, section: string, key: string, value: string): string {
  const lines = text.split('\n');
  const assignment = `${key}=${value}`;
  const headerIndex = lines.findIndex(line => line.trim() === `[${section}]`);
  if (headerIndex === -1) {
    const base = text.endsWith('\n') ? text : text + '\n';
    return `${base}\n[${section}]\n\n${assignment}\n`;
  }
  let end = lines.length;
  for (let i = headerIndex + 1; i < lines.length; i++) {
    if (/^\[[^\]]+\]\s*$/.test(lines[i])) { end = i; break; }
  }
  const escaped = key.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const keyPattern = new RegExp(`^${escaped}\\s*=`);
  for (let i = headerIndex + 1; i < end; i++) {
    if (keyPattern.test(lines[i])) {
      lines[i] = assignment;
      return lines.join('\n');
    }
  }
  let insertAt = headerIndex + 1;
  for (let i = headerIndex + 1; i < end; i++) if (lines[i].trim()) insertAt = i + 1;
  lines.splice(insertAt, 0, assignment);
  return lines.join('\n');
}

function projectSettingValue(text: string, section: string, key: string): string | null {
  const blocks = splitCfgBlocks(text);
  const block = blocks.find(item => item.header === section);
  return block ? cfgValue(block.text, key) : null;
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

  if (name === 'motion_godot_build_scene' || name === 'motion_godot_build_scene_3d') {
    const directory = await projectDirectory(workspace, args.id);
    assertProjectId(args.id);
    const gate = godotGate(args, args.id);
    const operationName = name === 'motion_godot_build_scene_3d' ? 'build_scene_3d' : 'build_scene';
    return lockProject(directory, async () => {
      const { result, replayed } = await store.runMutation({
        scope: `godot:${args.id}:${operationName}`,
        gate,
        input: { operation: operationName, args: stripGodotGate(args) },
        currentRevision: () => projectRevision(directory),
        operation: async () => {
          const scene = operationName === 'build_scene_3d' ? buildGodotScene3d(args) : buildGodotScene(args);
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
    // A declared sha256 binds the import to the exact approved bytes:
    // a different file at sourcePath fails hard before any mutation.
    if (args.sha256 !== undefined) {
      if (typeof args.sha256 !== 'string' || !/^[a-f0-9]{64}$/i.test(args.sha256)) {
        throw new Error('Asset sha256 must be 64 hex characters');
      }
      if (args.sha256.toLowerCase() !== inspected.hash.toLowerCase()) {
        throw new Error(
          'Asset sha256 mismatch for ' + path.basename(inspected.path)
          + ': expected ' + args.sha256.toLowerCase() + ', actual ' + inspected.hash.toLowerCase(),
        );
      }
    }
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
            sha256: current.hash,
            note: 'Asset copied and signature/container-checked. Godot generates import metadata when the project is opened in the editor.',
            execution: { planId: gate.planId, taskId: gate.taskId, planRevision: gate.planRevision, projectRevision: revision },
          };
        },
      });
      return replayed ? { ...result, replayed: true } : result;
    });
  }

  if (name === 'motion_godot_apply_template') {
    // The Maker adapter passes projectId; the MCP schema also accepts the
    // canonical Godot id. Either one identifies the project, never both.
    const projectId = typeof args.id === 'string' ? args.id : args.projectId;
    const directory = await projectDirectory(workspace, projectId);
    assertProjectId(projectId);
    const gate = godotGate(args, projectId);
    const template = findGodotTemplate(args.template);
    if (!template) {
      throw new Error('GODOT_TEMPLATE_NOT_FOUND: ' + String(args.template) + ' is not an allowlisted Godot template');
    }
    const targetPath = args.targetPath === undefined
      ? godotTemplateTargetPath(template)
      : cleanRelativePath(args.targetPath);
    if (path.posix.extname(targetPath) !== path.posix.extname(template.file)) {
      throw new Error('Godot template targetPath extension must match the template file type');
    }
    const source = await readGodotTemplate(template);
    return lockProject(directory, async () => {
      const { result, replayed } = await store.runMutation({
        scope: `godot:${projectId}:apply_template`,
        gate,
        input: { operation: 'apply_template', args: { ...stripGodotGate(args), template: template.name, targetPath, sourceHash: source.sha256 } },
        currentRevision: () => projectRevision(directory),
        operation: async () => {
          const current = await readGodotTemplate(template);
          if (current.sha256 !== source.sha256) throw new Error('Godot template changed during install: ' + template.file);
          const existing = await readFile(path.join(directory, ...targetPath.split('/')), 'utf8').catch(() => null);
          if (existing !== null && createHash('sha256').update(existing, 'utf8').digest('hex') !== source.sha256) {
            throw new Error('GODOT_TEMPLATE_TARGET_EXISTS: ' + targetPath + ' already exists with different content; choose another targetPath or edit it with openmotion_godot_write_files');
          }
          const revision = await transact(directory, [{ path: targetPath, content: current.content }], gate.expectedRevision);
          return {
            id: projectId,
            revision,
            template: template.name,
            file: template.file,
            path: targetPath,
            kind: template.kind,
            bytes: Buffer.byteLength(current.content, 'utf8'),
            sha256: source.sha256,
            note: 'Template copied byte-for-byte and recorded in the project inventory. Attach it from a scene with openmotion_godot_build_scene or openmotion_godot_build_scene_3d using this path as a script or shader ExtResource.',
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

  if (name === 'motion_godot_prepare_android_export') {
    const directory = await projectDirectory(workspace, args.id);
    assertProjectId(args.id);
    const gate = godotGate(args, args.id);
    return lockProject(directory, async () => {
      const { result, replayed } = await store.runMutation({
        scope: `godot:${args.id}:prepare_android_export`,
        gate,
        input: { operation: 'prepare_android_export', args: stripGodotGate(args) },
        currentRevision: () => projectRevision(directory),
        operation: async () => {
          if (typeof args.packageName !== 'string' || args.packageName.length > 128 || !ANDROID_PACKAGE_PATTERN.test(args.packageName)) {
            throw new Error('packageName must be a lowercase reverse-domain Android application ID');
          }
          if (typeof args.versionName !== 'string' || !ANDROID_VERSION_NAME_PATTERN.test(args.versionName)) {
            throw new Error('versionName must be a short version label such as 1.0.0');
          }
          if (!Number.isInteger(args.versionCode) || (args.versionCode as number) < 1 || (args.versionCode as number) > 2100000000) {
            throw new Error('versionCode must be an integer between 1 and 2100000000');
          }
          if (args.orientation !== undefined && args.orientation !== 'landscape' && args.orientation !== 'portrait') {
            throw new Error('orientation must be landscape or portrait when supplied');
          }
          await recoverTransactions(directory);
          const projectText = await readFile(path.join(directory, 'project.godot'), 'utf8').catch(() => '');
          if (!projectText || !/^config_version=5$/m.test(projectText)) {
            throw new Error('Android export preparation requires a valid project.godot with config_version=5; run validation and fix the project first');
          }
          const mainSceneMatch = projectText.match(/^run\/main_scene\s*=\s*"res:\/\/([^"]+)"$/m);
          let mainScenePath: string | null = null;
          if (mainSceneMatch) {
            try {
              const sceneTarget = await safeTarget(directory, cleanRelativePath(mainSceneMatch[1]));
              if ((await lstat(sceneTarget)).isFile()) mainScenePath = cleanRelativePath(mainSceneMatch[1]);
            } catch { /* Reported below. */ }
          }
          if (!mainScenePath) {
            throw new Error('Android export preparation requires an existing main scene; run validation and fix the project first');
          }
          const metadata = await jsonFile<any>(path.join(directory, 'project.json'), {});
          const displayName = typeof metadata.displayName === 'string' && metadata.displayName.trim()
            ? metadata.displayName.trim().slice(0, 80) : args.id;

          const changes: GodotChange[] = [];
          let iconPath: string;
          let iconGenerated = false;
          const existingFile = async (relative: string): Promise<boolean> => {
            try {
              const target = await safeTarget(directory, relative);
              return (await lstat(target)).isFile();
            } catch { return false; }
          };
          if (args.iconPath !== undefined) {
            iconPath = cleanRelativePath(args.iconPath);
            if (!ANDROID_ICON_EXTENSIONS.has(path.extname(iconPath).toLowerCase())) {
              throw new Error('iconPath must reference a .svg or .png project icon');
            }
            if (!(await existingFile(iconPath))) throw new Error('Android icon does not exist: ' + iconPath);
            if (path.extname(iconPath).toLowerCase() === '.png') {
              const handle = await openFile(path.join(directory, iconPath), 'r');
              const header = Buffer.alloc(16);
              let bytesRead = 0;
              try {
                ({ bytesRead } = await handle.read(header, 0, header.length, 0));
              } finally {
                await handle.close();
              }
              if (!assetSignatureMatches('png', header.subarray(0, bytesRead))) {
                throw new Error('Android icon file signature does not match its extension: ' + iconPath);
              }
            }
          } else {
            const configuredIcon = projectSettingValue(projectText, 'application', 'config/icon');
            const configuredPath = configuredIcon?.startsWith('res://') ? configuredIcon.slice('res://'.length) : null;
            if (configuredPath && ANDROID_ICON_EXTENSIONS.has(path.extname(configuredPath).toLowerCase()) && await existingFile(configuredPath)) {
              iconPath = configuredPath;
            } else if (await existingFile('icon.svg')) {
              iconPath = 'icon.svg';
            } else {
              iconPath = 'icon.svg';
              iconGenerated = true;
              changes.push({ path: iconPath, content: ANDROID_PLACEHOLDER_ICON });
            }
          }

          const files = await inventory(directory);
          const hasExtension = files.some(file => file.path.endsWith('.gdextension'));
          const existingPresetText = await readFile(path.join(directory, 'export_presets.cfg'), 'utf8').catch(() => null);
          const preset = upsertAndroidPreset(existingPresetText, {
            projectId: args.id as string,
            displayName,
            packageName: args.packageName as string,
            versionName: args.versionName as string,
            versionCode: args.versionCode as number,
            extensionsSupport: hasExtension,
          });
          changes.push({ path: 'export_presets.cfg', content: preset.content });

          let nextProjectText = setProjectSetting(projectText, 'application', 'config/icon', JSON.stringify('res://' + iconPath));
          if (args.orientation !== undefined) {
            nextProjectText = setProjectSetting(nextProjectText, 'display', 'window/handheld/orientation', JSON.stringify(args.orientation));
          }
          if (nextProjectText !== projectText) changes.push({ path: 'project.godot', content: nextProjectText });

          const revision = await transact(directory, changes, gate.expectedRevision);
          const compatibilityRenderer = /renderer\/rendering_method(?:\.mobile)?\s*=\s*"gl_compatibility"/.test(nextProjectText);
          const warnings = [
            'Android export preparation is static: no APK or AAB was built. Open the project in Godot 4.7, confirm the Android preset loads, install matching export templates and the Android SDK/JDK, then export from the editor.',
            'Release signing is not configured: configure a release keystore in the Godot editor before distributing a signed build, and never commit keystores or passwords to the project.',
          ];
          if (iconGenerated) warnings.push('A placeholder icon.svg was generated; replace it with final launcher artwork before distribution.');
          if (hasExtension) warnings.push('A GDExtension is declared: Android export with native extensions requires the Gradle build and Android build template in Godot, and on-device loading remains unverified.');
          if (!compatibilityRenderer) warnings.push('Compatibility renderer is not explicitly configured; test performance on the target Android device.');
          return {
            id: args.id,
            revision,
            presetPath: 'export_presets.cfg',
            presetIndex: preset.index,
            packageName: args.packageName,
            versionName: args.versionName,
            versionCode: args.versionCode,
            orientation: (args.orientation as string | undefined) ?? projectSettingValue(nextProjectText, 'display', 'window/handheld/orientation'),
            icon: { path: iconPath, generated: iconGenerated },
            exportPath: preset.exportPath,
            apkBuilt: false,
            readiness: {
              preset: 'written',
              mainScene: mainScenePath,
              icon: iconGenerated ? 'placeholder-generated' : 'present',
              compatibilityRenderer,
              gdextensionArm64: hasExtension ? 'declared' : 'none',
              exportTemplates: 'unverified',
              androidSdk: 'unverified',
              signing: 'debug-default',
            },
            warnings,
            nextSteps: [
              'Open the project in Godot 4.7 and review Project > Export > Android.',
              'Install Godot 4.7 Android export templates and configure the Android SDK/JDK paths in Editor Settings.',
              'Run openmotion_godot_validate_project, with runtime: true when a Godot binary is configured, before exporting.',
              'Export a debug APK from the editor and test it on an ARM64 Android device.',
            ],
            execution: { planId: gate.planId, taskId: gate.taskId, planRevision: gate.planRevision, projectRevision: revision },
          };
        },
      });
      return replayed ? { ...result, replayed: true } : result;
    });
  }

  if (name === 'motion_godot_export_archive') {
    const directory = await projectDirectory(workspace, args.id);
    assertProjectId(args.id);
    const gate = godotGate(args, args.id);
    return lockProject(directory, async () => {
      const { result, replayed } = await store.runMutation({
        scope: `godot:${args.id}:export_archive`,
        gate,
        input: { operation: 'export_archive', args: stripGodotGate(args) },
        currentRevision: () => projectRevision(directory),
        // A replayed receipt is only valid while its archive file still
        // exists with the recorded size; otherwise re-export (after the
        // usual authorization) instead of returning a dead archiveId.
        replayValid: async (result: any) => {
          if (!result || typeof result.archiveId !== 'string'
            || !/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/.test(result.archiveId)) return false;
          const archivePath = path.join(path.resolve(workspace), 'godot-archives', 'files', result.archiveId + '.zip');
          const info = await lstat(archivePath).catch(() => null);
          return Boolean(info?.isFile() && !info.isSymbolicLink()
            && (typeof result.bytes !== 'number' || info.size === result.bytes));
        },
        operation: async () => {
          await recoverTransactions(directory);
          const files = await revisionFiles(directory);
          const metadataTarget = path.join(directory, 'project.json');
          const metadataInfo = await lstat(metadataTarget).catch(() => null);
          const entries: Array<{ name: string; data: Buffer }> = [];
          let totalBytes = 0;
          const addEntry = async (relative: string, expectedHash?: string) => {
            const data = await readFile(path.join(directory, ...relative.split('/')));
            if (expectedHash && createHash('sha256').update(data).digest('hex') !== expectedHash) {
              throw new Error('PROJECT_REVISION_CONFLICT: project changed during archive export: ' + relative);
            }
            totalBytes += data.length;
            if (entries.length >= GODOT_RUNTIME_MAX_FILES || totalBytes > 256 * 1024 * 1024) {
              throw new Error('GODOT_ARCHIVE_TOO_LARGE: project exceeds the bounded archive limit');
            }
            entries.push({ name: `${args.id}/${relative}`, data });
          };
          for (const file of files) await addEntry(file.path, file.hash);
          if (metadataInfo?.isFile()) await addEntry('project.json');
          entries.sort((a, b) => a.name.localeCompare(b.name));
          if (await projectRevision(directory) !== gate.expectedRevision) {
            throw new Error('PROJECT_REVISION_CONFLICT: project changed during archive export');
          }
          const bytes = zip(entries) as Buffer;
          const archiveRoot = path.join(path.resolve(workspace), 'godot-archives', 'files');
          await mkdir(archiveRoot, { recursive: true, mode: 0o700 });
          const rootInfo = await lstat(archiveRoot);
          if (!rootInfo.isDirectory() || rootInfo.isSymbolicLink()) throw new Error('Godot archive directory is not safe');
          const archiveId = randomUUID();
          const archivePath = path.join(archiveRoot, archiveId + '.zip');
          const temporary = archivePath + '.' + randomUUID() + '.tmp';
          try {
            await writeFile(temporary, bytes, { mode: 0o600, flag: 'wx' });
            await rename(temporary, archivePath);
          } finally {
            await rm(temporary, { force: true });
          }
          const filename = `${args.id}.zip`;
          await atomicJson(path.join(archiveRoot, archiveId + '.json'), { filename, projectId: args.id, revision: gate.expectedRevision });
          return {
            id: args.id,
            revision: gate.expectedRevision,
            archiveId,
            archivePath,
            filename,
            bytes: bytes.length,
            sha256: createHash('sha256').update(bytes).digest('hex'),
            fileCount: entries.length,
            note: 'Archive contains the project files under a top-level project folder; hidden editor cache and transaction directories are excluded. Unzip and import project.godot in Godot 4.7.',
            execution: { planId: gate.planId, taskId: gate.taskId, planRevision: gate.planRevision, projectRevision: gate.expectedRevision },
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
          const hasGdextension = allFiles.some(file => file.path.endsWith('.gdextension'));
          const presetFile = allFiles.find(item => item.path === 'export_presets.cfg');
          const androidPresets = presetFile
            ? parseAndroidPresets(await readFile(path.join(directory, 'export_presets.cfg'), 'utf8'))
            : [];
          for (const preset of androidPresets) {
            if (!preset.packageName || preset.packageName.length > 128 || !ANDROID_PACKAGE_PATTERN.test(preset.packageName)) {
              errors.push(`Android export preset ${preset.index} has a missing or invalid package/unique_name`);
            }
            if (preset.versionCode === null || preset.versionCode < 1) {
              errors.push(`Android export preset ${preset.index} has a missing or invalid version/code`);
            }
            if (!preset.versionName) {
              errors.push(`Android export preset ${preset.index} has a missing version/name`);
            }
            if (!preset.arm64) {
              warnings.push(`Android export preset ${preset.index} does not enable architectures/arm64-v8a; OpenGame Android delivery targets ARM64 devices.`);
            }
            if (!preset.exportPath || !/\.(apk|aab)$/i.test(preset.exportPath)) {
              warnings.push(`Android export preset ${preset.index} export_path does not end in .apk or .aab.`);
            }
            if (hasGdextension && !preset.extensionsSupport) {
              warnings.push(`Android export preset ${preset.index} does not enable variant/extensions_support while a GDExtension is declared; native extension export also requires the Gradle build and Android build template in Godot.`);
            }
          }
          if (androidPresets.length) {
            const iconSetting = projectSettingValue(projectText, 'application', 'config/icon');
            const iconRelative = iconSetting?.startsWith('res://') ? iconSetting.slice('res://'.length) : null;
            let iconPresent = false;
            if (iconRelative) {
              try {
                const iconTarget = await safeTarget(directory, cleanRelativePath(iconRelative));
                iconPresent = (await lstat(iconTarget)).isFile();
              } catch { /* Reported below. */ }
            }
            if (!iconPresent) {
              warnings.push('Android export preset is present but the project icon (application/config/icon) is missing; set an icon before exporting.');
            }
            warnings.push('Android preset checks are static: export templates, SDK/JDK setup, signing, APK export, and on-device behavior remain unverified.');
          }
          const android = { presetPresent: Boolean(presetFile), presets: androidPresets };
          for (const file of allFiles) {
            const kind = ASSET_KINDS[path.extname(file.path).toLowerCase()];
            if (kind === 'glb' || kind === 'gltf' || kind === 'obj') {
              try {
                if (kind === 'glb') await inspectGlbContainer(path.join(directory, file.path), file.size);
                else if (kind === 'gltf') await inspectGltfDocument(path.join(directory, file.path), file.size);
                else await inspectObjMesh(path.join(directory, file.path), file.size);
              } catch (error) {
                errors.push((error as Error).message + ' (' + file.path + ')');
              }
            } else if (kind && !assetSignatureMatches(kind, await readAssetRange(path.join(directory, file.path), 16))) {
              errors.push('Asset file signature does not match its extension: ' + file.path);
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
          return { id: args.id, revision, ok: errors.length === 0, errors, warnings, fileCount: allFiles.length, android, runtime, execution: { planId: gate.planId, taskId: gate.taskId, planRevision: gate.planRevision, projectRevision: revision } };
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
            android: {
              presetPresent: result.android.presetPresent,
              presetCount: result.android.presets.length,
              packages: result.android.presets.map(preset => preset.packageName),
            },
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
