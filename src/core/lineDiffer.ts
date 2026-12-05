import type { DiffHunk, DiffLine, DiffLineKind } from '../types/filediff.ts';

export const DEFAULT_MAX_LINES = 60_000;
export const DEFAULT_MAX_EDIT_DISTANCE = 8_000;
const MAX_RECURSION_DEPTH = 24;

export interface LineDiffResult {
  hunks: DiffHunk[];
  addedLines: number;
  removedLines: number;
  tooLarge: boolean;
}

interface Op {
  kind: DiffLineKind;
  oldIndex: number;
  newIndex: number;
}

function internLines(lines: readonly string[], map: Map<string, number>): number[] {
  const result = new Array<number>(lines.length);
  for (let i = 0; i < lines.length; i++) {
    const val = lines[i] ?? '';
    let id = map.get(val);
    if (id === undefined) {
      id = map.size;
      map.set(val, id);
    }
    result[i] = id;
  }
  return result;
}

function countOccurrences(values: number[]): Map<number, number> {
  const counts = new Map<number, number>();
  for (let i = 0; i < values.length; i++) {
    const v = values[i];
    counts.set(v, (counts.get(v) ?? 0) + 1);
  }
  return counts;
}

function findAnchor(a: number[], b: number[]): [number, number] | null {
  const countsA = countOccurrences(a);
  const countsB = countOccurrences(b);

  let bestIndex = -1;
  let bestScore = Number.MAX_SAFE_INTEGER;

  for (let i = 0; i < a.length; i++) {
    const value = a[i];
    const inB = countsB.get(value) ?? 0;
    if (inB === 0) continue;

    const score = (countsA.get(value) ?? 0) * inB;
    if (score < bestScore) {
      bestScore = score;
      bestIndex = i;
      if (score <= 1) break;
    }
  }

  if (bestIndex < 0) return null;

  const target = a[bestIndex];
  for (let j = 0; j < b.length; j++) {
    if (b[j] === target) {
      return [bestIndex, j];
    }
  }
  return null;
}

function backtrack(n: number, m: number, trace: Int32Array[], foundAt: number): Op[] {
  const ops: Op[] = [];
  let x = n;
  let y = m;

  for (let d = foundAt; d > 0; d--) {
    const snapshot = trace[d];
    const k = x - y;

    let previousK: number;
    if (k === -d || (k !== d && snapshot[k - 1 + d + 1] < snapshot[k + 1 + d + 1])) {
      previousK = k + 1;
    } else {
      previousK = k - 1;
    }

    const previousX = snapshot[previousK + d + 1];
    const previousY = previousX - previousK;

    while (x > previousX && y > previousY) {
      x--;
      y--;
      ops.push({ kind: 'context', oldIndex: x, newIndex: y });
    }

    if (x === previousX) {
      y--;
      ops.push({ kind: 'added', oldIndex: -1, newIndex: y });
    } else {
      x--;
      ops.push({ kind: 'removed', oldIndex: x, newIndex: -1 });
    }
  }

  while (x > 0 && y > 0) {
    x--;
    y--;
    ops.push({ kind: 'context', oldIndex: x, newIndex: y });
  }

  ops.reverse();
  return ops;
}

function myers(a: number[], b: number[], maxEditDistance: number): Op[] | null {
  const n = a.length;
  const m = b.length;
  const max = n + m;

  if (max === 0) return [];
  if (maxEditDistance <= 0) return null;

  const offset = max + 1;
  const v = new Int32Array(2 * max + 3);
  const trace: Int32Array[] = [];
  const dLimit = Math.min(max, maxEditDistance);
  let foundAt = -1;

  for (let d = 0; d <= dLimit; d++) {
    const snapshot = new Int32Array(2 * d + 3);
    for (let k = -d - 1; k <= d + 1; k++) {
      const index = offset + k;
      snapshot[k + d + 1] = index >= 0 && index < v.length ? v[index] : 0;
    }
    trace.push(snapshot);

    for (let k = -d; k <= d; k += 2) {
      let x: number;
      if (k === -d || (k !== d && v[offset + k - 1] < v[offset + k + 1])) {
        x = v[offset + k + 1];
      } else {
        x = v[offset + k - 1] + 1;
      }

      let y = x - k;
      while (x < n && y < m && a[x] === b[y]) {
        x++;
        y++;
      }

      v[offset + k] = x;

      if (x >= n && y >= m) {
        foundAt = d;
        break;
      }
    }

    if (foundAt >= 0) break;
  }

  return foundAt < 0 ? null : backtrack(n, m, trace, foundAt);
}

function diffMiddle(
  a: number[],
  aStart: number,
  aLen: number,
  b: number[],
  bStart: number,
  bLen: number,
  depth: number,
  maxEditDistance: number,
  output: Op[]
): void {
  const segA = a.slice(aStart, aStart + aLen);
  const segB = b.slice(bStart, bStart + bLen);

  const script = myers(segA, segB, maxEditDistance);
  if (script !== null) {
    for (const op of script) {
      if (op.kind === 'context') {
        output.push({ kind: 'context', oldIndex: aStart + op.oldIndex, newIndex: bStart + op.newIndex });
      } else if (op.kind === 'removed') {
        output.push({ kind: 'removed', oldIndex: aStart + op.oldIndex, newIndex: -1 });
      } else {
        output.push({ kind: 'added', oldIndex: -1, newIndex: bStart + op.newIndex });
      }
    }
    return;
  }

  const anchor = depth < MAX_RECURSION_DEPTH ? findAnchor(segA, segB) : null;
  if (anchor === null) {
    for (let i = 0; i < aLen; i++) {
      output.push({ kind: 'removed', oldIndex: aStart + i, newIndex: -1 });
    }
    for (let j = 0; j < bLen; j++) {
      output.push({ kind: 'added', oldIndex: -1, newIndex: bStart + j });
    }
    return;
  }

  const [anchorA, anchorB] = anchor;
  diffRange(a, aStart, anchorA, b, bStart, anchorB, depth + 1, maxEditDistance, output);
  output.push({ kind: 'context', oldIndex: aStart + anchorA, newIndex: bStart + anchorB });
  diffRange(
    a,
    aStart + anchorA + 1,
    aLen - anchorA - 1,
    b,
    bStart + anchorB + 1,
    bLen - anchorB - 1,
    depth + 1,
    maxEditDistance,
    output
  );
}

function diffRange(
  a: number[],
  aStart: number,
  aLen: number,
  b: number[],
  bStart: number,
  bLen: number,
  depth: number,
  maxEditDistance: number,
  output: Op[]
): void {
  if (aLen <= 0 && bLen <= 0) return;

  let prefix = 0;
  while (prefix < aLen && prefix < bLen && a[aStart + prefix] === b[bStart + prefix]) {
    prefix++;
  }

  let suffix = 0;
  while (
    suffix < aLen - prefix &&
    suffix < bLen - prefix &&
    a[aStart + aLen - 1 - suffix] === b[bStart + bLen - 1 - suffix]
  ) {
    suffix++;
  }

  for (let i = 0; i < prefix; i++) {
    output.push({ kind: 'context', oldIndex: aStart + i, newIndex: bStart + i });
  }

  const midA = aLen - prefix - suffix;
  const midB = bLen - prefix - suffix;

  if (midA <= 0) {
    for (let j = 0; j < midB; j++) {
      output.push({ kind: 'added', oldIndex: -1, newIndex: bStart + prefix + j });
    }
  } else if (midB <= 0) {
    for (let i = 0; i < midA; i++) {
      output.push({ kind: 'removed', oldIndex: aStart + prefix + i, newIndex: -1 });
    }
  } else {
    diffMiddle(a, aStart + prefix, midA, b, bStart + prefix, midB, depth, maxEditDistance, output);
  }

  for (let i = 0; i < suffix; i++) {
    output.push({
      kind: 'context',
      oldIndex: aStart + aLen - suffix + i,
      newIndex: bStart + bLen - suffix + i,
    });
  }
}

function isHighSurrogate(code: number): boolean {
  return code >= 0xd800 && code <= 0xdbff;
}

function isLowSurrogate(code: number): boolean {
  return code >= 0xdc00 && code <= 0xdfff;
}

function applySplit(line: DiffLine, text: string, prefix: number, suffix: number): void {
  line.prefix = text.slice(0, prefix);
  line.emphasis = text.slice(prefix, text.length - suffix);
  line.suffix = suffix === 0 ? '' : text.slice(text.length - suffix);
  line.hasEmphasis = line.emphasis.length > 0;
}

function splitEmphasis(oldLine: DiffLine, newLine: DiffLine): void {
  const oldText = oldLine.text;
  const newText = newLine.text;
  const shared = Math.min(oldText.length, newText.length);

  let prefix = 0;
  while (prefix < shared && oldText[prefix] === newText[prefix]) {
    prefix++;
  }

  let suffix = 0;
  while (
    suffix < shared - prefix &&
    oldText[oldText.length - 1 - suffix] === newText[newText.length - 1 - suffix]
  ) {
    suffix++;
  }

  while (
    prefix > 0 &&
    (isHighSurrogate(oldText.charCodeAt(prefix - 1)) || isHighSurrogate(newText.charCodeAt(prefix - 1)))
  ) {
    prefix--;
  }

  while (
    suffix > 0 &&
    (isLowSurrogate(oldText.charCodeAt(oldText.length - suffix)) ||
      isLowSurrogate(newText.charCodeAt(newText.length - suffix)))
  ) {
    suffix--;
  }

  applySplit(oldLine, oldText, prefix, suffix);
  applySplit(newLine, newText, prefix, suffix);
}

function applyInlineEmphasis(lines: DiffLine[]): void {
  let i = 0;
  while (i < lines.length) {
    if (lines[i].kind === 'context') {
      i++;
      continue;
    }

    const removedStart = i;
    while (i < lines.length && lines[i].kind === 'removed') i++;
    const removedCount = i - removedStart;

    const addedStart = i;
    while (i < lines.length && lines[i].kind === 'added') i++;
    const addedCount = i - addedStart;

    const pairs = Math.min(removedCount, addedCount);
    for (let p = 0; p < pairs; p++) {
      splitEmphasis(lines[removedStart + p], lines[addedStart + p]);
    }
  }
}

function lastNumberBefore(
  script: DiffLine[],
  index: number,
  selector: (l: DiffLine) => number | null
): number {
  for (let i = Math.min(index, script.length) - 1; i >= 0; i--) {
    const val = selector(script[i]);
    if (val !== null) return val;
  }
  return 0;
}

function formatHunkHeader(oldStart: number, oldCount: number, newStart: number, newCount: number): string {
  const oldPart = oldCount === 1 ? `${oldStart}` : `${oldStart},${oldCount}`;
  const newPart = newCount === 1 ? `${newStart}` : `${newStart},${newCount}`;
  return `@@ -${oldPart} +${newPart} @@`;
}

function buildHunks(script: DiffLine[], contextLines: number): DiffHunk[] {
  if (script.length === 0) return [];

  const blocks: Array<[number, number]> = [];
  let i = 0;
  while (i < script.length) {
    if (script[i].kind === 'context') {
      i++;
      continue;
    }
    const start = i;
    while (i < script.length && script[i].kind !== 'context') i++;
    blocks.push([start, i - 1]);
  }

  if (blocks.length === 0) return [];

  const merged: Array<[number, number]> = [blocks[0]];
  for (let b = 1; b < blocks.length; b++) {
    const prev = merged[merged.length - 1];
    if (blocks[b][0] - prev[1] - 1 <= contextLines * 2) {
      merged[merged.length - 1] = [prev[0], blocks[b][1]];
    } else {
      merged.push(blocks[b]);
    }
  }

  const hunks: DiffHunk[] = [];
  for (const [blockStart, blockEnd] of merged) {
    const from = Math.max(0, blockStart - contextLines);
    const to = Math.min(script.length - 1, blockEnd + contextLines);
    const lines = script.slice(from, to + 1).map((l) => ({ ...l }));

    applyInlineEmphasis(lines);

    const oldStart =
      lines.find((l) => l.oldLineNumber !== null)?.oldLineNumber ??
      lastNumberBefore(script, from, (l) => l.oldLineNumber);
    const oldCount = lines.filter((l) => l.oldLineNumber !== null).length;
    const newStart =
      lines.find((l) => l.newLineNumber !== null)?.newLineNumber ??
      lastNumberBefore(script, from, (l) => l.newLineNumber);
    const newCount = lines.filter((l) => l.newLineNumber !== null).length;

    hunks.push({
      oldStart,
      oldCount,
      newStart,
      newCount,
      header: formatHunkHeader(oldStart, oldCount, newStart, newCount),
      lines,
    });
  }

  return hunks;
}

export function buildLineDiff(
  oldLines: readonly string[],
  newLines: readonly string[],
  contextLines: number,
  maxLines = DEFAULT_MAX_LINES,
  maxEditDistance = DEFAULT_MAX_EDIT_DISTANCE
): LineDiffResult {
  if (oldLines.length + newLines.length > maxLines) {
    return { hunks: [], addedLines: 0, removedLines: 0, tooLarge: true };
  }

  const interned = new Map<string, number>();
  const a = internLines(oldLines, interned);
  const b = internLines(newLines, interned);

  const ops: Op[] = [];
  diffRange(a, 0, a.length, b, 0, b.length, 0, maxEditDistance, ops);

  const script: DiffLine[] = [];
  let addedLines = 0;
  let removedLines = 0;

  for (const op of ops) {
    if (op.kind === 'context') {
      script.push({
        kind: 'context',
        text: oldLines[op.oldIndex],
        oldLineNumber: op.oldIndex + 1,
        newLineNumber: op.newIndex + 1,
        prefix: '',
        emphasis: '',
        suffix: '',
        hasEmphasis: false,
        marker: ' ',
      });
    } else if (op.kind === 'removed') {
      removedLines++;
      script.push({
        kind: 'removed',
        text: oldLines[op.oldIndex],
        oldLineNumber: op.oldIndex + 1,
        newLineNumber: null,
        prefix: '',
        emphasis: '',
        suffix: '',
        hasEmphasis: false,
        marker: '-',
      });
    } else {
      addedLines++;
      script.push({
        kind: 'added',
        text: newLines[op.newIndex],
        oldLineNumber: null,
        newLineNumber: op.newIndex + 1,
        prefix: '',
        emphasis: '',
        suffix: '',
        hasEmphasis: false,
        marker: '+',
      });
    }
  }

  return {
    hunks: buildHunks(script, Math.max(0, contextLines)),
    addedLines,
    removedLines,
    tooLarge: false,
  };
}
