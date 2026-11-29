import { createHash, randomUUID } from 'node:crypto';
import { copyFile, lstat, mkdir, open as openFile, readFile, readdir, realpath, rename, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { atomicJson, cloneFile, fileHash, jsonFile } from './phase1-versions.ts';
import { GameExecutionStore } from './gateway/game-execution.ts';

const MAX_FILE_BYTES = 8 * 1024 * 1024;
const MAX_BATCH_BYTES = 8 * 1024 * 1024;
const MAX_INVENTORY_FILES = 500;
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
            else {
              const sceneText = await readFile(sceneTarget, 'utf8');
              const resourcePaths = [...sceneText.matchAll(/(?:path|source_file)\s*=\s*"res:\/\/([^"]+)"/g)].map(match => match[1]);
              for (const reference of resourcePaths) {
                try {
                  const target = await safeTarget(directory, cleanRelativePath(reference));
                  const info = await lstat(target);
                  if (!info.isFile()) errors.push('Scene resource is not a file: ' + reference);
                } catch { errors.push('Missing or unsafe scene resource: ' + reference); }
              }
            }
          }
          const allFiles = await inventory(directory);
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
          if (!/renderer\/rendering_method(?:\.mobile)?\s*=\s*"gl_compatibility"/.test(projectText)) {
            warnings.push('Compatibility renderer is not explicitly configured; test performance on the target Android device.');
          }
          warnings.push('Static validation only: open the project in Godot 4.7 to check engine parsing and runtime behavior.');
          const revision = await projectRevision(directory);
          return { id: args.id, revision, ok: errors.length === 0, errors, warnings, fileCount: allFiles.length, execution: { planId: gate.planId, taskId: gate.taskId, planRevision: gate.planRevision, projectRevision: revision } };
        },
      });
      if (!replayed) {
        await store.recordEvidenceAndComplete({
          gate,
          projectRevision: result.revision,
          kind: 'godot-validation',
          passed: Boolean(result.ok),
          diagnostics: result.errors,
          warnings: result.warnings,
          details: { fileCount: result.fileCount, errors: result.errors.length, warnings: result.warnings.length },
        });
      }
      return replayed ? { ...result, replayed: true } : result;
    });
  }

  throw new Error('Unknown Godot tool: ' + name);
}
