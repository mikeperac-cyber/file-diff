import type {
  ChangeKind,
  DiffResult,
  FileChange,
  FileDiffDocument,
  FileEntry,
  ScanManifest,
} from '../types/filediff.ts';
import { buildLineDiff, DEFAULT_MAX_LINES } from './lineDiffer.ts';
import { decodeTextBuffer, looksBinary } from './textDecoder.ts';

export interface BlobReader {
  tryRead(hash: string | null | undefined): Uint8Array | null;
}

export interface DiffOptions {
  contextLines?: number;
  detectMoves?: boolean;
  computeLineStats?: boolean;
  lineStatsLimit?: number;
}

function kindLabel(kind: ChangeKind): string {
  switch (kind) {
    case 'added':
      return 'Added';
    case 'removed':
      return 'Deleted';
    case 'modified':
      return 'Modified';
    case 'moved':
      return 'Moved';
  }
}

function hashesEqual(left: FileEntry, right: FileEntry): boolean {
  return (
    left.hash.length > 0 &&
    right.hash.length > 0 &&
    left.hash.toLowerCase() === right.hash.toLowerCase()
  );
}

function createChange(
  kind: ChangeKind,
  filePath: string,
  oldEntry: FileEntry | null,
  newEntry: FileEntry | null
): FileChange {
  return {
    kind,
    kindLabel: kindLabel(kind),
    path: filePath,
    oldPath: kind === 'moved' ? (oldEntry?.relativePath ?? null) : null,
    oldSize: oldEntry?.size ?? 0,
    newSize: newEntry?.size ?? 0,
    oldHash: oldEntry?.hash || null,
    newHash: newEntry?.hash || null,
    oldModifiedUtc: oldEntry?.lastWriteTimeUtc ?? null,
    newModifiedUtc: newEntry?.lastWriteTimeUtc ?? null,
    addedLines: null,
    removedLines: null,
  };
}

function groupByHash(entries: FileEntry[]): Map<string, FileEntry[]> {
  const groups = new Map<string, FileEntry[]>();
  const sorted = entries
    .filter((e) => e.size > 0 && e.hash.length > 0)
    .sort((a, b) => a.relativePath.localeCompare(b.relativePath, undefined, { sensitivity: 'base' }));

  for (const entry of sorted) {
    const key = entry.hash.toLowerCase();
    let list = groups.get(key);
    if (!list) {
      list = [];
      groups.set(key, list);
    }
    list.push(entry);
  }
  return groups;
}

function detectMoves(added: FileEntry[], removed: FileEntry[], changes: FileChange[]): void {
  const addedByHash = groupByHash(added);
  const removedByHash = groupByHash(removed);
  const matchedAdded = new Set<FileEntry>();
  const matchedRemoved = new Set<FileEntry>();

  const candidates = removed
    .filter((e) => e.size > 0 && e.hash.length > 0)
    .sort((a, b) => a.relativePath.localeCompare(b.relativePath, undefined, { sensitivity: 'base' }));

  for (const oldEntry of candidates) {
    const key = oldEntry.hash.toLowerCase();
    const oldQueue = removedByHash.get(key);
    const newQueue = addedByHash.get(key);
    if (!oldQueue || !newQueue || oldQueue.length === 0 || newQueue.length === 0) {
      continue;
    }

    const newEntry = newQueue.shift()!;
    oldQueue.shift();
    matchedAdded.add(newEntry);
    matchedRemoved.add(oldEntry);

    changes.push(createChange('moved', newEntry.relativePath, oldEntry, newEntry));
  }

  if (matchedAdded.size > 0) {
    for (let i = added.length - 1; i >= 0; i--) {
      if (matchedAdded.has(added[i])) added.splice(i, 1);
    }
    for (let i = removed.length - 1; i >= 0; i--) {
      if (matchedRemoved.has(removed[i])) removed.splice(i, 1);
    }
  }
}

function endsWithNewline(bytes: Uint8Array): boolean {
  return bytes.length > 0 && (bytes[bytes.length - 1] === 0x0a || bytes[bytes.length - 1] === 0x0d);
}

function describeUnavailable(change: FileChange, side: 'previous' | 'new'): string {
  const hash = side === 'previous' ? change.oldHash : change.newHash;
  return !hash
    ? `The ${side} content of this file was never captured — it was unreadable, binary, or larger than the capture limit.`
    : `The stored ${side} content of this file is missing from the snapshot store.`;
}

export class DiffEngine {
  private readonly blobs: BlobReader | null;

  constructor(blobs: BlobReader | null) {
    this.blobs = blobs;
  }

  compare(
    baseline: ScanManifest | null,
    target: ScanManifest | null,
    options: DiffOptions = {}
  ): DiffResult {
    const contextLines = options.contextLines ?? 3;
    const shouldDetectMoves = options.detectMoves ?? true;
    const computeLineStats = options.computeLineStats ?? true;
    const lineStatsLimit = options.lineStatsLimit ?? 400;

    const baselineIndex = new Map<string, FileEntry>();
    for (const e of baseline?.entries ?? []) {
      baselineIndex.set(e.relativePath.toLowerCase(), e);
    }
    const targetIndex = new Map<string, FileEntry>();
    for (const e of target?.entries ?? []) {
      targetIndex.set(e.relativePath.toLowerCase(), e);
    }

    const changes: FileChange[] = [];
    const added: FileEntry[] = [];
    const removed: FileEntry[] = [];
    let unchanged = 0;
    let metadataOnly = 0;

    if (baseline && target) {
      for (const [key, targetEntry] of targetIndex) {
        const baselineEntry = baselineIndex.get(key);
        if (!baselineEntry) {
          added.push(targetEntry);
          continue;
        }
        if (hashesEqual(baselineEntry, targetEntry)) {
          unchanged++;
          if (
            baselineEntry.lastWriteTimeUtc !== targetEntry.lastWriteTimeUtc ||
            baselineEntry.size !== targetEntry.size
          ) {
            metadataOnly++;
          }
        } else {
          changes.push(createChange('modified', targetEntry.relativePath, baselineEntry, targetEntry));
        }
      }

      for (const [key, baselineEntry] of baselineIndex) {
        if (!targetIndex.has(key)) {
          removed.push(baselineEntry);
        }
      }
    } else if (target) {
      added.push(...target.entries);
    } else if (baseline) {
      removed.push(...baseline.entries);
    }

    if (shouldDetectMoves && added.length > 0 && removed.length > 0) {
      detectMoves(added, removed, changes);
    }

    for (const entry of added) {
      changes.push(createChange('added', entry.relativePath, null, entry));
    }
    for (const entry of removed) {
      changes.push(createChange('removed', entry.relativePath, entry, null));
    }

    changes.sort((left, right) => {
      const byPath = left.path.localeCompare(right.path, undefined, { sensitivity: 'base' });
      return byPath !== 0 ? byPath : left.kind.localeCompare(right.kind);
    });

    if (computeLineStats && changes.length > 0 && changes.length <= lineStatsLimit) {
      for (const change of changes) {
        const doc = this.buildFileDiff(change, contextLines);
        if (doc.hasContent) {
          change.addedLines = doc.addedLines;
          change.removedLines = doc.removedLines;
        }
      }
    }

    const addedCount = changes.filter((c) => c.kind === 'added').length;
    const modifiedCount = changes.filter((c) => c.kind === 'modified').length;
    const removedCount = changes.filter((c) => c.kind === 'removed').length;
    const movedCount = changes.filter((c) => c.kind === 'moved').length;

    return {
      baselineId: baseline?.snapshotId ?? null,
      targetId: target?.snapshotId ?? null,
      baselineTimeUtc: baseline?.createdAtUtc ?? null,
      targetTimeUtc: target?.createdAtUtc ?? null,
      rootPath: target?.rootPath ?? baseline?.rootPath ?? '',
      changes,
      unchangedCount: unchanged,
      metadataOnlyCount: metadataOnly,
      baselineFileCount: baseline?.fileCount ?? 0,
      targetFileCount: target?.fileCount ?? 0,
      addedCount,
      modifiedCount,
      removedCount,
      movedCount,
      hasChanges: changes.length > 0,
    };
  }

  buildFileDiff(change: FileChange, contextLines = 3): FileDiffDocument {
    const doc: FileDiffDocument = {
      change,
      hunks: [],
      addedLines: 0,
      removedLines: 0,
      oldLineCount: 0,
      newLineCount: 0,
      oldEncoding: null,
      newEncoding: null,
      oldLineEnding: null,
      newLineEnding: null,
      oldEndsWithNewline: true,
      newEndsWithNewline: true,
      isBinary: false,
      tooLarge: false,
      unavailableReason: null,
      notes: [],
      hasContent: false,
    };

    const needsOld = change.kind === 'removed' || change.kind === 'modified' || change.kind === 'moved';
    const needsNew = change.kind === 'added' || change.kind === 'modified' || change.kind === 'moved';

    let oldBytes: Uint8Array = new Uint8Array(0);
    let newBytes: Uint8Array = new Uint8Array(0);

    if (needsOld) {
      const loaded = this.blobs?.tryRead(change.oldHash) ?? null;
      if (!loaded) {
        doc.unavailableReason = describeUnavailable(change, 'previous');
        return doc;
      }
      oldBytes = loaded;
    }

    if (needsNew) {
      const loaded = this.blobs?.tryRead(change.newHash) ?? null;
      if (!loaded) {
        doc.unavailableReason = describeUnavailable(change, 'new');
        return doc;
      }
      newBytes = loaded;
    }

    if (looksBinary(oldBytes) || looksBinary(newBytes)) {
      doc.isBinary = true;
      doc.unavailableReason = 'Binary file — only presence, size and timestamp are compared.';
      return doc;
    }

    const oldText = decodeTextBuffer(oldBytes);
    const newText = decodeTextBuffer(newBytes);

    doc.oldEncoding = oldText.encodingName;
    doc.newEncoding = newText.encodingName;
    doc.oldLineEnding = oldText.lineEnding;
    doc.newLineEnding = newText.lineEnding;
    doc.oldLineCount = oldText.lines.length;
    doc.newLineCount = newText.lines.length;
    doc.oldEndsWithNewline = oldBytes.length === 0 || endsWithNewline(oldBytes);
    doc.newEndsWithNewline = newBytes.length === 0 || endsWithNewline(newBytes);

    if (needsOld && needsNew) {
      if (oldText.lineEnding && newText.lineEnding && oldText.lineEnding !== newText.lineEnding) {
        doc.notes.push(`Line endings changed: ${oldText.lineEnding} → ${newText.lineEnding}.`);
      }
      if (oldText.encodingName !== newText.encodingName) {
        doc.notes.push(`Encoding changed: ${oldText.encodingName} → ${newText.encodingName}.`);
      }
      const oldFinal = endsWithNewline(oldBytes);
      const newFinal = endsWithNewline(newBytes);
      if (oldFinal !== newFinal) {
        doc.notes.push(newFinal ? 'Trailing newline added.' : 'Trailing newline removed.');
      }
    }

    const result = buildLineDiff(oldText.lines, newText.lines, contextLines);
    if (result.tooLarge) {
      doc.tooLarge = true;
      doc.unavailableReason = `File is too large for a line-by-line diff (${(
        oldText.lines.length + newText.lines.length
      ).toLocaleString()} lines; limit ${DEFAULT_MAX_LINES.toLocaleString()}).`;
      return doc;
    }

    doc.hunks = result.hunks;
    doc.addedLines = result.addedLines;
    doc.removedLines = result.removedLines;
    doc.hasContent = true;
    return doc;
  }
}
