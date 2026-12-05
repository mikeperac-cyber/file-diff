import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import type {
  AppSettingsData,
  DiffResult,
  FileChange,
  FileDiffDocument,
  FileEntry,
  NoteItem,
  QuickViewResult,
  ScanManifest,
  SnapshotSummary,
  WorkspaceFolderEntry,
} from '../types/filediff.ts';
import { DiffEngine, type BlobReader } from './diffEngine.ts';
import { combineIgnorePatterns, GlobMatcher } from './ignoreRules.ts';
import { decodeTextBuffer, looksBinary } from './textDecoder.ts';

export const WORKSPACE_ROOT = path.resolve(process.cwd(), 'workspace');
export const DATA_ROOT = path.resolve(process.cwd(), '.filediff-data');

const PROJECTS_ROOT = path.join(DATA_ROOT, 'projects');
const SETTINGS_FILE = path.join(DATA_ROOT, 'settings.json');
const NOTES_FILE = path.join(DATA_ROOT, 'notes.json');

const QUICK_VIEW_MAX_BYTES = 64 * 1024;
const QUICK_VIEW_MAX_LINES = 200;

function ensureDir(dir: string): void {
  fs.mkdirSync(dir, { recursive: true });
}

function writeJsonAtomic(filePath: string, data: unknown): void {
  ensureDir(path.dirname(filePath));
  const tmp = `${filePath}.${process.pid}.${Date.now()}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(data, null, 2), 'utf8');
  fs.renameSync(tmp, filePath);
}

function readJsonSafe<T>(filePath: string): T | null {
  try {
    if (!fs.existsSync(filePath)) return null;
    return JSON.parse(fs.readFileSync(filePath, 'utf8')) as T;
  } catch {
    return null;
  }
}

export function normalizeRelativePath(rel: string): string {
  return rel
    .replace(/\\/g, '/')
    .replace(/^\/+/, '')
    .split('/')
    .filter((seg) => seg.length > 0 && seg !== '.')
    .join('/');
}

export function resolveSafeFolder(inputPath: string): string {
  ensureDir(WORKSPACE_ROOT);
  const trimmed = (inputPath || '').trim().replace(/^["']|["']$/g, '');
  if (!trimmed) {
    throw new Error('Folder path is empty.');
  }

  let candidate: string;
  if (path.isAbsolute(trimmed)) {
    candidate = path.resolve(trimmed);
  } else {
    const cleanRel = trimmed.replace(/^workspace[\\/]/i, '');
    candidate = path.resolve(WORKSPACE_ROOT, cleanRel);
  }

  const rel = path.relative(WORKSPACE_ROOT, candidate);
  if (rel.startsWith('..') || path.isAbsolute(rel)) {
    throw new Error(`Access is scoped to the workspace directory (${WORKSPACE_ROOT}).`);
  }

  const relData = path.relative(DATA_ROOT, candidate);
  if (!relData.startsWith('..') && !path.isAbsolute(relData)) {
    throw new Error('FileDiff refuses to watch its own snapshot data directory.');
  }

  return candidate;
}

export function resolveSafeSubpath(rootFolder: string, relativePath: string): string {
  const safeRoot = resolveSafeFolder(rootFolder);
  const norm = normalizeRelativePath(relativePath);
  if (!norm) {
    throw new Error('Path is empty.');
  }
  const full = path.resolve(safeRoot, norm);
  const rel = path.relative(safeRoot, full);
  if (rel.startsWith('..') || path.isAbsolute(rel)) {
    throw new Error(`Refusing to escape watched folder: ${relativePath}`);
  }
  return full;
}

export function projectKeyForFolder(folderPath: string): string {
  const norm = path.resolve(folderPath).toLowerCase();
  return crypto.createHash('sha256').update(norm).digest('hex').slice(0, 16);
}

export class BrotliBlobStore implements BlobReader {
  private readonly blobsDir: string;
  private readonly liveMemoryBlobs: Map<string, Uint8Array>;

  constructor(projectDir: string, liveMemoryBlobs?: Map<string, Uint8Array>) {
    this.blobsDir = path.join(projectDir, 'blobs');
    this.liveMemoryBlobs = liveMemoryBlobs ?? new Map();
  }

  private blobPath(hash: string): string {
    const clean = hash.toLowerCase();
    return path.join(this.blobsDir, clean.slice(0, 2), clean.slice(2, 4), `${clean}.br`);
  }

  put(hash: string, bytes: Uint8Array, persistToDisk: boolean): void {
    if (!persistToDisk) {
      this.liveMemoryBlobs.set(hash.toLowerCase(), bytes);
      return;
    }

    const target = this.blobPath(hash);
    if (fs.existsSync(target)) return;
    ensureDir(path.dirname(target));
    const compressed = zlib.brotliCompressSync(bytes, {
      params: { [zlib.constants.BROTLI_PARAM_QUALITY]: 4 },
    });
    fs.writeFileSync(target, compressed);
  }

  tryRead(hash: string | null | undefined): Uint8Array | null {
    if (!hash) return null;
    const clean = hash.toLowerCase();
    const mem = this.liveMemoryBlobs.get(clean);
    if (mem) return mem;

    const target = this.blobPath(clean);
    if (!fs.existsSync(target)) return null;
    try {
      const compressed = fs.readFileSync(target);
      return zlib.brotliDecompressSync(compressed);
    } catch {
      return null;
    }
  }

  pruneExcept(referencedHashes: Set<string>): { removedFiles: number; reclaimedBytes: number } {
    let removedFiles = 0;
    let reclaimedBytes = 0;
    if (!fs.existsSync(this.blobsDir)) return { removedFiles, reclaimedBytes };

    const walk = (dir: string) => {
      for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
        const full = path.join(dir, entry.name);
        if (entry.isDirectory()) {
          walk(full);
          if (fs.readdirSync(full).length === 0) {
            fs.rmdirSync(full);
          }
        } else if (entry.name.endsWith('.br')) {
          const hash = entry.name.slice(0, -3).toLowerCase();
          if (!referencedHashes.has(hash)) {
            const stat = fs.statSync(full);
            fs.unlinkSync(full);
            removedFiles++;
            reclaimedBytes += stat.size;
          }
        }
      }
    };

    walk(this.blobsDir);
    return { removedFiles, reclaimedBytes };
  }
}

interface ProjectLiveState {
  manifest: ScanManifest;
  blobs: Map<string, Uint8Array>;
}

const liveCache = new Map<string, ProjectLiveState>();

export function defaultSettings(): AppSettingsData {
  const demoFolder = path.join(WORKSPACE_ROOT, 'FileDiffDemo');
  const secondFolder = path.join(WORKSPACE_ROOT, 'BackupPanel');
  return {
    appTheme: 'Dark',
    lastRootPath: demoFolder,
    secondPanelPath: secondFolder,
    recentFolders: [demoFolder, path.join(WORKSPACE_ROOT, 'SampleSite')],
    favoriteRootPaths: [demoFolder],
    captureContent: true,
    includeHiddenFiles: false,
    contextLines: 3,
    keepSnapshots: 30,
    maxContentMegabytes: 5,
    extraIgnorePatterns: [],
  };
}

export function loadSettings(): AppSettingsData {
  const defaults = defaultSettings();
  const saved = readJsonSafe<Partial<AppSettingsData>>(SETTINGS_FILE);
  if (!saved) return defaults;
  return {
    ...defaults,
    ...saved,
    appTheme: saved.appTheme === 'Light' ? 'Light' : 'Dark',
    recentFolders: Array.isArray(saved.recentFolders) ? saved.recentFolders : defaults.recentFolders,
    favoriteRootPaths: Array.isArray(saved.favoriteRootPaths)
      ? saved.favoriteRootPaths
      : defaults.favoriteRootPaths,
    extraIgnorePatterns: Array.isArray(saved.extraIgnorePatterns) ? saved.extraIgnorePatterns : [],
  };
}

export function saveSettings(patch: Partial<AppSettingsData>): AppSettingsData {
  const current = loadSettings();
  const next: AppSettingsData = {
    ...current,
    ...patch,
    contextLines: Math.max(0, Math.min(20, Number(patch.contextLines ?? current.contextLines) || 3)),
    keepSnapshots: Math.max(1, Math.min(200, Number(patch.keepSnapshots ?? current.keepSnapshots) || 30)),
    maxContentMegabytes: Math.max(
      1,
      Math.min(50, Number(patch.maxContentMegabytes ?? current.maxContentMegabytes) || 5)
    ),
  };
  writeJsonAtomic(SETTINGS_FILE, next);
  return next;
}

export function loadNotes(): NoteItem[] {
  const notes = readJsonSafe<NoteItem[]>(NOTES_FILE) ?? [];
  return sortNotes(notes);
}

export function sortNotes(notes: NoteItem[]): NoteItem[] {
  return [...notes].sort((a, b) => {
    if (a.isDone !== b.isDone) return a.isDone ? 1 : -1;
    const aHasDue = Boolean(a.dueLocal);
    const bHasDue = Boolean(b.dueLocal);
    if (aHasDue !== bHasDue) return aHasDue ? -1 : 1;
    if (a.dueLocal && b.dueLocal && a.dueLocal !== b.dueLocal) {
      return a.dueLocal.localeCompare(b.dueLocal);
    }
    return b.createdAtUtc.localeCompare(a.createdAtUtc);
  });
}

export function addNote(text: string, dueLocal: string | null): NoteItem[] {
  const trimmed = text.trim();
  if (!trimmed) throw new Error('Note text is empty.');
  const notes = readJsonSafe<NoteItem[]>(NOTES_FILE) ?? [];
  notes.unshift({
    id: crypto.randomUUID(),
    text: trimmed,
    isDone: false,
    dueLocal: dueLocal && /^\d{4}-\d{2}-\d{2}$/.test(dueLocal) ? dueLocal : null,
    createdAtUtc: new Date().toISOString(),
  });
  writeJsonAtomic(NOTES_FILE, notes);
  return sortNotes(notes);
}

export function toggleNote(id: string): NoteItem[] {
  const notes = readJsonSafe<NoteItem[]>(NOTES_FILE) ?? [];
  const item = notes.find((n) => n.id === id);
  if (item) {
    item.isDone = !item.isDone;
    writeJsonAtomic(NOTES_FILE, notes);
  }
  return sortNotes(notes);
}

export function deleteNote(id: string): NoteItem[] {
  const notes = (readJsonSafe<NoteItem[]>(NOTES_FILE) ?? []).filter((n) => n.id !== id);
  writeJsonAtomic(NOTES_FILE, notes);
  return sortNotes(notes);
}

export function clearDoneNotes(): NoteItem[] {
  const notes = (readJsonSafe<NoteItem[]>(NOTES_FILE) ?? []).filter((n) => !n.isDone);
  writeJsonAtomic(NOTES_FILE, notes);
  return sortNotes(notes);
}

function projectDirFor(folderPath: string): string {
  const key = projectKeyForFolder(folderPath);
  return path.join(PROJECTS_ROOT, key);
}

function indexPathFor(projectDir: string): string {
  return path.join(projectDir, 'index.json');
}

function manifestPathFor(projectDir: string, snapshotId: string): string {
  return path.join(projectDir, 'snapshots', snapshotId, 'manifest.json');
}

export function listSnapshots(folderPath: string): {
  snapshots: SnapshotSummary[];
  storageBytes: number;
  hasLive: boolean;
} {
  const safeFolder = resolveSafeFolder(folderPath);
  const projectDir = projectDirFor(safeFolder);
  const key = projectKeyForFolder(safeFolder);
  const saved = readJsonSafe<SnapshotSummary[]>(indexPathFor(projectDir)) ?? [];
  const live = liveCache.get(key);

  const snapshots: SnapshotSummary[] = [];
  if (live) {
    snapshots.push({
      snapshotId: 'live',
      createdAtUtc: live.manifest.createdAtUtc,
      durationMs: live.manifest.durationMs,
      fileCount: live.manifest.fileCount,
      totalBytes: live.manifest.totalBytes,
      capturedBytes: live.manifest.capturedBytes,
      isLive: true,
    });
  }
  snapshots.push(...saved);

  return {
    snapshots,
    storageBytes: computeDirectorySize(projectDir),
    hasLive: Boolean(live),
  };
}

function computeDirectorySize(dir: string): number {
  if (!fs.existsSync(dir)) return 0;
  let total = 0;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) total += computeDirectorySize(full);
    else total += fs.statSync(full).size;
  }
  return total;
}

export function loadManifest(folderPath: string, snapshotId: string | null): ScanManifest | null {
  if (!snapshotId) return null;
  const safeFolder = resolveSafeFolder(folderPath);
  const key = projectKeyForFolder(safeFolder);
  if (snapshotId === 'live') {
    return liveCache.get(key)?.manifest ?? null;
  }
  const projectDir = projectDirFor(safeFolder);
  return readJsonSafe<ScanManifest>(manifestPathFor(projectDir, snapshotId));
}

export function getBlobStore(folderPath: string): BrotliBlobStore {
  const safeFolder = resolveSafeFolder(folderPath);
  const projectDir = projectDirFor(safeFolder);
  const key = projectKeyForFolder(safeFolder);
  return new BrotliBlobStore(projectDir, liveCache.get(key)?.blobs);
}

export function scanAndCapture(
  folderPath: string,
  save: boolean,
  settings: AppSettingsData
): {
  manifest: ScanManifest;
  snapshots: SnapshotSummary[];
  storageBytes: number;
} {
  const safeFolder = resolveSafeFolder(folderPath);
  if (!fs.existsSync(safeFolder) || !fs.statSync(safeFolder).isDirectory()) {
    throw new Error(`Folder does not exist: ${safeFolder}`);
  }

  const startedAt = Date.now();
  const projectDir = projectDirFor(safeFolder);
  const key = projectKeyForFolder(safeFolder);
  const savedIndex = readJsonSafe<SnapshotSummary[]>(indexPathFor(projectDir)) ?? [];
  const latestSaved = savedIndex.length > 0 ? loadManifest(safeFolder, savedIndex[0].snapshotId) : null;

  const previousByPath = new Map<string, FileEntry>();
  for (const entry of latestSaved?.entries ?? []) {
    previousByPath.set(entry.relativePath.toLowerCase(), entry);
  }

  const liveMemBlobs = new Map<string, Uint8Array>();
  const blobs = new BrotliBlobStore(projectDir, liveMemBlobs);
  const matcher = new GlobMatcher(combineIgnorePatterns(settings.extraIgnorePatterns));
  const maxCaptureBytes = settings.maxContentMegabytes * 1024 * 1024;

  const entries: FileEntry[] = [];
  let totalBytes = 0;
  let capturedBytes = 0;

  const walk = (currentDir: string, relPrefix: string) => {
    const dirEntries = fs.readdirSync(currentDir, { withFileTypes: true });
    for (const dirent of dirEntries) {
      if (!settings.includeHiddenFiles && dirent.name.startsWith('.')) {
        continue;
      }
      const relPath = relPrefix ? `${relPrefix}/${dirent.name}` : dirent.name;
      if (matcher.isIgnored(relPath, dirent.isDirectory())) {
        continue;
      }

      const full = path.join(currentDir, dirent.name);
      if (dirent.isDirectory()) {
        walk(full, relPath);
      } else if (dirent.isFile()) {
        const stat = fs.statSync(full);
        const mtimeIso = stat.mtime.toISOString();
        totalBytes += stat.size;

        const prev = previousByPath.get(relPath.toLowerCase());
        // Fast path: unchanged size + mtime reuses hash without reading file bytes
        if (
          prev &&
          prev.size === stat.size &&
          prev.lastWriteTimeUtc === mtimeIso &&
          prev.hash.length > 0 &&
          (!settings.captureContent || prev.isBinary || prev.size > maxCaptureBytes || blobs.tryRead(prev.hash) !== null)
        ) {
          entries.push({ ...prev });
          if (prev.contentCaptured) capturedBytes += stat.size;
          continue;
        }

        const buf = fs.readFileSync(full);
        const hash = crypto.createHash('sha256').update(buf).digest('hex');
        const isBinary = looksBinary(buf.subarray(0, Math.min(buf.length, 8000)));
        const shouldCapture = settings.captureContent && !isBinary && buf.length <= maxCaptureBytes;

        if (shouldCapture) {
          blobs.put(hash, buf, save);
          capturedBytes += buf.length;
        }

        entries.push({
          relativePath: relPath,
          size: stat.size,
          lastWriteTimeUtc: mtimeIso,
          hash,
          isBinary,
          contentCaptured: shouldCapture,
        });
      }
    }
  };

  walk(safeFolder, '');
  entries.sort((a, b) => a.relativePath.localeCompare(b.relativePath, undefined, { sensitivity: 'base' }));

  const durationMs = Math.max(1, Date.now() - startedAt);
  const nowIso = new Date().toISOString();
  const snapshotId = save ? `${nowIso.replace(/[-:.TZ]/g, '').slice(0, 14)}-${crypto.randomBytes(3).toString('hex')}` : 'live';

  const manifest: ScanManifest = {
    snapshotId,
    createdAtUtc: nowIso,
    rootPath: safeFolder,
    durationMs,
    fileCount: entries.length,
    totalBytes,
    capturedBytes,
    entries,
  };

  if (save) {
    ensureDir(projectDir);
    writeJsonAtomic(path.join(projectDir, 'project.json'), {
      rootPath: safeFolder,
      projectKey: key,
      updatedAtUtc: nowIso,
    });
    writeJsonAtomic(manifestPathFor(projectDir, snapshotId), manifest);

    const summary: SnapshotSummary = {
      snapshotId,
      createdAtUtc: nowIso,
      durationMs,
      fileCount: manifest.fileCount,
      totalBytes: manifest.totalBytes,
      capturedBytes: manifest.capturedBytes,
    };

    const nextIndex = [summary, ...savedIndex];
    while (nextIndex.length > settings.keepSnapshots) {
      const removed = nextIndex.pop()!;
      const snapDir = path.join(projectDir, 'snapshots', removed.snapshotId);
      if (fs.existsSync(snapDir)) {
        fs.rmSync(snapDir, { recursive: true, force: true });
      }
    }

    writeJsonAtomic(indexPathFor(projectDir), nextIndex);
    liveCache.delete(key);

    // Track in recent folders
    const recents = [
      safeFolder,
      ...settings.recentFolders.filter((r) => r.toLowerCase() !== safeFolder.toLowerCase()),
    ].slice(0, 10);
    saveSettings({ lastRootPath: safeFolder, recentFolders: recents });
  } else {
    liveCache.set(key, { manifest, blobs: liveMemBlobs });
  }

  const listed = listSnapshots(safeFolder);
  return {
    manifest,
    snapshots: listed.snapshots,
    storageBytes: listed.storageBytes,
  };
}

export function deleteSavedSnapshot(folderPath: string, snapshotId: string): {
  snapshots: SnapshotSummary[];
  storageBytes: number;
} {
  const safeFolder = resolveSafeFolder(folderPath);
  const projectDir = projectDirFor(safeFolder);
  const savedIndex = readJsonSafe<SnapshotSummary[]>(indexPathFor(projectDir)) ?? [];
  const nextIndex = savedIndex.filter((s) => s.snapshotId !== snapshotId);
  writeJsonAtomic(indexPathFor(projectDir), nextIndex);

  const snapDir = path.join(projectDir, 'snapshots', snapshotId);
  if (fs.existsSync(snapDir)) {
    fs.rmSync(snapDir, { recursive: true, force: true });
  }

  const listed = listSnapshots(safeFolder);
  return { snapshots: listed.snapshots, storageBytes: listed.storageBytes };
}

export function cleanupProjectData(folderPath: string): {
  removedFiles: number;
  reclaimedBytes: number;
  storageBytes: number;
} {
  const safeFolder = resolveSafeFolder(folderPath);
  const projectDir = projectDirFor(safeFolder);
  const savedIndex = readJsonSafe<SnapshotSummary[]>(indexPathFor(projectDir)) ?? [];
  const referenced = new Set<string>();

  for (const snap of savedIndex) {
    const manifest = loadManifest(safeFolder, snap.snapshotId);
    for (const e of manifest?.entries ?? []) {
      if (e.hash) referenced.add(e.hash.toLowerCase());
    }
  }

  const blobs = getBlobStore(safeFolder);
  const { removedFiles, reclaimedBytes } = blobs.pruneExcept(referenced);
  return {
    removedFiles,
    reclaimedBytes,
    storageBytes: computeDirectorySize(projectDir),
  };
}

export function compareSnapshots(
  folderPath: string,
  baselineId: string | null,
  targetId: string | null,
  contextLines = 3
): DiffResult {
  const safeFolder = resolveSafeFolder(folderPath);
  const baseline = loadManifest(safeFolder, baselineId);
  const target = loadManifest(safeFolder, targetId);
  const engine = new DiffEngine(getBlobStore(safeFolder));
  return engine.compare(baseline, target, {
    contextLines,
    detectMoves: true,
    computeLineStats: true,
    lineStatsLimit: 300,
  });
}

export function buildFileDiffDocument(
  folderPath: string,
  change: FileChange,
  contextLines = 3
): FileDiffDocument {
  const engine = new DiffEngine(getBlobStore(folderPath));
  return engine.buildFileDiff(change, contextLines);
}

export function listWorkspaceFolders(): WorkspaceFolderEntry[] {
  ensureDir(WORKSPACE_ROOT);
  const results: WorkspaceFolderEntry[] = [];

  for (const entry of fs.readdirSync(WORKSPACE_ROOT, { withFileTypes: true })) {
    if (!entry.isDirectory() || entry.name.startsWith('.')) continue;
    const full = path.join(WORKSPACE_ROOT, entry.name);
    results.push({
      name: entry.name,
      path: full,
      fileCount: countFiles(full),
    });
  }

  return results.sort((a, b) => a.name.localeCompare(b.name));
}

function countFiles(dir: string): number {
  let count = 0;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (entry.name.startsWith('.')) continue;
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) count += countFiles(full);
    else if (entry.isFile()) count++;
  }
  return count;
}

export function listFolderDiskFiles(folderPath: string): Array<{ relativePath: string; size: number; isDirectory: boolean }> {
  const safeFolder = resolveSafeFolder(folderPath);
  if (!fs.existsSync(safeFolder)) return [];
  const items: Array<{ relativePath: string; size: number; isDirectory: boolean }> = [];

  const walk = (dir: string, prefix: string) => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      if (entry.name.startsWith('.')) continue;
      const rel = prefix ? `${prefix}/${entry.name}` : entry.name;
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        items.push({ relativePath: rel, size: 0, isDirectory: true });
        walk(full, rel);
      } else if (entry.isFile()) {
        items.push({ relativePath: rel, size: fs.statSync(full).size, isDirectory: false });
      }
    }
  };
  walk(safeFolder, '');
  return items.sort((a, b) => a.relativePath.localeCompare(b.relativePath));
}

export function quickViewFile(folderPath: string, relativePath: string): QuickViewResult {
  try {
    const full = resolveSafeSubpath(folderPath, relativePath);
    if (!fs.existsSync(full)) {
      return { exists: false, isDirectory: false, isText: false, previewText: '', size: 0, truncated: false, encodingName: null };
    }

    const stat = fs.statSync(full);
    if (stat.isDirectory()) {
      const names = fs.readdirSync(full).sort((a, b) => a.localeCompare(b));
      const truncated = names.length > QUICK_VIEW_MAX_LINES;
      return {
        exists: true,
        isDirectory: true,
        isText: true,
        previewText: names.slice(0, QUICK_VIEW_MAX_LINES).join('\n'),
        size: 0,
        truncated,
        encodingName: null,
      };
    }

    const toRead = Math.min(stat.size, QUICK_VIEW_MAX_BYTES + 8192);
    const fd = fs.openSync(full, 'r');
    const buf = Buffer.alloc(toRead);
    const read = fs.readSync(fd, buf, 0, toRead, 0);
    fs.closeSync(fd);

    const slice = buf.subarray(0, read);
    if (read > 0 && looksBinary(slice.subarray(0, Math.min(read, 8000)))) {
      return {
        exists: true,
        isDirectory: false,
        isText: false,
        previewText: 'Binary file — no preview.',
        size: stat.size,
        truncated: true,
        encodingName: null,
      };
    }

    const decoded = decodeTextBuffer(slice);
    const truncated = stat.size > QUICK_VIEW_MAX_BYTES || decoded.lines.length > QUICK_VIEW_MAX_LINES;
    return {
      exists: true,
      isDirectory: false,
      isText: true,
      previewText: decoded.lines.slice(0, QUICK_VIEW_MAX_LINES).join('\n'),
      size: stat.size,
      truncated,
      encodingName: decoded.encodingName,
    };
  } catch {
    return { exists: false, isDirectory: false, isText: false, previewText: '', size: 0, truncated: false, encodingName: null };
  }
}

export function commanderReadFile(folderPath: string, relativePath: string): { content: string; exists: boolean; isBinary: boolean } {
  const full = resolveSafeSubpath(folderPath, relativePath);
  if (!fs.existsSync(full) || !fs.statSync(full).isFile()) {
    return { content: '', exists: false, isBinary: false };
  }
  const buf = fs.readFileSync(full);
  if (looksBinary(buf.subarray(0, Math.min(buf.length, 8000)))) {
    return { content: '', exists: true, isBinary: true };
  }
  return { content: decodeTextBuffer(buf).text, exists: true, isBinary: false };
}

export function commanderWriteFile(folderPath: string, relativePath: string, content: string): { ok: boolean; message: string } {
  const full = resolveSafeSubpath(folderPath, relativePath);
  ensureDir(path.dirname(full));
  fs.writeFileSync(full, content, 'utf8');
  return { ok: true, message: `Saved ${relativePath}` };
}

export function commanderCopy(folderPath: string, relativePath: string, destinationFolder: string): { ok: boolean; message: string } {
  const src = resolveSafeSubpath(folderPath, relativePath);
  if (!fs.existsSync(src) || !fs.statSync(src).isFile()) {
    return { ok: false, message: `Source not found: ${relativePath}` };
  }
  const destDir = resolveSafeFolder(destinationFolder);
  ensureDir(destDir);
  const dest = path.join(destDir, path.basename(src));
  fs.copyFileSync(src, dest);
  return { ok: true, message: `Copied ${relativePath} to ${dest}` };
}

export function commanderMove(folderPath: string, relativePath: string, destinationFolder: string): { ok: boolean; message: string } {
  const src = resolveSafeSubpath(folderPath, relativePath);
  if (!fs.existsSync(src)) {
    return { ok: false, message: `Source not found: ${relativePath}` };
  }
  const destDir = resolveSafeFolder(destinationFolder);
  ensureDir(destDir);
  const dest = path.join(destDir, path.basename(src));
  fs.renameSync(src, dest);
  return { ok: true, message: `Moved ${relativePath} to ${dest}` };
}

export function commanderRename(folderPath: string, relativePath: string, newName: string): { ok: boolean; message: string } {
  const src = resolveSafeSubpath(folderPath, relativePath);
  if (!fs.existsSync(src)) {
    return { ok: false, message: `Not found: ${relativePath}` };
  }
  const cleanName = newName.trim();
  if (!cleanName) return { ok: false, message: 'New name is empty.' };

  let dest: string;
  if (cleanName.includes('/') || cleanName.includes('\\')) {
    dest = resolveSafeSubpath(folderPath, cleanName);
  } else {
    dest = path.resolve(path.dirname(src), cleanName);
    const safeRoot = resolveSafeFolder(folderPath);
    const rel = path.relative(safeRoot, dest);
    if (rel.startsWith('..') || path.isAbsolute(rel)) {
      return { ok: false, message: 'Refusing to escape watched folder.' };
    }
  }
  ensureDir(path.dirname(dest));
  fs.renameSync(src, dest);
  return { ok: true, message: `Renamed to ${cleanName}` };
}

export function commanderMkdir(folderPath: string, relativePath: string): { ok: boolean; message: string } {
  const full = resolveSafeSubpath(folderPath, relativePath);
  ensureDir(full);
  return { ok: true, message: `Created ${relativePath}` };
}

export function commanderDelete(folderPath: string, relativePath: string, recursive: boolean): { ok: boolean; message: string } {
  const full = resolveSafeSubpath(folderPath, relativePath);
  if (!fs.existsSync(full)) {
    return { ok: false, message: `Not found: ${relativePath}` };
  }
  const stat = fs.statSync(full);
  if (stat.isDirectory()) {
    const children = fs.readdirSync(full);
    if (children.length > 0 && !recursive) {
      return { ok: false, message: 'Folder is not empty (use recursive delete).' };
    }
    fs.rmSync(full, { recursive: true, force: true });
    return { ok: true, message: `Deleted folder ${relativePath}` };
  }
  fs.unlinkSync(full);
  return { ok: true, message: `Deleted ${relativePath}` };
}

export function uploadFolderFiles(
  folderName: string,
  files: Array<{ relativePath: string; contentBase64: string }>
): { folderPath: string; count: number } {
  const safeName = folderName.trim().replace(/[^a-zA-Z0-9._ -]/g, '_') || 'UploadedFolder';
  const targetDir = resolveSafeFolder(path.join(WORKSPACE_ROOT, safeName));
  ensureDir(targetDir);

  let count = 0;
  for (const file of files) {
    const full = resolveSafeSubpath(targetDir, file.relativePath);
    ensureDir(path.dirname(full));
    fs.writeFileSync(full, Buffer.from(file.contentBase64, 'base64'));
    count++;
  }
  return { folderPath: targetDir, count };
}

export function ensureDemoWorkspaceSeeded(): void {
  ensureDir(WORKSPACE_ROOT);
  ensureDir(DATA_ROOT);

  const demoDir = path.join(WORKSPACE_ROOT, 'FileDiffDemo');
  const backupDir = path.join(WORKSPACE_ROOT, 'BackupPanel');
  const sampleSiteDir = path.join(WORKSPACE_ROOT, 'SampleSite');

  ensureDir(backupDir);

  if (!fs.existsSync(sampleSiteDir)) {
    ensureDir(path.join(sampleSiteDir, 'styles'));
    fs.writeFileSync(
      path.join(sampleSiteDir, 'index.html'),
      '<!doctype html>\n<html>\n  <head><title>Sample Site</title></head>\n  <body><h1>Hello</h1></body>\n</html>\n'
    );
    fs.writeFileSync(
      path.join(sampleSiteDir, 'styles', 'theme.css'),
      ':root {\n  --accent: #3b82f6;\n  --surface: #161a22;\n}\n'
    );
  }

  if (!fs.existsSync(demoDir)) {
    ensureDir(path.join(demoDir, 'src'));

    // 1. Seed initial baseline state
    fs.writeFileSync(
      path.join(demoDir, 'README.md'),
      '# FileDiffDemo\r\n\r\nQuick sample folder for verifying snapshot diffs.\r\n'
    );
    fs.writeFileSync(
      path.join(demoDir, 'old-name.txt'),
      'Moved cleanly without editing bytes.\r\n'
    );
    fs.writeFileSync(
      path.join(demoDir, 'notes.txt'),
      'Temporary scratch pad\r\nRemove before ship.\r\n'
    );
    fs.writeFileSync(
      path.join(demoDir, 'src', 'program.ts'),
      'export function formatGreeting(name: string): string {\r\n  return `Hello, ${name}`;\r\n}\r\n'
    );
    fs.writeFileSync(
      path.join(demoDir, 'config.json'),
      '{\n  "name": "filediff-demo",\n  "strict": true\n}\n'
    );

    const settings = loadSettings();
    saveSettings(settings);

    // 2. Take baseline snapshot #1
    scanAndCapture(demoDir, true, settings);

    // 3. Make realistic live changes matching docs/screenshot.png
    ensureDir(path.join(demoDir, 'docs'));
    fs.writeFileSync(
      path.join(demoDir, 'docs', 'guide.md'),
      '# Guide\r\n\r\nBrand new file.\r\n'
    );
    fs.renameSync(path.join(demoDir, 'old-name.txt'), path.join(demoDir, 'new-name.txt'));
    fs.unlinkSync(path.join(demoDir, 'notes.txt'));
    fs.writeFileSync(
      path.join(demoDir, 'README.md'),
      '# FileDiffDemo\r\n\r\nUpdated sample folder for verifying snapshot diffs and inline highlights.\r\n\r\n## Next steps\r\nRun Check changes or Take snapshot.\r\n'
    );
    fs.writeFileSync(
      path.join(demoDir, 'src', 'program.ts'),
      'export function formatGreeting(name: string, title = "friend"): string {\r\n  return `Hello, ${title} ${name}!`;\r\n}\r\n'
    );

    // 4. Perform an initial live scan so the app opens directly showing a rich comparison
    scanAndCapture(demoDir, false, settings);

    // 5. Seed starter sidebar notes
    if (!fs.existsSync(NOTES_FILE)) {
      const today = new Date().toISOString().slice(0, 10);
      addNote('Review updated README and program.ts before taking next snapshot', today);
      addNote('Verify moved file new-name.txt references', null);
    }
  }
}
