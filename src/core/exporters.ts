import type { DiffLine, DiffResult, FileChange, FileDiffDocument } from '../types/filediff.ts';

export interface ExportRequest {
  diff: DiffResult;
  baselineLabel: string;
  targetLabel: string;
  note?: string;
  appName?: string;
  getDocument: (change: FileChange) => FileDiffDocument;
}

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

export function buildPatchExport(req: ExportRequest): string {
  const parts: string[] = [];

  for (const change of req.diff.changes) {
    const doc = req.getDocument(change);
    const oldPath = change.kind === 'moved' ? (change.oldPath ?? change.path) : change.path;
    const newPath = change.path;

    parts.push(`diff --git a/${oldPath} b/${newPath}\n`);

    if (change.kind === 'moved' && doc.hasContent && doc.hunks.length === 0) {
      parts.push(`similarity index 100%\nrename from ${oldPath}\nrename to ${newPath}\n`);
      continue;
    }

    if (!doc.hasContent) {
      parts.push(`Binary files a/${oldPath} and b/${newPath} differ\n`);
      continue;
    }

    if (change.kind === 'added') parts.push('new file mode 100644\n');
    else if (change.kind === 'removed') parts.push('deleted file mode 100644\n');

    parts.push(`--- ${change.kind === 'added' ? '/dev/null' : 'a/' + oldPath}\n`);
    parts.push(`+++ ${change.kind === 'removed' ? '/dev/null' : 'b/' + newPath}\n`);

    for (const hunk of doc.hunks) {
      parts.push(`${hunk.header}\n`);
      for (const line of hunk.lines) {
        parts.push(`${line.marker}${line.text}\n`);
        appendNoNewlineMarker(parts, doc, line);
      }
    }
  }

  return parts.join('');
}

function appendNoNewlineMarker(parts: string[], doc: FileDiffDocument, line: DiffLine): void {
  if (line.kind !== 'added' && line.oldLineNumber === doc.oldLineCount && !doc.oldEndsWithNewline) {
    parts.push('\\ No newline at end of file\n');
  } else if (
    line.kind !== 'removed' &&
    line.newLineNumber === doc.newLineCount &&
    !doc.newEndsWithNewline
  ) {
    parts.push('\\ No newline at end of file\n');
  }
}

function quoteCsv(value: string | null | undefined): string {
  if (!value) return '';
  if (!/[,"\r\n]/.test(value)) return value;
  return `"${value.replace(/"/g, '""')}"`;
}

export function buildCsvExport(req: ExportRequest): string {
  const headers = [
    'Path',
    'Change',
    'PreviousPath',
    'SizeBefore',
    'SizeAfter',
    'LinesAdded',
    'LinesRemoved',
    'HashBefore',
    'HashAfter',
    'ModifiedBeforeUtc',
    'ModifiedAfterUtc',
  ];

  const rows: string[] = [headers.join(',')];

  for (const c of req.diff.changes) {
    rows.push(
      [
        quoteCsv(c.path),
        quoteCsv(c.kindLabel),
        quoteCsv(c.oldPath),
        String(c.oldSize),
        String(c.newSize),
        c.addedLines !== null ? String(c.addedLines) : '',
        c.removedLines !== null ? String(c.removedLines) : '',
        quoteCsv(c.oldHash),
        quoteCsv(c.newHash),
        quoteCsv(c.oldModifiedUtc ? c.oldModifiedUtc.replace('T', ' ').slice(0, 19) : ''),
        quoteCsv(c.newModifiedUtc ? c.newModifiedUtc.replace('T', ' ').slice(0, 19) : ''),
      ].join(',')
    );
  }

  return '\ufeff' + rows.join('\r\n') + '\r\n';
}

function escHtml(value: string | null | undefined): string {
  if (!value) return '';
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function leafName(rootPath: string): string {
  const trimmed = rootPath.replace(/[\\/]+$/, '');
  const idx = Math.max(trimmed.lastIndexOf('/'), trimmed.lastIndexOf('\\'));
  return idx >= 0 ? trimmed.slice(idx + 1) : trimmed || 'Folder';
}

export function buildHtmlExport(req: ExportRequest): string {
  const { diff } = req;
  const parts: string[] = [];
  const leaf = leafName(diff.rootPath);

  parts.push(`<!DOCTYPE html>\n<html lang="en">\n<head>\n<meta charset="utf-8">\n`);
  parts.push(`<meta name="viewport" content="width=device-width, initial-scale=1">\n`);
  parts.push(`<title>Changes in ${escHtml(leaf)}</title>\n<style>\n${HTML_REPORT_CSS}</style>\n</head>\n<body>\n`);

  parts.push(`<header>\n<h1>Changes in <code>${escHtml(leaf)}</code></h1>\n`);
  parts.push(`<p class="root">${escHtml(diff.rootPath)}</p>\n`);
  parts.push(
    `<p class="compare">Comparing <strong>${escHtml(req.baselineLabel)}</strong> with <strong>${escHtml(req.targetLabel)}</strong></p>\n`
  );
  if (req.note) {
    parts.push(`<p class="note">${escHtml(req.note)}</p>\n`);
  }
  parts.push(`<ul class="summary">\n`);
  parts.push(`<li class="chip added"><span class="n">${diff.addedCount}</span> added</li>\n`);
  parts.push(`<li class="chip modified"><span class="n">${diff.modifiedCount}</span> modified</li>\n`);
  parts.push(`<li class="chip removed"><span class="n">${diff.removedCount}</span> deleted</li>\n`);
  parts.push(`<li class="chip moved"><span class="n">${diff.movedCount}</span> moved</li>\n`);
  parts.push(`<li class="chip unchanged"><span class="n">${diff.unchangedCount}</span> unchanged</li>\n`);
  parts.push(`</ul>\n</header>\n`);

  if (!diff.hasChanges) {
    parts.push(`<p class="empty">No differences — every file matches the baseline byte for byte.</p>\n`);
  } else {
    parts.push(`<section class="index">\n<h2>Changed files</h2>\n<table>\n<thead><tr><th>Change</th><th>Path</th><th>Size</th><th>Lines</th></tr></thead>\n<tbody>\n`);
    diff.changes.forEach((change, idx) => {
      const id = `file-${idx + 1}`;
      const grew = change.kind === 'modified' || change.kind === 'moved';
      parts.push(`<tr><td><span class="badge ${change.kind}">${escHtml(change.kindLabel)}</span></td>`);
      parts.push(`<td><a href="#${id}">${escHtml(change.path)}</a>`);
      if (change.kind === 'moved' && change.oldPath) {
        parts.push(`<br><span class="from">from ${escHtml(change.oldPath)}</span>`);
      }
      parts.push(`</td><td class="num">${formatBytes(change.kind === 'added' ? change.newSize : change.oldSize)}`);
      if (grew) parts.push(` → ${formatBytes(change.newSize)}`);
      parts.push(`</td><td class="num">`);
      if (change.addedLines !== null || change.removedLines !== null) {
        parts.push(`<span class="plus">+${change.addedLines ?? 0}</span> <span class="minus">-${change.removedLines ?? 0}</span>`);
      } else {
        parts.push(`<span class="from">—</span>`);
      }
      parts.push(`</td></tr>\n`);
    });
    parts.push(`</tbody>\n</table>\n</section>\n`);
  }

  diff.changes.forEach((change, idx) => {
    const doc = req.getDocument(change);
    const id = `file-${idx + 1}`;
    parts.push(`<section class="file" id="${id}">\n`);
    parts.push(`<h3><span class="badge ${change.kind}">${escHtml(change.kindLabel)}</span> <code>${escHtml(change.path)}</code></h3>\n`);
    if (change.kind === 'moved' && change.oldPath) {
      parts.push(`<p class="meta">was <code>${escHtml(change.oldPath)}</code></p>\n`);
    }
    parts.push(`<p class="meta">${formatBytes(change.oldSize)} → ${formatBytes(change.newSize)}`);
    if (doc.hasContent) {
      parts.push(
        ` · <span class="plus">+${doc.addedLines}</span> <span class="minus">-${doc.removedLines}</span> lines (${doc.oldLineCount} → ${doc.newLineCount})`
      );
      if (doc.newEncoding) parts.push(` · ${escHtml(doc.newEncoding)}`);
      if (doc.newLineEnding) parts.push(` · ${escHtml(doc.newLineEnding)}`);
    }
    parts.push(`</p>\n`);

    for (const note of doc.notes) {
      parts.push(`<p class="note">${escHtml(note)}</p>\n`);
    }

    if (!doc.hasContent) {
      parts.push(`<p class="skip">${escHtml(doc.unavailableReason ?? 'Content is not available.')}</p>\n</section>\n`);
      return;
    }

    parts.push(`<table class="diff">\n`);
    for (const hunk of doc.hunks) {
      parts.push(`<tr class="hunk"><td class="ln"></td><td class="ln"></td><td class="code">${escHtml(hunk.header)}</td></tr>\n`);
      for (const line of hunk.lines) {
        const cls = line.kind === 'added' ? 'add' : line.kind === 'removed' ? 'del' : 'ctx';
        parts.push(`<tr class="${cls}">`);
        parts.push(`<td class="ln">${line.oldLineNumber ?? ''}</td>`);
        parts.push(`<td class="ln">${line.newLineNumber ?? ''}</td>`);
        parts.push(`<td class="code"><span class="marker">${escHtml(line.marker)}</span>`);
        if (line.hasEmphasis) {
          parts.push(`${escHtml(line.prefix)}<span class="em">${escHtml(line.emphasis)}</span>${escHtml(line.suffix)}`);
        } else {
          parts.push(escHtml(line.text));
        }
        parts.push(`</td></tr>\n`);
      }
    }
    parts.push(`</table>\n</section>\n`);
  });

  parts.push(`<footer>Generated by ${escHtml(req.appName ?? 'FileDiff')} on ${new Date().toISOString()}</footer>\n</body>\n</html>\n`);
  return parts.join('');
}

const HTML_REPORT_CSS = `:root{color-scheme:dark;--bg:#0f1116;--panel:#161a22;--line:#232936;--fg:#e6e9ef;--dim:#98a2b3;
--add:#0f2d1d;--add-fg:#7ee2a8;--del:#33141a;--del-fg:#ff9aa6;--mod:#2a2410;--mod-fg:#ffd479;--move:#101f33;--move-fg:#8fc7ff;}
*{box-sizing:border-box}
body{margin:0;padding:32px;background:var(--bg);color:var(--fg);font:14px/1.55 "Plus Jakarta Sans",system-ui,sans-serif;}
h1{font-size:22px;margin:0 0 4px}
h2{font-size:15px;text-transform:uppercase;letter-spacing:.08em;color:var(--dim);margin:0 0 12px}
h3{font-size:15px;margin:0 0 6px;display:flex;align-items:center;gap:8px;flex-wrap:wrap}
code{font-family:"IBM Plex Mono",Consolas,monospace;font-size:13px}
a{color:var(--move-fg);text-decoration:none}
a:hover{text-decoration:underline}
header{margin-bottom:24px}
.root{margin:0 0 6px;color:var(--dim);font-family:"IBM Plex Mono",Consolas,monospace;font-size:12px}
.compare{margin:0 0 14px;color:var(--dim)}
.note{margin:6px 0;padding:8px 12px;border-left:3px solid var(--mod-fg);background:var(--mod);color:var(--mod-fg);border-radius:4px;font-size:13px}
.summary{list-style:none;display:flex;gap:8px;flex-wrap:wrap;padding:0;margin:0}
.chip{background:var(--panel);border:1px solid var(--line);border-radius:999px;padding:5px 14px;color:var(--dim);font-size:13px}
.chip .n{color:var(--fg);font-weight:600}
.chip.added{border-color:#1d4a30}.chip.removed{border-color:#58222b}
.chip.modified{border-color:#5b4a1c}.chip.moved{border-color:#1f3b5c}
table{border-collapse:collapse;width:100%}
.index table{background:var(--panel);border:1px solid var(--line);border-radius:8px;overflow:hidden;margin-bottom:28px}
.index th{text-align:left;padding:10px 14px;background:#1b2029;color:var(--dim);font-size:12px;text-transform:uppercase;letter-spacing:.06em;border-bottom:1px solid var(--line)}
.index td{padding:9px 14px;border-bottom:1px solid var(--line);vertical-align:top}
.index tr:last-child td{border-bottom:none}
.num{white-space:nowrap}
.plus{color:var(--add-fg)}.minus{color:var(--del-fg)}
.from{color:var(--dim);font-size:12px}
.badge{display:inline-block;padding:2px 9px;border-radius:5px;font-size:11px;font-weight:600;text-transform:uppercase;letter-spacing:.05em}
.badge.added{background:var(--add);color:var(--add-fg)}
.badge.removed{background:var(--del);color:var(--del-fg)}
.badge.modified{background:var(--mod);color:var(--mod-fg)}
.badge.moved{background:var(--move);color:var(--move-fg)}
section.file{background:var(--panel);border:1px solid var(--line);border-radius:8px;padding:16px;margin-bottom:22px}
section.file .meta{margin:0 0 10px;color:var(--dim);font-size:12px}
.skip{margin:0;color:var(--dim);font-style:italic}
table.diff{font-family:"IBM Plex Mono",Consolas,monospace;font-size:12.5px;line-height:1.5}
table.diff td{padding:0 8px;vertical-align:top}
table.diff td.code{white-space:pre-wrap;word-break:break-word;width:100%}
table.diff td.ln{width:44px;min-width:44px;text-align:right;color:#5c6675;user-select:none;font-size:11px;padding-top:2px}
tr.ctx td.code{color:#c3cad6}
tr.ctx{background:#141821}
tr.add{background:var(--add)}
tr.add td.code{color:var(--add-fg)}
tr.del{background:var(--del)}
tr.del td.code{color:var(--del-fg)}
tr.hunk{background:#101720}
tr.hunk td.code{color:#7c8ba1;font-size:11.5px;padding:4px 8px}
.marker{display:inline-block;width:10px;color:var(--dim)}
.em{background:rgba(255,255,255,.22);border-radius:2px;font-weight:600}
footer{margin-top:26px;padding-top:12px;border-top:1px solid var(--line);color:var(--dim);font-size:12px}
.empty{padding:18px;background:var(--panel);border:1px solid var(--line);border-radius:8px}
@media print{body{background:#fff;color:#000}}
`;
