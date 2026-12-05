import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type {
  AppSettingsData,
  ChangeKind,
  DiffResult,
  FileChange,
  FileDiffDocument,
  NoteItem,
  QuickViewResult,
  SnapshotSummary,
  WorkspaceFolderEntry,
} from './types/filediff.ts';
import {
  formatBytes,
  formatCompareLabel,
  formatTimestampCompact,
  leafName,
  triggerFileDownload,
} from './utils/format.ts';
import { Sidebar } from './components/Sidebar.tsx';
import { DiffViewer } from './components/DiffViewer.tsx';
import {
  ConfirmModal,
  FileEditorModal,
  FolderBrowserModal,
  PromptModal,
} from './components/Modals.tsx';

async function api<T>(url: string, options?: RequestInit): Promise<T> {
  const res = await fetch(url, {
    headers: { 'Content-Type': 'application/json' },
    ...options,
  });
  const data = await res.json();
  if (!res.ok) {
    throw new Error(data?.error || data?.message || `Request failed (${res.status})`);
  }
  return data as T;
}

export default function App() {
  const [settings, setSettings] = useState<AppSettingsData | null>(null);
  const [folders, setFolders] = useState<WorkspaceFolderEntry[]>([]);
  const [folderPath, setFolderPath] = useState('');
  const [secondPanelPath, setSecondPanelPath] = useState('');
  const [snapshots, setSnapshots] = useState<SnapshotSummary[]>([]);
  const [storageBytes, setStorageBytes] = useState(0);
  const [selectedSnapshotId, setSelectedSnapshotId] = useState<string | null>(null);
  const [baselineSnapshotId, setBaselineSnapshotId] = useState<string | null>(null);

  const [diff, setDiff] = useState<DiffResult | null>(null);
  const [selectedChangePath, setSelectedChangePath] = useState<string | null>(null);
  const [document, setDocument] = useState<FileDiffDocument | null>(null);
  const [docLoading, setDocLoading] = useState(false);

  const [notes, setNotes] = useState<NoteItem[]>([]);
  const [isBusy, setIsBusy] = useState(false);
  const [statusText, setStatusText] = useState('Loading workspace…');

  // Filters
  const [showAdded, setShowAdded] = useState(true);
  const [showModified, setShowModified] = useState(true);
  const [showRemoved, setShowRemoved] = useState(true);
  const [showMoved, setShowMoved] = useState(true);
  const [filterText, setFilterText] = useState('');

  // QuickView & Modals
  const [quickView, setQuickView] = useState<{ path: string; result: QuickViewResult } | null>(null);
  const [browseOpen, setBrowseOpen] = useState(false);
  const [promptModal, setPromptModal] = useState<{
    title: string;
    label: string;
    initialValue: string;
    confirmLabel: string;
    onConfirm: (val: string) => void;
  } | null>(null);
  const [confirmModal, setConfirmModal] = useState<{
    title: string;
    message: string;
    confirmLabel: string;
    danger?: boolean;
    onConfirm: () => void;
  } | null>(null);
  const [editorModal, setEditorModal] = useState<{
    relativePath: string;
    content: string;
    isNewFile: boolean;
  } | null>(null);

  // Resizable splitters
  const [sidebarWidth, setSidebarWidth] = useState(364);
  const [changesPanePct, setChangesPanePct] = useState(46);
  const rightPaneRef = useRef<HTMLDivElement>(null);

  // Apply light/dark theme to <html>
  useEffect(() => {
    const theme = settings?.appTheme ?? 'Dark';
    const root = window.document.documentElement;
    if (theme === 'Dark') root.classList.add('dark');
    else root.classList.remove('dark');
  }, [settings?.appTheme]);

  const runComparison = useCallback(
    async (folder: string, baseId: string | null, targetId: string | null, contextLines?: number) => {
      if (!targetId) {
        setDiff(null);
        setSelectedChangePath(null);
        setDocument(null);
        return;
      }
      try {
        const res = await api<{ diff: DiffResult }>('/api/compare', {
          method: 'POST',
          body: JSON.stringify({
            folder,
            baselineId: baseId,
            targetId,
            contextLines,
          }),
        });
        setDiff(res.diff);
        setSelectedChangePath((prev) => {
          if (prev && res.diff.changes.some((c) => c.path === prev)) return prev;
          return res.diff.changes[0]?.path ?? null;
        });
      } catch (err) {
        setStatusText(err instanceof Error ? err.message : 'Comparison failed');
      }
    },
    []
  );

  const loadFolderTimeline = useCallback(
    async (targetFolder: string, preferredTargetId?: string | null) => {
      try {
        const res = await api<{
          folder: string;
          snapshots: SnapshotSummary[];
          storageBytes: number;
        }>(`/api/timeline?folder=${encodeURIComponent(targetFolder)}`);

        setFolderPath(res.folder);
        setSnapshots(res.snapshots);
        setStorageBytes(res.storageBytes);

        const nextTarget =
          preferredTargetId && res.snapshots.some((s) => s.snapshotId === preferredTargetId)
            ? preferredTargetId
            : (res.snapshots[0]?.snapshotId ?? null);

        const nextBaseline =
          res.snapshots.length >= 2 ? res.snapshots[1].snapshotId : null;

        setSelectedSnapshotId(nextTarget);
        setBaselineSnapshotId(nextBaseline);

        if (nextTarget) {
          await runComparison(res.folder, nextBaseline, nextTarget);
        } else {
          setDiff(null);
          setSelectedChangePath(null);
          setDocument(null);
        }
      } catch (err) {
        setStatusText(err instanceof Error ? err.message : 'Could not open folder');
      }
    },
    [runComparison]
  );

  // Initial bootstrap
  useEffect(() => {
    let active = true;
    (async () => {
      try {
        const data = await api<{
          settings: AppSettingsData;
          folders: WorkspaceFolderEntry[];
          notes: NoteItem[];
          timeline: { snapshots: SnapshotSummary[]; storageBytes: number };
        }>('/api/bootstrap');

        if (!active) return;
        setSettings(data.settings);
        setFolders(data.folders);
        setNotes(data.notes);
        setFolderPath(data.settings.lastRootPath);
        setSecondPanelPath(data.settings.secondPanelPath);
        setSnapshots(data.timeline.snapshots);
        setStorageBytes(data.timeline.storageBytes);

        const snaps = data.timeline.snapshots;
        const targetId = snaps[0]?.snapshotId ?? null;
        const baseId = snaps.length >= 2 ? snaps[1].snapshotId : null;
        setSelectedSnapshotId(targetId);
        setBaselineSnapshotId(baseId);

        const savedCount = snaps.filter((s) => !s.isLive).length;
        if (snaps[0]?.isLive) {
          setStatusText(
            `Live scan ready · ${snaps[0].fileCount} files · ${formatBytes(snaps[0].totalBytes)}`
          );
        } else {
          setStatusText(
            `Loaded ${savedCount} saved snapshot(s) for ${leafName(data.settings.lastRootPath)}.`
          );
        }

        if (targetId) {
          await runComparison(data.settings.lastRootPath, baseId, targetId, data.settings.contextLines);
        }
      } catch (err) {
        if (active) {
          setStatusText(err instanceof Error ? err.message : 'Failed to initialize FileDiff');
        }
      }
    })();
    return () => {
      active = false;
    };
  }, [runComparison]);

  // Selected change object
  const filteredChanges = useMemo(() => {
    if (!diff) return [];
    const q = filterText.trim().toLowerCase();
    return diff.changes.filter((c) => {
      if (c.kind === 'added' && !showAdded) return false;
      if (c.kind === 'modified' && !showModified) return false;
      if (c.kind === 'removed' && !showRemoved) return false;
      if (c.kind === 'moved' && !showMoved) return false;
      if (q) {
        const matchPath = c.path.toLowerCase().includes(q);
        const matchOld = c.oldPath ? c.oldPath.toLowerCase().includes(q) : false;
        if (!matchPath && !matchOld) return false;
      }
      return true;
    });
  }, [diff, showAdded, showModified, showRemoved, showMoved, filterText]);

  const selectedChange = useMemo(() => {
    if (!diff || !selectedChangePath) return null;
    return diff.changes.find((c) => c.path === selectedChangePath) ?? null;
  }, [diff, selectedChangePath]);

  // Load diff document whenever selectedChange changes
  useEffect(() => {
    if (!selectedChange || !folderPath) {
      setDocument(null);
      return;
    }
    let cancelled = false;
    setDocLoading(true);
    api<{ document: FileDiffDocument }>('/api/diff-document', {
      method: 'POST',
      body: JSON.stringify({
        folder: folderPath,
        change: selectedChange,
        contextLines: settings?.contextLines ?? 3,
      }),
    })
      .then((res) => {
        if (!cancelled) setDocument(res.document);
      })
      .catch(() => {
        if (!cancelled) setDocument(null);
      })
      .finally(() => {
        if (!cancelled) setDocLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [selectedChange, folderPath, settings?.contextLines]);

  const updateSettings = useCallback(async (patch: Partial<AppSettingsData>) => {
    const res = await api<{ settings: AppSettingsData }>('/api/settings', {
      method: 'POST',
      body: JSON.stringify(patch),
    });
    setSettings(res.settings);
  }, []);

  const handleCapture = useCallback(
    async (save: boolean) => {
      if (!folderPath.trim() || isBusy) return;
      setIsBusy(true);
      setStatusText(save ? 'Taking snapshot…' : 'Scanning live changes…');
      try {
        const res = await api<{
          folder: string;
          manifest: { snapshotId: string; fileCount: number; totalBytes: number; durationMs: number };
          snapshots: SnapshotSummary[];
          storageBytes: number;
          settings: AppSettingsData;
        }>('/api/snapshot', {
          method: 'POST',
          body: JSON.stringify({ folder: folderPath, save }),
        });

        setFolderPath(res.folder);
        setSnapshots(res.snapshots);
        setStorageBytes(res.storageBytes);
        setSettings(res.settings);

        const targetId = res.manifest.snapshotId;
        const baseId = res.snapshots.length >= 2 ? res.snapshots[1].snapshotId : null;
        setSelectedSnapshotId(targetId);
        setBaselineSnapshotId(baseId);
        await runComparison(res.folder, baseId, targetId, res.settings.contextLines);

        const sec = (res.manifest.durationMs / 1000).toFixed(1);
        setStatusText(
          `${save ? 'Snapshot saved' : 'Live scan finished'} · ${res.manifest.fileCount} files · ${formatBytes(
            res.manifest.totalBytes
          )} · ${sec}s`
        );
      } catch (err) {
        setStatusText(err instanceof Error ? err.message : 'Scan failed');
      } finally {
        setIsBusy(false);
      }
    },
    [folderPath, isBusy, runComparison]
  );

  // Commander handlers
  const handleQuickView = useCallback(async () => {
    if (!selectedChange || !folderPath) return;
    try {
      const res = await api<{ view: QuickViewResult }>('/api/commander/quickview', {
        method: 'POST',
        body: JSON.stringify({ folder: folderPath, relativePath: selectedChange.path }),
      });
      setQuickView({ path: selectedChange.path, result: res.view });
    } catch (err) {
      setStatusText(err instanceof Error ? err.message : 'Quick view failed');
    }
  }, [selectedChange, folderPath]);

  const handleOpenEdit = useCallback(async () => {
    if (!selectedChange || !folderPath) return;
    try {
      const res = await api<{ content: string; exists: boolean; isBinary: boolean }>(
        '/api/commander/read',
        {
          method: 'POST',
          body: JSON.stringify({ folder: folderPath, relativePath: selectedChange.path }),
        }
      );
      if (!res.exists) {
        setStatusText(`No longer on disk: ${selectedChange.path}`);
        return;
      }
      if (res.isBinary) {
        setStatusText(`Cannot edit binary file: ${selectedChange.path}`);
        return;
      }
      setEditorModal({
        relativePath: selectedChange.path,
        content: res.content,
        isNewFile: false,
      });
    } catch (err) {
      setStatusText(err instanceof Error ? err.message : 'Open failed');
    }
  }, [selectedChange, folderPath]);

  const handleCopyToSecondPanel = useCallback(async () => {
    if (!selectedChange || !folderPath) return;
    if (!secondPanelPath.trim()) {
      setStatusText('Set a Second panel folder first to copy files.');
      return;
    }
    try {
      const res = await api<{ ok: boolean; message: string }>('/api/commander/copy', {
        method: 'POST',
        body: JSON.stringify({
          folder: folderPath,
          relativePath: selectedChange.path,
          destinationFolder: secondPanelPath,
        }),
      });
      setStatusText(res.message);
    } catch (err) {
      setStatusText(err instanceof Error ? err.message : 'Copy failed');
    }
  }, [selectedChange, folderPath, secondPanelPath]);

  const handleMoveToSecondPanel = useCallback(async () => {
    if (!selectedChange || !folderPath) return;
    if (!secondPanelPath.trim()) {
      setStatusText('Set a Second panel folder first to move files.');
      return;
    }
    try {
      const res = await api<{ ok: boolean; message: string }>('/api/commander/move', {
        method: 'POST',
        body: JSON.stringify({
          folder: folderPath,
          relativePath: selectedChange.path,
          destinationFolder: secondPanelPath,
        }),
      });
      setStatusText(res.message);
      if (res.ok) await handleCapture(false);
    } catch (err) {
      setStatusText(err instanceof Error ? err.message : 'Move failed');
    }
  }, [selectedChange, folderPath, secondPanelPath, handleCapture]);

  const handleRenameSelected = useCallback(() => {
    if (!selectedChange || !folderPath) return;
    const currentLeaf = leafName(selectedChange.path);
    setPromptModal({
      title: 'Rename',
      label: `Rename ${selectedChange.path} to:`,
      initialValue: currentLeaf,
      confirmLabel: 'Rename',
      onConfirm: async (nextName) => {
        setPromptModal(null);
        try {
          const res = await api<{ ok: boolean; message: string }>('/api/commander/rename', {
            method: 'POST',
            body: JSON.stringify({
              folder: folderPath,
              relativePath: selectedChange.path,
              newName: nextName,
            }),
          });
          setStatusText(res.message);
          if (res.ok) await handleCapture(false);
        } catch (err) {
          setStatusText(err instanceof Error ? err.message : 'Rename failed');
        }
      },
    });
  }, [selectedChange, folderPath, handleCapture]);

  const handleMkdir = useCallback(() => {
    if (!folderPath) return;
    setPromptModal({
      title: 'New folder (F7)',
      label: 'Folder name (relative to watched folder):',
      initialValue: 'NewFolder',
      confirmLabel: 'Create folder',
      onConfirm: async (name) => {
        setPromptModal(null);
        try {
          const res = await api<{ ok: boolean; message: string }>('/api/commander/mkdir', {
            method: 'POST',
            body: JSON.stringify({ folder: folderPath, relativePath: name }),
          });
          setStatusText(res.message);
        } catch (err) {
          setStatusText(err instanceof Error ? err.message : 'Mkdir failed');
        }
      },
    });
  }, [folderPath]);

  const handleDeleteSelectedDisk = useCallback(() => {
    if (!selectedChange || !folderPath) return;
    setConfirmModal({
      title: 'FileDiff — Delete (F8)',
      message: `Permanently delete from disk?\n\n${selectedChange.path}\n\nThis removes the live file from the watched folder (snapshots remain untouched).`,
      confirmLabel: 'Delete file',
      danger: true,
      onConfirm: async () => {
        setConfirmModal(null);
        try {
          const res = await api<{ ok: boolean; message: string }>('/api/commander/delete', {
            method: 'POST',
            body: JSON.stringify({
              folder: folderPath,
              relativePath: selectedChange.path,
              recursive: true,
            }),
          });
          setStatusText(res.message);
          if (res.ok) await handleCapture(false);
        } catch (err) {
          setStatusText(err instanceof Error ? err.message : 'Delete failed');
        }
      },
    });
  }, [selectedChange, folderPath, handleCapture]);

  const handleSwapPanels = useCallback(async () => {
    if (!secondPanelPath.trim()) {
      setSecondPanelPath(folderPath.trim());
      await updateSettings({ secondPanelPath: folderPath.trim() });
      setStatusText('Second panel set. Choose another folder in Folder to compare, Ctrl+U swaps.');
      return;
    }
    const current = folderPath.trim();
    const next = secondPanelPath.trim();
    setSecondPanelPath(current);
    await updateSettings({ secondPanelPath: current, lastRootPath: next });
    await loadFolderTimeline(next);
  }, [folderPath, secondPanelPath, updateSettings, loadFolderTimeline]);

  const handleToggleFavorite = useCallback(async () => {
    if (!settings || !folderPath.trim()) return;
    const trimmed = folderPath.trim();
    const exists = settings.favoriteRootPaths.some((p) => p.toLowerCase() === trimmed.toLowerCase());
    const nextFavs = exists
      ? settings.favoriteRootPaths.filter((p) => p.toLowerCase() !== trimmed.toLowerCase())
      : [trimmed, ...settings.favoriteRootPaths];
    await updateSettings({ favoriteRootPaths: nextFavs });
    setStatusText(exists ? `Unpinned favorite: ${trimmed}` : `Pinned favorite: ${trimmed}`);
  }, [settings, folderPath, updateSettings]);

  // Global keyboard shortcuts (F3..F8, Ctrl+U, Ctrl+D)
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (promptModal || confirmModal || browseOpen || editorModal) return;
      const target = e.target as HTMLElement | null;
      const inInput =
        target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA');

      if (e.ctrlKey && e.key.toLowerCase() === 'u') {
        e.preventDefault();
        handleSwapPanels();
        return;
      }
      if (e.ctrlKey && e.key.toLowerCase() === 'd') {
        e.preventDefault();
        handleToggleFavorite();
        return;
      }
      if (inInput) return;

      if (e.key === 'F3') {
        e.preventDefault();
        handleQuickView();
      } else if (e.key === 'F4') {
        e.preventDefault();
        handleOpenEdit();
      } else if (e.key === 'F5') {
        e.preventDefault();
        handleCopyToSecondPanel();
      } else if (e.key === 'F6') {
        e.preventDefault();
        handleMoveToSecondPanel();
      } else if (e.key === 'F7') {
        e.preventDefault();
        handleMkdir();
      } else if (e.key === 'F8') {
        e.preventDefault();
        handleDeleteSelectedDisk();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [
    promptModal,
    confirmModal,
    browseOpen,
    editorModal,
    handleSwapPanels,
    handleToggleFavorite,
    handleQuickView,
    handleOpenEdit,
    handleCopyToSecondPanel,
    handleMoveToSecondPanel,
    handleMkdir,
    handleDeleteSelectedDisk,
  ]);

  const handleExport = async (format: 'patch' | 'html' | 'csv') => {
    if (!diff || !folderPath) return;
    const baseSnap = snapshots.find((s) => s.snapshotId === baselineSnapshotId) ?? null;
    const targetSnap = snapshots.find((s) => s.snapshotId === selectedSnapshotId) ?? null;
    try {
      const res = await api<{ filename: string; mimeType: string; content: string }>('/api/export', {
        method: 'POST',
        body: JSON.stringify({
          folder: folderPath,
          format,
          baselineId: baselineSnapshotId,
          targetId: selectedSnapshotId,
          baselineLabel: formatCompareLabel(baseSnap),
          targetLabel: formatCompareLabel(targetSnap),
          note: targetSnap?.isLive
            ? 'This report uses a live scan that was not saved to the snapshot timeline.'
            : undefined,
        }),
      });
      triggerFileDownload(res.filename, res.content, res.mimeType);
      setStatusText(`Exported ${res.filename}`);
    } catch (err) {
      setStatusText(err instanceof Error ? err.message : 'Export failed');
    }
  };

  // Drag handlers for splitters
  const startSidebarResize = (e: React.MouseEvent) => {
    e.preventDefault();
    const startX = e.clientX;
    const startW = sidebarWidth;
    const onMove = (ev: MouseEvent) => {
      setSidebarWidth(Math.max(300, Math.min(540, startW + (ev.clientX - startX))));
    };
    const onUp = () => {
      window.removeEventListener('mousemove', onMove);
      window.removeEventListener('mouseup', onUp);
    };
    window.addEventListener('mousemove', onMove);
    window.addEventListener('mouseup', onUp);
  };

  const startVerticalResize = (e: React.MouseEvent) => {
    e.preventDefault();
    const container = rightPaneRef.current;
    if (!container) return;
    const rect = container.getBoundingClientRect();
    const onMove = (ev: MouseEvent) => {
      const pct = ((ev.clientY - rect.top) / rect.height) * 100;
      setChangesPanePct(Math.max(22, Math.min(72, pct)));
    };
    const onUp = () => {
      window.removeEventListener('mousemove', onMove);
      window.removeEventListener('mouseup', onUp);
    };
    window.addEventListener('mousemove', onMove);
    window.addEventListener('mouseup', onUp);
  };

  const baselineSnap = snapshots.find((s) => s.snapshotId === baselineSnapshotId) ?? null;
  const targetSnap = snapshots.find((s) => s.snapshotId === selectedSnapshotId) ?? null;
  const isLiveComparison = Boolean(targetSnap?.isLive || baselineSnap?.isLive);
  const savedCount = snapshots.filter((s) => !s.isLive).length;

  const summaryText = useMemo(() => {
    if (!diff) return 'Take two snapshots (or run Check changes) to compare.';
    if (!diff.hasChanges) {
      return `No file changes · ${diff.unchangedCount} unchanged`;
    }
    const parts: string[] = [];
    if (diff.addedCount) parts.push(`${diff.addedCount} added`);
    if (diff.modifiedCount) parts.push(`${diff.modifiedCount} modified`);
    if (diff.removedCount) parts.push(`${diff.removedCount} deleted`);
    if (diff.movedCount) parts.push(`${diff.movedCount} moved`);
    return `${diff.changes.length} changed ${diff.changes.length === 1 ? 'file' : 'files'}: ${parts.join(', ')}`;
  }, [diff]);

  const badgeColors = (kind: ChangeKind) => {
    switch (kind) {
      case 'added':
        return { bg: 'var(--kind-added-bg)', fg: 'var(--kind-added-fg)' };
      case 'modified':
        return { bg: 'var(--kind-modified-bg)', fg: 'var(--kind-modified-fg)' };
      case 'removed':
        return { bg: 'var(--kind-removed-bg)', fg: 'var(--kind-removed-fg)' };
      case 'moved':
        return { bg: 'var(--kind-moved-bg)', fg: 'var(--kind-moved-fg)' };
    }
  };

  return (
    <div className="h-screen w-screen overflow-hidden flex flex-col bg-[var(--app-bg)] text-[var(--app-fg)]">
      {/* Top Header */}
      <header className="shrink-0 flex items-center justify-between gap-6 px-5 py-3 bg-[var(--app-panel)] border-b border-[var(--app-border)]">
        <div className="flex items-center gap-3 min-w-0">
          <div className="w-[30px] h-[30px] rounded-[7px] bg-[var(--app-accent)] flex items-center justify-center text-[17px] font-bold text-white shrink-0">
            Δ
          </div>
          <div className="min-w-0">
            <h1 className="text-[16px] font-semibold leading-tight text-[var(--app-fg)] whitespace-nowrap">
              FileDiff
            </h1>
            <p className="text-[11.5px] text-[var(--app-muted)] truncate mt-0.5">
              Take a snapshot of a folder — the next one tells you exactly what changed.
            </p>
          </div>
        </div>

        <button
          type="button"
          onClick={() =>
            settings &&
            updateSettings({ appTheme: settings.appTheme === 'Dark' ? 'Light' : 'Dark' })
          }
          title="Toggle Light/Dark theme"
          className="px-3.5 py-1.5 rounded-md border border-[var(--app-border-strong)] bg-[var(--app-panel-alt)] text-[12px] font-medium text-[var(--app-fg)] hover:bg-[var(--app-hover)] whitespace-nowrap shrink-0 cursor-pointer"
        >
          Theme: {settings?.appTheme ?? 'Dark'}
        </button>
      </header>

      {/* Main Content Split */}
      <div className="flex-1 min-h-0 flex overflow-hidden">
        {/* Left Sidebar */}
        <div style={{ width: `${sidebarWidth}px` }} className="shrink-0 h-full min-h-0">
          {settings && (
            <Sidebar
              folderPath={folderPath}
              onFolderPathChange={setFolderPath}
              onFolderPathCommit={() => loadFolderTimeline(folderPath)}
              onOpenBrowse={async () => {
                const res = await api<{ folders: WorkspaceFolderEntry[] }>('/api/folders');
                setFolders(res.folders);
                setBrowseOpen(true);
              }}
              secondPanelPath={secondPanelPath}
              onSecondPanelPathChange={(val) => {
                setSecondPanelPath(val);
              }}
              onSwapPanels={handleSwapPanels}
              onToggleFavorite={handleToggleFavorite}
              onSelectFavorite={(fav) => {
                setSecondPanelPath(folderPath.trim());
                loadFolderTimeline(fav);
              }}
              onSelectRecent={(recent) => loadFolderTimeline(recent)}
              isBusy={isBusy}
              statusText={statusText}
              onTakeSnapshot={() => handleCapture(true)}
              onCheckChanges={() => handleCapture(false)}
              onNewFile={() =>
                setEditorModal({
                  relativePath: 'docs/new-note.md',
                  content: '# New File\n\nEdit content and save to test live diff detection.\n',
                  isNewFile: true,
                })
              }
              snapshots={snapshots}
              storageBytes={storageBytes}
              selectedSnapshotId={selectedSnapshotId}
              baselineSnapshotId={baselineSnapshotId}
              onSelectSnapshot={(id) => {
                setSelectedSnapshotId(id);
                runComparison(folderPath, baselineSnapshotId, id, settings.contextLines);
              }}
              onCompareWithPrevious={() => {
                if (!selectedSnapshotId) return;
                const idx = snapshots.findIndex((s) => s.snapshotId === selectedSnapshotId);
                const prev = snapshots[idx + 1] ?? null;
                const nextBase = prev?.snapshotId ?? null;
                setBaselineSnapshotId(nextBase);
                runComparison(folderPath, nextBase, selectedSnapshotId, settings.contextLines);
              }}
              onSetAsBaseline={() => {
                if (!selectedSnapshotId) return;
                setBaselineSnapshotId(selectedSnapshotId);
                runComparison(folderPath, selectedSnapshotId, selectedSnapshotId, settings.contextLines);
              }}
              onSwapComparison={() => {
                if (!baselineSnapshotId || !selectedSnapshotId) return;
                const nextBase = selectedSnapshotId;
                const nextTarget = baselineSnapshotId;
                setBaselineSnapshotId(nextBase);
                setSelectedSnapshotId(nextTarget);
                runComparison(folderPath, nextBase, nextTarget, settings.contextLines);
              }}
              onDeleteSnapshot={() => {
                if (!selectedSnapshotId || selectedSnapshotId === 'live') return;
                setConfirmModal({
                  title: 'Delete snapshot',
                  message:
                    'Remove this snapshot from the timeline? Your watched folder on disk is not touched.',
                  confirmLabel: 'Delete snapshot',
                  danger: true,
                  onConfirm: async () => {
                    setConfirmModal(null);
                    const res = await api<{ snapshots: SnapshotSummary[]; storageBytes: number }>(
                      '/api/snapshot',
                      {
                        method: 'DELETE',
                        body: JSON.stringify({ folder: folderPath, snapshotId: selectedSnapshotId }),
                      }
                    );
                    setSnapshots(res.snapshots);
                    setStorageBytes(res.storageBytes);
                    const nextTarget = res.snapshots[0]?.snapshotId ?? null;
                    const nextBase = res.snapshots[1]?.snapshotId ?? null;
                    setSelectedSnapshotId(nextTarget);
                    setBaselineSnapshotId(nextBase);
                    await runComparison(folderPath, nextBase, nextTarget, settings.contextLines);
                    setStatusText('Deleted snapshot from timeline.');
                  },
                });
              }}
              onRefreshTimeline={() => loadFolderTimeline(folderPath)}
              notes={notes}
              onAddNote={async (text, dueLocal) => {
                const res = await api<{ notes: NoteItem[] }>('/api/notes', {
                  method: 'POST',
                  body: JSON.stringify({ text, dueLocal }),
                });
                setNotes(res.notes);
              }}
              onToggleNote={async (id) => {
                const res = await api<{ notes: NoteItem[] }>(`/api/notes/${id}/toggle`, {
                  method: 'PATCH',
                });
                setNotes(res.notes);
              }}
              onDeleteNote={async (id) => {
                const res = await api<{ notes: NoteItem[] }>(`/api/notes/${id}`, {
                  method: 'DELETE',
                });
                setNotes(res.notes);
              }}
              onClearDoneNotes={async () => {
                const res = await api<{ notes: NoteItem[] }>('/api/notes/clear-done', {
                  method: 'POST',
                });
                setNotes(res.notes);
              }}
              settings={settings}
              onUpdateSettings={updateSettings}
              onCleanupData={async () => {
                const res = await api<{
                  removedFiles: number;
                  reclaimedBytes: number;
                  storageBytes: number;
                }>('/api/cleanup', {
                  method: 'POST',
                  body: JSON.stringify({ folder: folderPath }),
                });
                setStorageBytes(res.storageBytes);
                setStatusText(
                  res.removedFiles > 0
                    ? `Cleaned up ${res.removedFiles} unused blob(s) (${formatBytes(res.reclaimedBytes)} reclaimed).`
                    : 'Storage is already clean — no unreferenced blobs found.'
                );
              }}
            />
          )}
        </div>

        {/* Vertical Column Splitter */}
        <div
          onMouseDown={startSidebarResize}
          className="w-[5px] shrink-0 cursor-col-resize bg-[var(--app-border)] hover:bg-[var(--app-accent)] transition-colors"
        />

        {/* Right Workspace */}
        <main className="flex-1 min-w-0 h-full flex flex-col overflow-hidden bg-[var(--app-bg)]">
          {/* Comparison Summary Header */}
          <div className="shrink-0 px-5 py-3.5 bg-[var(--app-panel)] border-b border-[var(--app-border)]">
            <div className="text-[14px] font-semibold text-[var(--app-fg)] tabular-nums">
              {targetSnap
                ? `${formatCompareLabel(baselineSnap)}  →  ${formatCompareLabel(targetSnap)}`
                : 'No comparison selected'}
            </div>
            <div className="text-[12px] text-[var(--app-muted)] mt-1">{summaryText}</div>

            {isLiveComparison && (
              <div className="mt-2.5 inline-block rounded px-2.5 py-1 text-[11.5px] bg-[var(--kind-moved-bg)] text-[var(--kind-moved-fg)]">
                This comparison uses a live scan — nothing was added to the timeline. Press Take snapshot to keep it.
              </div>
            )}

            {diff && (
              <div className="mt-2.5 flex flex-wrap items-center gap-x-4 gap-y-1 text-[12px] tabular-nums">
                <span style={{ color: 'var(--kind-added-fg)' }}>
                  <strong className="font-semibold">{diff.addedCount}</strong> added
                </span>
                <span aria-hidden="true" className="text-[var(--app-faint)]">·</span>
                <span style={{ color: 'var(--kind-modified-fg)' }}>
                  <strong className="font-semibold">{diff.modifiedCount}</strong> modified
                </span>
                <span aria-hidden="true" className="text-[var(--app-faint)]">·</span>
                <span style={{ color: 'var(--kind-removed-fg)' }}>
                  <strong className="font-semibold">{diff.removedCount}</strong> deleted
                </span>
                <span aria-hidden="true" className="text-[var(--app-faint)]">·</span>
                <span style={{ color: 'var(--kind-moved-fg)' }}>
                  <strong className="font-semibold">{diff.movedCount}</strong> moved
                </span>
                <span aria-hidden="true" className="text-[var(--app-faint)]">·</span>
                <span className="text-[var(--app-muted)]">
                  <strong className="font-semibold text-[var(--app-fg)]">{diff.unchangedCount}</strong> unchanged
                </span>
              </div>
            )}
          </div>

          {/* Filter & Export Toolbar */}
          <div className="shrink-0 px-5 pt-2.5 pb-1.5 flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-1.5">
              {(
                [
                  { key: 'added', label: 'added', active: showAdded, toggle: () => setShowAdded((v) => !v) },
                  { key: 'modified', label: 'modified', active: showModified, toggle: () => setShowModified((v) => !v) },
                  { key: 'removed', label: 'deleted', active: showRemoved, toggle: () => setShowRemoved((v) => !v) },
                  { key: 'moved', label: 'moved', active: showMoved, toggle: () => setShowMoved((v) => !v) },
                ] as const
              ).map((chip) => (
                <button
                  key={chip.key}
                  type="button"
                  onClick={chip.toggle}
                  className={`px-3 py-1 rounded-md text-[12px] font-medium border transition-colors whitespace-nowrap cursor-pointer ${
                    chip.active
                      ? 'border-[var(--app-accent)] bg-[var(--app-selected)] text-[var(--app-fg)]'
                      : 'border-[var(--app-border)] bg-transparent text-[var(--app-muted)] hover:bg-[var(--app-hover)]'
                  }`}
                >
                  {chip.label}
                </button>
              ))}

              <input
                type="text"
                value={filterText}
                onChange={(e) => setFilterText(e.target.value)}
                placeholder="Filter path…"
                className="ml-1.5 w-48 rounded-md border border-[var(--app-border-strong)] bg-[var(--app-sunken)] px-2.5 py-1 text-[12px] text-[var(--app-fg)] outline-none focus:border-[var(--app-accent)]"
              />
            </div>

            <div className="flex items-center gap-1.5 shrink-0">
              <button
                type="button"
                disabled={!diff}
                onClick={() => handleExport('patch')}
                className="px-3 py-1 rounded-md border border-[var(--app-border-strong)] bg-[var(--app-panel-alt)] text-[12px] text-[var(--app-fg)] hover:bg-[var(--app-hover)] disabled:opacity-45 whitespace-nowrap cursor-pointer"
              >
                Export patch
              </button>
              <button
                type="button"
                disabled={!diff}
                onClick={() => handleExport('html')}
                className="px-3 py-1 rounded-md border border-[var(--app-border-strong)] bg-[var(--app-panel-alt)] text-[12px] text-[var(--app-fg)] hover:bg-[var(--app-hover)] disabled:opacity-45 whitespace-nowrap cursor-pointer"
              >
                HTML report
              </button>
              <button
                type="button"
                disabled={!diff}
                onClick={() => handleExport('csv')}
                className="px-3 py-1 rounded-md border border-[var(--app-border-strong)] bg-[var(--app-panel-alt)] text-[12px] text-[var(--app-fg)] hover:bg-[var(--app-hover)] disabled:opacity-45 whitespace-nowrap cursor-pointer"
              >
                CSV
              </button>
            </div>
          </div>

          {/* Commander Toolbar */}
          <div className="shrink-0 px-5 pb-2 flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-1.5">
              <button
                type="button"
                disabled={!selectedChange}
                onClick={handleQuickView}
                title="Quick view selected file (F3)"
                className="px-2.5 py-1 rounded-md border border-[var(--app-border)] bg-[var(--app-panel)] text-[11.5px] text-[var(--app-fg)] hover:bg-[var(--app-hover)] disabled:opacity-40 whitespace-nowrap cursor-pointer"
              >
                F3 View
              </button>
              <button
                type="button"
                disabled={!selectedChange}
                onClick={handleOpenEdit}
                title="Open & edit file (F4)"
                className="px-2.5 py-1 rounded-md border border-[var(--app-border)] bg-[var(--app-panel)] text-[11.5px] text-[var(--app-fg)] hover:bg-[var(--app-hover)] disabled:opacity-40 whitespace-nowrap cursor-pointer"
              >
                F4 Open
              </button>
              <button
                type="button"
                disabled={!selectedChange || isBusy}
                onClick={handleCopyToSecondPanel}
                title="Copy to second panel (F5)"
                className="px-2.5 py-1 rounded-md border border-[var(--app-border)] bg-[var(--app-panel)] text-[11.5px] text-[var(--app-fg)] hover:bg-[var(--app-hover)] disabled:opacity-40 whitespace-nowrap cursor-pointer"
              >
                F5 Copy
              </button>
              <button
                type="button"
                disabled={!selectedChange || isBusy}
                onClick={handleMoveToSecondPanel}
                title="Move to second panel (F6)"
                className="px-2.5 py-1 rounded-md border border-[var(--app-border)] bg-[var(--app-panel)] text-[11.5px] text-[var(--app-fg)] hover:bg-[var(--app-hover)] disabled:opacity-40 whitespace-nowrap cursor-pointer"
              >
                F6 Move
              </button>
              <button
                type="button"
                disabled={!selectedChange || isBusy}
                onClick={handleRenameSelected}
                className="px-2.5 py-1 rounded-md border border-[var(--app-border)] bg-[var(--app-panel)] text-[11.5px] text-[var(--app-fg)] hover:bg-[var(--app-hover)] disabled:opacity-40 whitespace-nowrap cursor-pointer"
              >
                Rename
              </button>
              <button
                type="button"
                disabled={!folderPath || isBusy}
                onClick={handleMkdir}
                title="Create new folder (F7)"
                className="px-2.5 py-1 rounded-md border border-[var(--app-border)] bg-[var(--app-panel)] text-[11.5px] text-[var(--app-fg)] hover:bg-[var(--app-hover)] disabled:opacity-40 whitespace-nowrap cursor-pointer"
              >
                F7 Mkdir
              </button>
              <button
                type="button"
                disabled={!selectedChange || isBusy}
                onClick={handleDeleteSelectedDisk}
                title="Delete from disk (F8)"
                className="px-2.5 py-1 rounded-md border border-[var(--app-border)] bg-[var(--app-panel)] text-[11.5px] text-[var(--app-fg)] hover:text-[var(--app-danger)] hover:bg-[var(--app-hover)] disabled:opacity-40 whitespace-nowrap cursor-pointer"
              >
                F8 Del
              </button>
            </div>

            <input
              type="text"
              value={secondPanelPath}
              onChange={(e) => setSecondPanelPath(e.target.value)}
              onBlur={() => updateSettings({ secondPanelPath })}
              placeholder="Second panel folder…"
              title="Second panel folder — F5/F6 copy here. Ctrl+U swaps panels."
              className="w-56 rounded-md border border-[var(--app-border)] bg-[var(--app-sunken)] px-2.5 py-1 font-mono-code text-[11.5px] text-[var(--app-fg)] outline-none focus:border-[var(--app-accent)]"
            />
          </div>

          {/* Vertically Split Changed Files + Diff Viewer */}
          <div ref={rightPaneRef} className="flex-1 min-h-0 flex flex-col overflow-hidden">
            {/* Top: Changed Files List */}
            <div
              style={{ height: `${changesPanePct}%` }}
              className="min-h-[120px] flex flex-col px-5 pb-1.5 overflow-hidden"
            >
              <div className="text-[11px] font-semibold tracking-wider text-[var(--app-muted)] mb-1.5 shrink-0 tabular-nums">
                {diff
                  ? `${filteredChanges.length} changed ${filteredChanges.length === 1 ? 'file' : 'files'}`
                  : 'Changed files'}
              </div>

              <div className="flex-1 min-h-0 overflow-y-auto space-y-1.5 pr-0.5">
                {diff && !diff.hasChanges && (
                  <div className="h-full flex items-center justify-center text-[12px] text-[var(--app-muted)] text-center p-4">
                    No differences — every file matches the baseline.
                  </div>
                )}

                {diff && diff.hasChanges && filteredChanges.length === 0 && (
                  <div className="h-full flex items-center justify-center text-[12px] text-[var(--app-muted)] text-center p-4">
                    No changed files match the current filter.
                  </div>
                )}

                {filteredChanges.map((change) => {
                  const selected = change.path === selectedChangePath;
                  const colors = badgeColors(change.kind);
                  const ts = change.newModifiedUtc || change.oldModifiedUtc;
                  const sizeLabel =
                    change.kind === 'added'
                      ? formatBytes(change.newSize)
                      : change.kind === 'removed'
                        ? formatBytes(change.oldSize)
                        : `${formatBytes(change.oldSize)} → ${formatBytes(change.newSize)}`;

                  return (
                    <button
                      key={`${change.kind}:${change.path}`}
                      type="button"
                      onClick={() => {
                        setSelectedChangePath(change.path);
                        setQuickView(null);
                      }}
                      onDoubleClick={handleOpenEdit}
                      className={`w-full text-left px-3 py-2 rounded-md border transition-colors cursor-pointer ${
                        selected
                          ? 'border-[var(--app-accent)] bg-[var(--app-selected)]'
                          : 'border-[var(--app-border)] bg-[var(--app-panel)] hover:bg-[var(--app-hover)]'
                      }`}
                    >
                      <div className="grid grid-cols-[68px_minmax(0,1fr)_auto] items-center gap-3">
                        <span
                          style={{ backgroundColor: colors.bg, color: colors.fg }}
                          className="text-center py-0.5 px-2 rounded text-[10px] font-bold tracking-wide"
                        >
                          {change.kindLabel}
                        </span>

                        <div className="min-w-0">
                          <div className="text-[12.5px] font-semibold text-[var(--app-fg)] truncate">
                            {change.path}
                          </div>
                          {change.kind === 'moved' && change.oldPath && (
                            <div className="text-[11px] text-[var(--app-muted)] truncate">
                              moved from {change.oldPath}
                            </div>
                          )}
                          {ts && (
                            <div className="text-[11px] text-[var(--app-muted)] tabular-nums">
                              {formatTimestampCompact(ts)}
                            </div>
                          )}
                        </div>

                        <div className="text-right shrink-0">
                          <div className="font-mono-code text-[11.5px] text-[var(--app-muted)] tabular-nums">
                            {change.addedLines !== null || change.removedLines !== null
                              ? `+${change.addedLines ?? 0}  −${change.removedLines ?? 0}`
                              : '—'}
                          </div>
                          <div className="text-[11px] text-[var(--app-muted)] tabular-nums mt-0.5">
                            {sizeLabel}
                          </div>
                        </div>
                      </div>
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Horizontal Row Splitter */}
            <div
              onMouseDown={startVerticalResize}
              className="h-[5px] shrink-0 cursor-row-resize bg-[var(--app-border)] hover:bg-[var(--app-accent)] transition-colors"
            />

            {/* Bottom: Diff Viewer */}
            <div className="flex-1 min-h-[160px] overflow-hidden">
              <DiffViewer
                selectedChange={selectedChange}
                document={document}
                loading={docLoading}
                quickView={quickView}
                onCloseQuickView={() => setQuickView(null)}
              />
            </div>
          </div>
        </main>
      </div>

      {/* Bottom Status Bar */}
      <footer className="shrink-0 flex items-center justify-between gap-4 px-5 py-1.5 bg-[var(--app-panel)] border-t border-[var(--app-border)] text-[11.5px] text-[var(--app-muted)]">
        <span className="font-mono-code truncate">{folderPath}</span>
        <span className="tabular-nums whitespace-nowrap shrink-0">
          {formatBytes(storageBytes)} · {savedCount} {savedCount === 1 ? 'snapshot' : 'snapshots'}
        </span>
      </footer>

      {/* Modals */}
      {browseOpen && (
        <FolderBrowserModal
          folders={folders}
          currentFolder={folderPath}
          onSelectFolder={(fp) => loadFolderTimeline(fp)}
          onCreateFolder={async (name) => {
            const res = await api<{ folderPath: string; folders: WorkspaceFolderEntry[] }>(
              '/api/folders/create',
              { method: 'POST', body: JSON.stringify({ name }) }
            );
            setFolders(res.folders);
            await loadFolderTimeline(res.folderPath);
          }}
          onUploadFolder={async (folderName, files) => {
            const res = await api<{
              folderPath: string;
              count: number;
              folders: WorkspaceFolderEntry[];
            }>('/api/folders/upload', {
              method: 'POST',
              body: JSON.stringify({ folderName, files }),
            });
            setFolders(res.folders);
            await loadFolderTimeline(res.folderPath);
            setStatusText(`Imported ${res.count} file(s) into ${leafName(res.folderPath)}.`);
          }}
          onClose={() => setBrowseOpen(false)}
        />
      )}

      {promptModal && (
        <PromptModal
          title={promptModal.title}
          label={promptModal.label}
          initialValue={promptModal.initialValue}
          confirmLabel={promptModal.confirmLabel}
          onConfirm={promptModal.onConfirm}
          onClose={() => setPromptModal(null)}
        />
      )}

      {confirmModal && (
        <ConfirmModal
          title={confirmModal.title}
          message={confirmModal.message}
          confirmLabel={confirmModal.confirmLabel}
          danger={confirmModal.danger}
          onConfirm={confirmModal.onConfirm}
          onClose={() => setConfirmModal(null)}
        />
      )}

      {editorModal && (
        <FileEditorModal
          folderPath={folderPath}
          initialRelativePath={editorModal.relativePath}
          initialContent={editorModal.content}
          isNewFile={editorModal.isNewFile}
          onSave={async (relPath, content) => {
            const res = await api<{ ok: boolean; message: string }>('/api/commander/write', {
              method: 'POST',
              body: JSON.stringify({ folder: folderPath, relativePath: relPath, content }),
            });
            setStatusText(res.message);
            if (snapshots.some((s) => !s.isLive)) {
              await handleCapture(false);
            }
          }}
          onClose={() => setEditorModal(null)}
        />
      )}
    </div>
  );
}
