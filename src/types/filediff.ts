export type ChangeKind = 'added' | 'removed' | 'modified' | 'moved';

export type DiffLineKind = 'context' | 'added' | 'removed';

export interface FileEntry {
  relativePath: string;
  size: number;
  lastWriteTimeUtc: string;
  hash: string;
  isBinary: boolean;
  contentCaptured: boolean;
}

export interface ScanManifest {
  snapshotId: string;
  createdAtUtc: string;
  rootPath: string;
  durationMs: number;
  fileCount: number;
  totalBytes: number;
  capturedBytes: number;
  entries: FileEntry[];
}

export interface SnapshotSummary {
  snapshotId: string;
  createdAtUtc: string;
  durationMs: number;
  fileCount: number;
  totalBytes: number;
  capturedBytes: number;
  isLive?: boolean;
}

export interface DiffLine {
  kind: DiffLineKind;
  text: string;
  oldLineNumber: number | null;
  newLineNumber: number | null;
  prefix: string;
  emphasis: string;
  suffix: string;
  hasEmphasis: boolean;
  marker: string;
}

export interface DiffHunk {
  oldStart: number;
  oldCount: number;
  newStart: number;
  newCount: number;
  header: string;
  lines: DiffLine[];
}

export interface FileChange {
  kind: ChangeKind;
  kindLabel: string;
  path: string;
  oldPath: string | null;
  oldSize: number;
  newSize: number;
  oldHash: string | null;
  newHash: string | null;
  oldModifiedUtc: string | null;
  newModifiedUtc: string | null;
  addedLines: number | null;
  removedLines: number | null;
}

export interface FileDiffDocument {
  change: FileChange;
  hunks: DiffHunk[];
  addedLines: number;
  removedLines: number;
  oldLineCount: number;
  newLineCount: number;
  oldEncoding: string | null;
  newEncoding: string | null;
  oldLineEnding: string | null;
  newLineEnding: string | null;
  oldEndsWithNewline: boolean;
  newEndsWithNewline: boolean;
  isBinary: boolean;
  tooLarge: boolean;
  unavailableReason: string | null;
  notes: string[];
  hasContent: boolean;
}

export interface DiffResult {
  baselineId: string | null;
  targetId: string | null;
  baselineTimeUtc: string | null;
  targetTimeUtc: string | null;
  rootPath: string;
  changes: FileChange[];
  unchangedCount: number;
  metadataOnlyCount: number;
  baselineFileCount: number;
  targetFileCount: number;
  addedCount: number;
  modifiedCount: number;
  removedCount: number;
  movedCount: number;
  hasChanges: boolean;
}

export interface NoteItem {
  id: string;
  text: string;
  isDone: boolean;
  dueLocal: string | null; // YYYY-MM-DD
  createdAtUtc: string;
}

export interface AppSettingsData {
  appTheme: 'Dark' | 'Light';
  lastRootPath: string;
  secondPanelPath: string;
  recentFolders: string[];
  favoriteRootPaths: string[];
  captureContent: boolean;
  includeHiddenFiles: boolean;
  contextLines: number;
  keepSnapshots: number;
  maxContentMegabytes: number;
  extraIgnorePatterns: string[];
}

export interface QuickViewResult {
  exists: boolean;
  isDirectory: boolean;
  isText: boolean;
  previewText: string;
  size: number;
  truncated: boolean;
  encodingName: string | null;
}

export interface WorkspaceFolderEntry {
  name: string;
  path: string;
  fileCount: number;
}
