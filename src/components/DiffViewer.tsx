import type { FileChange, FileDiffDocument, QuickViewResult } from '../types/filediff.ts';
import { formatBytes } from '../utils/format.ts';

interface DiffViewerProps {
  selectedChange: FileChange | null;
  document: FileDiffDocument | null;
  loading: boolean;
  quickView: { path: string; result: QuickViewResult } | null;
  onCloseQuickView: () => void;
}

export function DiffViewer({
  selectedChange,
  document,
  loading,
  quickView,
  onCloseQuickView,
}: DiffViewerProps) {
  const buildSubHeader = () => {
    if (!selectedChange) return '';
    const parts: string[] = [selectedChange.kindLabel];
    if (selectedChange.kind === 'added') {
      parts.push(formatBytes(selectedChange.newSize));
    } else if (selectedChange.kind === 'removed') {
      parts.push(formatBytes(selectedChange.oldSize));
    } else {
      parts.push(`${formatBytes(selectedChange.oldSize)} → ${formatBytes(selectedChange.newSize)}`);
    }

    if (document && document.hasContent) {
      parts.push(`+${document.addedLines} −${document.removedLines} lines`);
      parts.push(`${document.oldLineCount} → ${document.newLineCount} lines`);
      const enc = document.newEncoding || document.oldEncoding;
      if (enc) parts.push(enc);
      const le = document.newLineEnding || document.oldLineEnding;
      if (le) parts.push(le);
    }
    return parts.join(' · ');
  };

  return (
    <div className="flex flex-col h-full min-h-0 px-4 pt-2 pb-3 overflow-hidden">
      {/* Header */}
      <div className="shrink-0">
        {selectedChange ? (
          <>
            <div className="text-[13.5px] font-semibold text-[var(--app-fg)] break-all leading-snug">
              {selectedChange.path}
            </div>
            <div className="text-[11.5px] text-[var(--app-muted)] mt-0.5 tabular-nums">
              {buildSubHeader()}
            </div>
          </>
        ) : (
          <div className="text-[12px] text-[var(--app-muted)]">
            Select a changed file above to inspect its line-by-line diff.
          </div>
        )}

        {/* Document notes (line ending / encoding / trailing newline changes) */}
        {document && document.notes.length > 0 && (
          <div className="mt-2 space-y-1">
            {document.notes.map((note, idx) => (
              <div
                key={idx}
                className="text-[11.5px] text-[var(--kind-modified-fg)] bg-[var(--kind-modified-bg)] px-2.5 py-1 rounded"
              >
                {note}
              </div>
            ))}
          </div>
        )}

        {/* Unavailable reason */}
        {document && document.unavailableReason && (
          <div className="mt-2 text-[11.5px] italic text-[var(--app-muted)]">
            {document.unavailableReason}
          </div>
        )}

        {/* Quick View (F3) Drawer */}
        {quickView && (
          <div className="mt-2 p-2.5 rounded-md bg-[var(--app-sunken)] border border-[var(--app-border)]">
            <div className="flex items-center justify-between gap-2 mb-1.5">
              <span className="text-[11.5px] font-semibold text-[var(--app-fg)] truncate">
                Quick View (F3) — {quickView.path}{' '}
                {quickView.result.exists
                  ? quickView.result.isDirectory
                    ? '[dir]'
                    : `[${formatBytes(quickView.result.size)}]`
                  : '[not found]'}
              </span>
              <button
                type="button"
                onClick={onCloseQuickView}
                className="px-2 py-0.5 text-[11px] rounded text-[var(--app-muted)] hover:text-[var(--app-fg)] hover:bg-[var(--app-hover)] whitespace-nowrap shrink-0 cursor-pointer"
              >
                Close
              </button>
            </div>
            <pre className="font-mono-code text-[11.5px] leading-relaxed text-[var(--app-fg)] max-h-48 overflow-auto whitespace-pre-wrap break-words m-0 p-2 rounded bg-[var(--app-panel)] border border-[var(--app-border)]">
              {!quickView.result.exists
                ? `Not found on disk: ${quickView.path}`
                : quickView.result.previewText.length === 0
                  ? '(empty)'
                  : quickView.result.previewText +
                    (quickView.result.truncated ? '\n… (truncated, press F4 to open full file)' : '')}
            </pre>
          </div>
        )}
      </div>

      {/* Diff Lines */}
      <div className="flex-1 min-h-0 mt-2 overflow-y-auto rounded-md border border-[var(--app-border)] bg-[var(--app-sunken)]">
        {loading && (
          <div className="h-full flex items-center justify-center text-[12px] text-[var(--app-muted)] p-6">
            Computing diff…
          </div>
        )}

        {!loading && selectedChange && document && document.hasContent && document.hunks.length === 0 && (
          <div className="h-full flex items-center justify-center text-[12px] text-[var(--app-muted)] p-6 text-center">
            Nothing to show for this entry — its content did not change.
          </div>
        )}

        {!loading && !selectedChange && (
          <div className="h-full flex items-center justify-center text-[12px] text-[var(--app-muted)] p-6 text-center">
            No file selected.
          </div>
        )}

        {!loading && document && document.hasContent && document.hunks.length > 0 && (
          <div className="py-1">
            {document.hunks.map((hunk, hIdx) => (
              <div key={hIdx} className="mb-1 last:mb-0">
                <div className="font-mono-code text-[11.5px] text-[var(--diff-hunk-fg)] px-3 py-1.5 select-none">
                  {hunk.header}
                </div>
                <div>
                  {hunk.lines.map((line, lIdx) => {
                    const bgVar =
                      line.kind === 'added'
                        ? 'var(--diff-added-bg)'
                        : line.kind === 'removed'
                          ? 'var(--diff-removed-bg)'
                          : 'var(--diff-ctx-bg)';
                    const fgVar =
                      line.kind === 'added'
                        ? 'var(--diff-added-fg)'
                        : line.kind === 'removed'
                          ? 'var(--diff-removed-fg)'
                          : 'var(--diff-ctx-fg)';

                    return (
                      <div
                        key={lIdx}
                        style={{ backgroundColor: bgVar, color: fgVar }}
                        className="grid grid-cols-[46px_46px_18px_minmax(0,1fr)] items-start font-mono-code text-[12px] leading-[1.55] border-b border-transparent"
                      >
                        <span className="text-right pr-2 pt-0.5 text-[10.5px] text-[var(--diff-gutter-fg)] select-none">
                          {line.oldLineNumber ?? ''}
                        </span>
                        <span className="text-right pr-2 pt-0.5 text-[10.5px] text-[var(--diff-gutter-fg)] select-none">
                          {line.newLineNumber ?? ''}
                        </span>
                        <span className="text-center select-none">{line.marker}</span>
                        <span className="pr-3 whitespace-pre-wrap break-words">
                          {line.hasEmphasis ? (
                            <>
                              {line.prefix}
                              <span
                                style={{ backgroundColor: 'var(--diff-emphasis)' }}
                                className="rounded-[2px] font-semibold"
                              >
                                {line.emphasis}
                              </span>
                              {line.suffix}
                            </>
                          ) : (
                            line.text || '\u00A0'
                          )}
                        </span>
                      </div>
                    );
                  })}
                </div>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
