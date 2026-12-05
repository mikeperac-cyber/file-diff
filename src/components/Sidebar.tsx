import { useState } from 'react';
import { ArrowLeftRight, Check, ChevronDown, ChevronRight, Pin, Plus, Trash2 } from 'lucide-react';
import type { AppSettingsData, NoteItem, SnapshotSummary } from '../types/filediff.ts';
import { formatBytes, formatRelativeAge, formatSnapshotTime, leafName } from '../utils/format.ts';
import { DEFAULT_IGNORE_PATTERNS } from '../core/ignoreRules.ts';

interface SidebarProps {
  folderPath: string;
  onFolderPathChange: (val: string) => void;
  onFolderPathCommit: () => void;
  onOpenBrowse: () => void;
  secondPanelPath: string;
  onSecondPanelPathChange: (val: string) => void;
  onSwapPanels: () => void;
  onToggleFavorite: () => void;
  onSelectFavorite: (path: string) => void;
  onSelectRecent: (path: string) => void;
  isBusy: boolean;
  statusText: string;
  onTakeSnapshot: () => void;
  onCheckChanges: () => void;
  onNewFile: () => void;
  snapshots: SnapshotSummary[];
  storageBytes: number;
  selectedSnapshotId: string | null;
  baselineSnapshotId: string | null;
  onSelectSnapshot: (id: string) => void;
  onCompareWithPrevious: () => void;
  onSetAsBaseline: () => void;
  onSwapComparison: () => void;
  onDeleteSnapshot: () => void;
  onRefreshTimeline: () => void;
  notes: NoteItem[];
  onAddNote: (text: string, dueLocal: string | null) => Promise<void>;
  onToggleNote: (id: string) => Promise<void>;
  onDeleteNote: (id: string) => Promise<void>;
  onClearDoneNotes: () => Promise<void>;
  settings: AppSettingsData;
  onUpdateSettings: (patch: Partial<AppSettingsData>) => Promise<void>;
  onCleanupData: () => Promise<void>;
}

export function Sidebar({
  folderPath,
  onFolderPathChange,
  onFolderPathCommit,
  onOpenBrowse,
  secondPanelPath,
  onSecondPanelPathChange,
  onSwapPanels,
  onToggleFavorite,
  onSelectFavorite,
  onSelectRecent,
  isBusy,
  statusText,
  onTakeSnapshot,
  onCheckChanges,
  onNewFile,
  snapshots,
  storageBytes,
  selectedSnapshotId,
  baselineSnapshotId,
  onSelectSnapshot,
  onCompareWithPrevious,
  onSetAsBaseline,
  onSwapComparison,
  onDeleteSnapshot,
  onRefreshTimeline,
  notes,
  onAddNote,
  onToggleNote,
  onDeleteNote,
  onClearDoneNotes,
  settings,
  onUpdateSettings,
  onCleanupData,
}: SidebarProps) {
  const [newNoteText, setNewNoteText] = useState('');
  const [newNoteDue, setNewNoteDue] = useState('');
  const [selectedNoteId, setSelectedNoteId] = useState<string | null>(null);
  const [settingsExpanded, setSettingsExpanded] = useState(false);
  const [contextInput, setContextInput] = useState(String(settings.contextLines));
  const [keepInput, setKeepInput] = useState(String(settings.keepSnapshots));
  const [maxMbInput, setMaxMbInput] = useState(String(settings.maxContentMegabytes));
  const [ignoreInput, setIgnoreInput] = useState(settings.extraIgnorePatterns.join('\n'));

  const savedSnapshots = snapshots.filter((s) => !s.isLive);
  const selectedSnapshot = snapshots.find((s) => s.snapshotId === selectedSnapshotId) ?? null;
  const isFavorited = settings.favoriteRootPaths.some(
    (p) => p.toLowerCase() === folderPath.trim().toLowerCase()
  );

  const todayIso = new Date().toISOString().slice(0, 10);
  const openNotesCount = notes.filter((n) => !n.isDone).length;

  const handleAddNoteSubmit = async () => {
    if (!newNoteText.trim()) return;
    await onAddNote(newNoteText.trim(), newNoteDue || null);
    setNewNoteText('');
    setNewNoteDue('');
  };

  const formatNoteDue = (note: NoteItem) => {
    if (!note.dueLocal) return { label: null, overdue: false, today: false };
    if (!note.isDone && note.dueLocal < todayIso) {
      return { label: `Overdue · ${note.dueLocal}`, overdue: true, today: false };
    }
    if (!note.isDone && note.dueLocal === todayIso) {
      return { label: 'Due today', overdue: false, today: true };
    }
    return { label: `Due ${note.dueLocal}`, overdue: false, today: false };
  };

  return (
    <aside className="h-full overflow-y-auto px-4 py-4 space-y-5 bg-[var(--app-bg)] select-none">
      {/* FOLDER */}
      <section>
        <div className="text-[11px] font-semibold tracking-wider text-[var(--app-muted)] mb-2">
          Folder
        </div>
        <div className="flex gap-2">
          <input
            type="text"
            value={folderPath}
            onChange={(e) => onFolderPathChange(e.target.value)}
            onKeyDown={(e) => e.key === 'Enter' && onFolderPathCommit()}
            title="The folder to watch — type a path and press Enter"
            className="flex-1 min-w-0 rounded-md border border-[var(--app-border-strong)] bg-[var(--app-sunken)] px-2.5 py-1.5 font-mono-code text-[12px] text-[var(--app-fg)] outline-none focus:border-[var(--app-accent)]"
          />
          <button
            type="button"
            onClick={onOpenBrowse}
            className="px-3 py-1.5 rounded-md border border-[var(--app-border-strong)] bg-[var(--app-panel-alt)] text-[12px] text-[var(--app-fg)] hover:bg-[var(--app-hover)] whitespace-nowrap shrink-0 cursor-pointer"
          >
            Browse…
          </button>
        </div>
        <div className="mt-1.5 text-[11.5px] text-[var(--app-muted)] truncate">
          Watching: <span className="text-[var(--app-fg)]">{leafName(folderPath) || '—'}</span>
        </div>

        {settings.recentFolders.length > 0 && (
          <div className="mt-3">
            <div className="text-[11px] font-semibold tracking-wider text-[var(--app-muted)] mb-1">
              Recent
            </div>
            <div className="max-h-24 overflow-y-auto space-y-0.5">
              {settings.recentFolders.map((recent) => (
                <button
                  key={recent}
                  type="button"
                  onClick={() => onSelectRecent(recent)}
                  className="w-full text-left px-2 py-1 rounded font-mono-code text-[11.5px] text-[var(--app-muted)] hover:text-[var(--app-fg)] hover:bg-[var(--app-hover)] truncate cursor-pointer"
                  title={recent}
                >
                  {recent}
                </button>
              ))}
            </div>
          </div>
        )}
      </section>

      {/* COMMANDER */}
      <section>
        <div className="text-[11px] font-semibold tracking-wider text-[var(--app-muted)] mb-1">
          Commander
        </div>
        <div className="text-[11.5px] text-[var(--app-muted)] mb-1.5">Second panel (F5/F6 target)</div>
        <div className="flex gap-2">
          <input
            type="text"
            value={secondPanelPath}
            onChange={(e) => onSecondPanelPathChange(e.target.value)}
            placeholder="Passive panel path…"
            className="flex-1 min-w-0 rounded-md border border-[var(--app-border-strong)] bg-[var(--app-sunken)] px-2.5 py-1.5 font-mono-code text-[12px] text-[var(--app-fg)] outline-none focus:border-[var(--app-accent)]"
          />
          <button
            type="button"
            onClick={onSwapPanels}
            title="Swap panels (Ctrl+U)"
            className="px-2.5 py-1.5 rounded-md border border-[var(--app-border-strong)] bg-[var(--app-panel-alt)] text-[var(--app-fg)] hover:bg-[var(--app-hover)] shrink-0 cursor-pointer"
          >
            <ArrowLeftRight className="w-3.5 h-3.5" />
          </button>
        </div>

        <div className="mt-2">
          <button
            type="button"
            onClick={onToggleFavorite}
            className="inline-flex items-center gap-1.5 px-2 py-1 rounded text-[11.5px] text-[var(--app-muted)] hover:text-[var(--app-fg)] hover:bg-[var(--app-hover)] cursor-pointer"
          >
            <Pin className="w-3 h-3" />
            {isFavorited ? 'Unpin favorite (Ctrl+D)' : 'Pin favorite (Ctrl+D)'}
          </button>
        </div>

        {settings.favoriteRootPaths.length > 0 && (
          <div className="mt-1 max-h-20 overflow-y-auto space-y-0.5">
            {settings.favoriteRootPaths.map((fav) => (
              <button
                key={fav}
                type="button"
                onClick={() => onSelectFavorite(fav)}
                className="w-full text-left px-2 py-1 rounded font-mono-code text-[11.5px] text-[var(--app-muted)] hover:text-[var(--app-fg)] hover:bg-[var(--app-hover)] truncate cursor-pointer"
                title={fav}
              >
                {fav}
              </button>
            ))}
          </div>
        )}
      </section>

      {/* PRIMARY ACTIONS */}
      <section>
        <div className="flex flex-wrap gap-2">
          <button
            type="button"
            disabled={isBusy || !folderPath.trim()}
            onClick={onTakeSnapshot}
            className="px-4 py-1.5 rounded-md bg-[var(--app-accent)] text-[12.5px] font-medium text-white hover:bg-[var(--app-accent-hover)] disabled:opacity-50 whitespace-nowrap cursor-pointer"
          >
            Take snapshot
          </button>
          <button
            type="button"
            disabled={isBusy || savedSnapshots.length === 0}
            onClick={onCheckChanges}
            className="px-3.5 py-1.5 rounded-md border border-[var(--app-border-strong)] bg-[var(--app-panel-alt)] text-[12.5px] text-[var(--app-fg)] hover:bg-[var(--app-hover)] disabled:opacity-45 whitespace-nowrap cursor-pointer"
          >
            Check changes
          </button>
          <button
            type="button"
            disabled={isBusy || !folderPath.trim()}
            onClick={onNewFile}
            title="Create or edit a file in the watched folder"
            className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-md border border-[var(--app-border)] bg-transparent text-[12px] text-[var(--app-muted)] hover:text-[var(--app-fg)] hover:bg-[var(--app-hover)] disabled:opacity-45 whitespace-nowrap cursor-pointer"
          >
            <Plus className="w-3.5 h-3.5" />
            New file
          </button>
        </div>

        {isBusy && (
          <div className="mt-2.5 h-1 w-full rounded overflow-hidden bg-[var(--app-sunken)]">
            <div className="h-full w-1/2 bg-[var(--app-accent)] animate-pulse" />
          </div>
        )}

        <p className="mt-2 text-[11.5px] text-[var(--app-muted)] leading-snug select-text">
          {statusText}
        </p>
      </section>

      {/* SNAPSHOTS */}
      <section>
        <div className="text-[11px] font-semibold tracking-wider text-[var(--app-muted)] mb-1">
          Snapshots
        </div>
        <div className="text-[11.5px] text-[var(--app-muted)] mb-2 tabular-nums">
          {formatBytes(storageBytes)} stored · {savedSnapshots.length}{' '}
          {savedSnapshots.length === 1 ? 'snapshot' : 'snapshots'}
        </div>

        {snapshots.length === 0 ? (
          <p className="text-[11.5px] text-[var(--app-muted)] leading-relaxed">
            No snapshots yet for this folder. Press Take snapshot to record a baseline.
          </p>
        ) : (
          <div className="max-h-72 overflow-y-auto space-y-1.5 pr-0.5">
            {snapshots.map((snap) => {
              const isTarget = snap.snapshotId === selectedSnapshotId;
              const isBaseline = snap.snapshotId === baselineSnapshotId;
              return (
                <button
                  key={snap.snapshotId}
                  type="button"
                  onClick={() => onSelectSnapshot(snap.snapshotId)}
                  className={`w-full text-left px-2.5 py-2 rounded-md border transition-colors cursor-pointer ${
                    isTarget
                      ? 'border-[var(--app-accent)] bg-[var(--app-selected)]'
                      : 'border-[var(--app-border)] bg-[var(--app-panel)] hover:bg-[var(--app-hover)]'
                  }`}
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <div className="text-[12.5px] font-semibold text-[var(--app-fg)] truncate tabular-nums">
                        {formatSnapshotTime(snap)}
                      </div>
                      <div className="text-[11px] text-[var(--app-muted)]">
                        {formatRelativeAge(snap.createdAtUtc, snap.isLive)}
                      </div>
                      <div className="text-[11px] text-[var(--app-muted)] mt-0.5 tabular-nums truncate">
                        {snap.isLive
                          ? `${formatBytes(snap.capturedBytes)} captured`
                          : `${(snap.durationMs / 1000).toFixed(1)}s · ${formatBytes(
                              snap.capturedBytes
                            )} captured`}
                      </div>
                    </div>
                    <div className="flex items-center gap-1 shrink-0 pt-0.5">
                      {isTarget && (
                        <span className="px-1.5 py-0.5 rounded bg-[var(--app-accent)] text-[9.5px] font-bold tracking-wide text-white">
                          TARGET
                        </span>
                      )}
                      {isBaseline && (
                        <span className="px-1.5 py-0.5 rounded border border-[var(--app-border-strong)] bg-[var(--app-panel-alt)] text-[9.5px] font-bold tracking-wide text-[var(--app-muted)]">
                          BASELINE
                        </span>
                      )}
                    </div>
                  </div>
                </button>
              );
            })}
          </div>
        )}

        <div className="flex flex-wrap gap-x-2 gap-y-1 mt-2">
          <button
            type="button"
            disabled={savedSnapshots.length === 0}
            onClick={onCompareWithPrevious}
            className="px-1.5 py-1 rounded text-[11.5px] text-[var(--app-muted)] hover:text-[var(--app-fg)] hover:bg-[var(--app-hover)] disabled:opacity-40 cursor-pointer"
          >
            Compare with previous
          </button>
          <button
            type="button"
            disabled={!selectedSnapshot}
            onClick={onSetAsBaseline}
            className="px-1.5 py-1 rounded text-[11.5px] text-[var(--app-muted)] hover:text-[var(--app-fg)] hover:bg-[var(--app-hover)] disabled:opacity-40 cursor-pointer"
          >
            Set as baseline
          </button>
          <button
            type="button"
            disabled={!baselineSnapshotId || !selectedSnapshotId}
            onClick={onSwapComparison}
            className="px-1.5 py-1 rounded text-[11.5px] text-[var(--app-muted)] hover:text-[var(--app-fg)] hover:bg-[var(--app-hover)] disabled:opacity-40 cursor-pointer"
          >
            Swap
          </button>
          <button
            type="button"
            disabled={!selectedSnapshot || selectedSnapshot.isLive}
            onClick={onDeleteSnapshot}
            className="px-1.5 py-1 rounded text-[11.5px] text-[var(--app-muted)] hover:text-[var(--app-danger)] hover:bg-[var(--app-hover)] disabled:opacity-40 cursor-pointer"
          >
            Delete
          </button>
          <button
            type="button"
            disabled={isBusy}
            onClick={onRefreshTimeline}
            className="px-1.5 py-1 rounded text-[11.5px] text-[var(--app-muted)] hover:text-[var(--app-fg)] hover:bg-[var(--app-hover)] disabled:opacity-40 cursor-pointer"
          >
            Refresh
          </button>
        </div>
      </section>

      {/* NOTES */}
      <section className="rounded-lg border border-[var(--app-border)] bg-[var(--app-panel)] p-3">
        <div className="flex items-center justify-between gap-2 mb-2">
          <span className="text-[11px] font-semibold tracking-wider text-[var(--app-muted)] tabular-nums">
            Notes ({openNotesCount})
          </span>
          <button
            type="button"
            disabled={!notes.some((n) => n.isDone)}
            onClick={onClearDoneNotes}
            className="px-1.5 py-0.5 rounded text-[11px] text-[var(--app-muted)] hover:text-[var(--app-fg)] hover:bg-[var(--app-hover)] disabled:opacity-40 cursor-pointer"
          >
            Clear done
          </button>
        </div>

        <div className="flex gap-1.5">
          <input
            type="text"
            value={newNoteText}
            onChange={(e) => setNewNoteText(e.target.value)}
            onKeyDown={(e) => e.key === 'Enter' && handleAddNoteSubmit()}
            placeholder="Note or to-do…"
            className="flex-1 min-w-0 rounded-md border border-[var(--app-border-strong)] bg-[var(--app-sunken)] px-2.5 py-1 text-[12px] text-[var(--app-fg)] outline-none focus:border-[var(--app-accent)]"
          />
          <button
            type="button"
            disabled={!newNoteText.trim()}
            onClick={handleAddNoteSubmit}
            className="px-3 py-1 rounded-md border border-[var(--app-border-strong)] bg-[var(--app-panel-alt)] text-[12px] text-[var(--app-fg)] hover:bg-[var(--app-hover)] disabled:opacity-45 cursor-pointer"
          >
            Add
          </button>
        </div>

        <div className="flex items-center gap-2 mt-2">
          <span className="text-[11px] text-[var(--app-muted)] shrink-0">Reminder:</span>
          <input
            type="date"
            value={newNoteDue}
            onChange={(e) => setNewNoteDue(e.target.value)}
            className="flex-1 min-w-0 rounded-md border border-[var(--app-border)] bg-[var(--app-sunken)] px-2 py-1 text-[11.5px] text-[var(--app-fg)] outline-none focus:border-[var(--app-accent)]"
          />
        </div>

        {notes.length > 0 && (
          <div className="mt-2.5 max-h-44 overflow-y-auto space-y-1">
            {notes.map((note) => {
              const due = formatNoteDue(note);
              const selected = note.id === selectedNoteId;
              return (
                <button
                  key={note.id}
                  type="button"
                  onClick={() => setSelectedNoteId(note.id)}
                  onDoubleClick={() => onToggleNote(note.id)}
                  className={`w-full text-left px-2 py-1.5 rounded border transition-colors cursor-pointer ${
                    selected
                      ? 'border-[var(--app-accent)] bg-[var(--app-selected)]'
                      : 'border-transparent hover:bg-[var(--app-hover)]'
                  }`}
                >
                  <div
                    className={`text-[12px] leading-snug break-words ${
                      note.isDone ? 'line-through text-[var(--app-muted)]' : 'text-[var(--app-fg)]'
                    }`}
                  >
                    {note.isDone ? '✓ ' : ''}
                    {note.text}
                  </div>
                  {due.label && (
                    <div
                      className={`text-[10.5px] mt-0.5 tabular-nums ${
                        due.overdue
                          ? 'text-[var(--app-danger)] font-semibold'
                          : due.today
                            ? 'text-[var(--app-accent)] font-medium'
                            : 'text-[var(--app-muted)]'
                      }`}
                    >
                      {due.label}
                    </div>
                  )}
                </button>
              );
            })}
          </div>
        )}

        <div className="flex gap-2 mt-2 pt-2 border-t border-[var(--app-border)]">
          <button
            type="button"
            disabled={!selectedNoteId}
            onClick={() => selectedNoteId && onToggleNote(selectedNoteId)}
            className="inline-flex items-center gap-1 px-2 py-1 rounded text-[11.5px] text-[var(--app-muted)] hover:text-[var(--app-fg)] hover:bg-[var(--app-hover)] disabled:opacity-40 cursor-pointer"
          >
            <Check className="w-3 h-3" />
            Done
          </button>
          <button
            type="button"
            disabled={!selectedNoteId}
            onClick={() => {
              if (!selectedNoteId) return;
              onDeleteNote(selectedNoteId);
              setSelectedNoteId(null);
            }}
            className="inline-flex items-center gap-1 px-2 py-1 rounded text-[11.5px] text-[var(--app-muted)] hover:text-[var(--app-danger)] hover:bg-[var(--app-hover)] disabled:opacity-40 cursor-pointer"
          >
            <Trash2 className="w-3 h-3" />
            Delete
          </button>
        </div>
      </section>

      {/* SETTINGS */}
      <section>
        <button
          type="button"
          onClick={() => setSettingsExpanded((v) => !v)}
          className="inline-flex items-center gap-1 px-1.5 py-1 rounded text-[12px] font-medium text-[var(--app-muted)] hover:text-[var(--app-fg)] hover:bg-[var(--app-hover)] cursor-pointer"
        >
          {settingsExpanded ? <ChevronDown className="w-3.5 h-3.5" /> : <ChevronRight className="w-3.5 h-3.5" />}
          Settings
        </button>

        {settingsExpanded && (
          <div className="mt-2 space-y-3 pl-1">
            <label className="flex items-center gap-2 text-[12px] text-[var(--app-fg)] cursor-pointer">
              <input
                type="checkbox"
                checked={settings.captureContent}
                onChange={(e) => onUpdateSettings({ captureContent: e.target.checked })}
                className="accent-[var(--app-accent)]"
              />
              Capture file content (enables line-by-line diffs)
            </label>

            <label className="flex items-center gap-2 text-[12px] text-[var(--app-fg)] cursor-pointer">
              <input
                type="checkbox"
                checked={settings.includeHiddenFiles}
                onChange={(e) => onUpdateSettings({ includeHiddenFiles: e.target.checked })}
                className="accent-[var(--app-accent)]"
              />
              Include hidden and system files
            </label>

            <div className="grid grid-cols-[1fr_72px] gap-y-2 gap-x-2 items-center pt-1">
              <span className="text-[11.5px] text-[var(--app-muted)]">Diff context lines</span>
              <input
                type="number"
                min={0}
                max={20}
                value={contextInput}
                onChange={(e) => setContextInput(e.target.value)}
                onBlur={() => onUpdateSettings({ contextLines: Number(contextInput) || 3 })}
                className="rounded border border-[var(--app-border-strong)] bg-[var(--app-sunken)] px-2 py-1 text-right font-mono-code text-[12px] text-[var(--app-fg)]"
              />

              <span className="text-[11.5px] text-[var(--app-muted)]">Keep this many snapshots</span>
              <input
                type="number"
                min={1}
                max={200}
                value={keepInput}
                onChange={(e) => setKeepInput(e.target.value)}
                onBlur={() => onUpdateSettings({ keepSnapshots: Number(keepInput) || 30 })}
                className="rounded border border-[var(--app-border-strong)] bg-[var(--app-sunken)] px-2 py-1 text-right font-mono-code text-[12px] text-[var(--app-fg)]"
              />

              <span className="text-[11.5px] text-[var(--app-muted)]">Capture content up to (MB)</span>
              <input
                type="number"
                min={1}
                max={50}
                value={maxMbInput}
                onChange={(e) => setMaxMbInput(e.target.value)}
                onBlur={() => onUpdateSettings({ maxContentMegabytes: Number(maxMbInput) || 5 })}
                className="rounded border border-[var(--app-border-strong)] bg-[var(--app-sunken)] px-2 py-1 text-right font-mono-code text-[12px] text-[var(--app-fg)]"
              />
            </div>

            <div>
              <div className="text-[11px] font-semibold tracking-wider text-[var(--app-muted)] mb-1">
                Extra ignore rules
              </div>
              <textarea
                rows={3}
                value={ignoreInput}
                onChange={(e) => setIgnoreInput(e.target.value)}
                onBlur={() =>
                  onUpdateSettings({
                    extraIgnorePatterns: ignoreInput
                      .split(/\r?\n/)
                      .map((l) => l.trim())
                      .filter(Boolean),
                  })
                }
                placeholder="One glob per line, e.g. *.log or coverage/"
                className="w-full rounded-md border border-[var(--app-border-strong)] bg-[var(--app-sunken)] p-2 font-mono-code text-[11.5px] text-[var(--app-fg)] outline-none focus:border-[var(--app-accent)]"
              />
              <div className="mt-1 text-[11px] text-[var(--app-muted)] tabular-nums">
                {DEFAULT_IGNORE_PATTERNS.length} built-in rules + {settings.extraIgnorePatterns.length} extra
              </div>
            </div>

            <div className="flex gap-2">
              <button
                type="button"
                onClick={onCleanupData}
                className="px-2.5 py-1 rounded text-[11.5px] border border-[var(--app-border)] text-[var(--app-muted)] hover:text-[var(--app-fg)] hover:bg-[var(--app-hover)] cursor-pointer"
              >
                Clean up data
              </button>
            </div>
          </div>
        )}
      </section>
    </aside>
  );
}
