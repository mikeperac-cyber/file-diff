import type { SnapshotSummary } from '../types/filediff.ts';

export function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  const units = ['KB', 'MB', 'GB', 'TB'];
  let val = bytes / 1024;
  let u = 0;
  while (val >= 1024 && u < units.length - 1) {
    val /= 1024;
    u++;
  }
  return `${val < 10 ? val.toFixed(1) : Math.round(val)} ${units[u]}`;
}

export function formatSnapshotTime(snap: SnapshotSummary): string {
  if (snap.isLive) return 'Live scan — not saved';
  const d = new Date(snap.createdAtUtc);
  return d.toLocaleString(undefined, {
    weekday: 'short',
    day: '2-digit',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hour12: false,
  });
}

export function formatCompareLabel(snap: SnapshotSummary | null): string {
  if (!snap) return 'empty';
  if (snap.isLive) return 'live scan (not saved)';
  return formatSnapshotTime(snap);
}

export function formatRelativeAge(iso: string, isLive?: boolean): string {
  const diffSec = Math.max(0, Math.floor((Date.now() - new Date(iso).getTime()) / 1000));
  const prefix = isLive ? 'scanned ' : '';
  if (diffSec < 45) return `${prefix}just now`;
  if (diffSec < 3600) return `${prefix}${Math.floor(diffSec / 60)}m ago`;
  if (diffSec < 86400) return `${prefix}${Math.floor(diffSec / 3600)}h ago`;
  return `${prefix}${Math.floor(diffSec / 86400)}d ago`;
}

export function formatTimestampCompact(iso: string | null): string {
  if (!iso) return '';
  const d = new Date(iso);
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(
    d.getMinutes()
  )}:${pad(d.getSeconds())}`;
}

export function leafName(folderPath: string): string {
  const trimmed = folderPath.replace(/[\\/]+$/, '');
  const idx = Math.max(trimmed.lastIndexOf('/'), trimmed.lastIndexOf('\\'));
  return idx >= 0 ? trimmed.slice(idx + 1) : trimmed;
}

export function triggerFileDownload(filename: string, content: string, mimeType: string): void {
  const blob = new Blob([content], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}
