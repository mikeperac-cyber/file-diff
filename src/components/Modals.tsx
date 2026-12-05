import { useEffect, useRef, useState } from 'react';
import { Folder, FolderPlus, Upload, X, FileText, Save } from 'lucide-react';
import type { WorkspaceFolderEntry } from '../types/filediff.ts';

interface PromptModalProps {
  title: string;
  label: string;
  initialValue: string;
  confirmLabel?: string;
  onConfirm: (value: string) => void;
  onClose: () => void;
}

export function PromptModal({
  title,
  label,
  initialValue,
  confirmLabel = 'OK',
  onConfirm,
  onClose,
}: PromptModalProps) {
  const [value, setValue] = useState(initialValue);
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    inputRef.current?.focus();
    inputRef.current?.select();
  }, []);

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4">
      <div className="w-full max-w-md rounded-lg border border-[var(--app-border-strong)] bg-[var(--app-panel)] p-5 shadow-xl">
        <div className="flex items-center justify-between mb-3">
          <h3 className="text-[14px] font-semibold text-[var(--app-fg)]">{title}</h3>
          <button
            type="button"
            onClick={onClose}
            className="p-1 rounded text-[var(--app-muted)] hover:bg-[var(--app-hover)] cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
        <label className="block text-[12px] text-[var(--app-muted)] mb-2">{label}</label>
        <input
          ref={inputRef}
          type="text"
          value={value}
          onChange={(e) => setValue(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && value.trim()) onConfirm(value.trim());
            if (e.key === 'Escape') onClose();
          }}
          className="w-full rounded-md border border-[var(--app-border-strong)] bg-[var(--app-sunken)] px-3 py-2 text-[13px] text-[var(--app-fg)] outline-none focus:border-[var(--app-accent)]"
        />
        <div className="flex justify-end gap-2 mt-4">
          <button
            type="button"
            onClick={onClose}
            className="px-3.5 py-1.5 rounded-md border border-[var(--app-border-strong)] bg-[var(--app-panel-alt)] text-[12.5px] text-[var(--app-fg)] hover:bg-[var(--app-hover)] cursor-pointer"
          >
            Cancel
          </button>
          <button
            type="button"
            onClick={() => value.trim() && onConfirm(value.trim())}
            className="px-4 py-1.5 rounded-md bg-[var(--app-accent)] text-[12.5px] font-medium text-white hover:bg-[var(--app-accent-hover)] cursor-pointer"
          >
            {confirmLabel}
          </button>
        </div>
      </div>
    </div>
  );
}

interface ConfirmModalProps {
  title: string;
  message: string;
  confirmLabel?: string;
  danger?: boolean;
  onConfirm: () => void;
  onClose: () => void;
}

export function ConfirmModal({
  title,
  message,
  confirmLabel = 'Confirm',
  danger = false,
  onConfirm,
  onClose,
}: ConfirmModalProps) {
  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4">
      <div className="w-full max-w-md rounded-lg border border-[var(--app-border-strong)] bg-[var(--app-panel)] p-5 shadow-xl">
        <div className="flex items-center justify-between mb-2">
          <h3 className="text-[14px] font-semibold text-[var(--app-fg)]">{title}</h3>
          <button
            type="button"
            onClick={onClose}
            className="p-1 rounded text-[var(--app-muted)] hover:bg-[var(--app-hover)] cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
        <p className="text-[12.5px] text-[var(--app-muted)] whitespace-pre-line leading-relaxed">
          {message}
        </p>
        <div className="flex justify-end gap-2 mt-5">
          <button
            type="button"
            onClick={onClose}
            className="px-3.5 py-1.5 rounded-md border border-[var(--app-border-strong)] bg-[var(--app-panel-alt)] text-[12.5px] text-[var(--app-fg)] hover:bg-[var(--app-hover)] cursor-pointer"
          >
            Cancel
          </button>
          <button
            type="button"
            onClick={onConfirm}
            style={danger ? { backgroundColor: 'var(--app-danger)' } : undefined}
            className={`px-4 py-1.5 rounded-md text-[12.5px] font-medium text-white cursor-pointer ${
              danger ? 'hover:opacity-90' : 'bg-[var(--app-accent)] hover:bg-[var(--app-accent-hover)]'
            }`}
          >
            {confirmLabel}
          </button>
        </div>
      </div>
    </div>
  );
}

interface FolderBrowserModalProps {
  folders: WorkspaceFolderEntry[];
  currentFolder: string;
  onSelectFolder: (folderPath: string) => void;
  onCreateFolder: (name: string) => Promise<void>;
  onUploadFolder: (folderName: string, files: Array<{ relativePath: string; contentBase64: string }>) => Promise<void>;
  onClose: () => void;
}

export function FolderBrowserModal({
  folders,
  currentFolder,
  onSelectFolder,
  onCreateFolder,
  onUploadFolder,
  onClose,
}: FolderBrowserModalProps) {
  const [newName, setNewName] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const fileInputRef = useRef<HTMLInputElement>(null);

  const handleCreate = async () => {
    if (!newName.trim()) return;
    setBusy(true);
    setError('');
    try {
      await onCreateFolder(newName.trim());
      setNewName('');
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Failed to create folder');
    } finally {
      setBusy(false);
    }
  };

  const handleUploadChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const fileList = e.target.files;
    if (!fileList || fileList.length === 0) return;
    setBusy(true);
    setError('');
    try {
      const firstRel = (fileList[0] as File & { webkitRelativePath?: string }).webkitRelativePath || '';
      const rootFolderName = firstRel.includes('/') ? firstRel.split('/')[0] : `Upload-${Date.now()}`;
      const payload: Array<{ relativePath: string; contentBase64: string }> = [];

      for (const file of Array.from(fileList).slice(0, 200)) {
        const rel = (file as File & { webkitRelativePath?: string }).webkitRelativePath || file.name;
        const stripped = rel.startsWith(rootFolderName + '/') ? rel.slice(rootFolderName.length + 1) : rel;
        const buf = await file.arrayBuffer();
        const bytes = new Uint8Array(buf);
        let binary = '';
        for (let i = 0; i < bytes.length; i++) binary += String.fromCharCode(bytes[i]);
        payload.push({ relativePath: stripped || file.name, contentBase64: btoa(binary) });
      }

      await onUploadFolder(rootFolderName, payload);
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Upload failed');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4">
      <div className="w-full max-w-lg rounded-lg border border-[var(--app-border-strong)] bg-[var(--app-panel)] p-5 shadow-xl">
        <div className="flex items-center justify-between mb-3">
          <h3 className="text-[14px] font-semibold text-[var(--app-fg)]">Browse workspace folders</h3>
          <button
            type="button"
            onClick={onClose}
            className="p-1 rounded text-[var(--app-muted)] hover:bg-[var(--app-hover)] cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <p className="text-[12px] text-[var(--app-muted)] mb-3">
          Choose an existing workspace folder, create a new one, or upload a local folder from your computer.
        </p>

        {error && (
          <div className="mb-3 rounded bg-[var(--kind-removed-bg)] text-[var(--kind-removed-fg)] px-3 py-1.5 text-[12px]">
            {error}
          </div>
        )}

        <div className="max-h-56 overflow-y-auto space-y-1.5 mb-4">
          {folders.map((f) => {
            const active = f.path.toLowerCase() === currentFolder.toLowerCase();
            return (
              <button
                key={f.path}
                type="button"
                onClick={() => {
                  onSelectFolder(f.path);
                  onClose();
                }}
                className={`w-full flex items-center justify-between gap-3 px-3 py-2 rounded-md border text-left transition-colors cursor-pointer ${
                  active
                    ? 'border-[var(--app-accent)] bg-[var(--app-selected)]'
                    : 'border-[var(--app-border)] bg-[var(--app-panel-alt)] hover:bg-[var(--app-hover)]'
                }`}
              >
                <div className="flex items-center gap-2.5 min-w-0">
                  <Folder className="w-4 h-4 shrink-0 text-[var(--app-accent)]" />
                  <div className="min-w-0">
                    <div className="text-[12.5px] font-semibold text-[var(--app-fg)] truncate">{f.name}</div>
                    <div className="font-mono-code text-[11px] text-[var(--app-muted)] truncate">{f.path}</div>
                  </div>
                </div>
                <span className="text-[11.5px] text-[var(--app-muted)] tabular-nums shrink-0">
                  {f.fileCount} files
                </span>
              </button>
            );
          })}
        </div>

        <div className="border-t border-[var(--app-border)] pt-3 space-y-3">
          <div className="flex gap-2">
            <input
              type="text"
              placeholder="New folder name…"
              value={newName}
              onChange={(e) => setNewName(e.target.value)}
              onKeyDown={(e) => e.key === 'Enter' && handleCreate()}
              className="flex-1 rounded-md border border-[var(--app-border-strong)] bg-[var(--app-sunken)] px-3 py-1.5 text-[12.5px] text-[var(--app-fg)] outline-none focus:border-[var(--app-accent)]"
            />
            <button
              type="button"
              disabled={busy || !newName.trim()}
              onClick={handleCreate}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md border border-[var(--app-border-strong)] bg-[var(--app-panel-alt)] text-[12px] font-medium text-[var(--app-fg)] hover:bg-[var(--app-hover)] disabled:opacity-50 whitespace-nowrap cursor-pointer"
            >
              <FolderPlus className="w-3.5 h-3.5" />
              Create
            </button>
          </div>

          <div className="flex items-center justify-between gap-2">
            <input
              ref={fileInputRef}
              type="file"
              multiple
              webkitdirectory=""
              className="hidden"
              onChange={handleUploadChange}
            />
            <button
              type="button"
              disabled={busy}
              onClick={() => fileInputRef.current?.click()}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md bg-[var(--app-accent)] text-[12px] font-medium text-white hover:bg-[var(--app-accent-hover)] disabled:opacity-50 whitespace-nowrap cursor-pointer"
            >
              <Upload className="w-3.5 h-3.5" />
              {busy ? 'Importing…' : 'Upload local folder…'}
            </button>
            <button
              type="button"
              onClick={onClose}
              className="px-3.5 py-1.5 rounded-md border border-[var(--app-border-strong)] bg-[var(--app-panel-alt)] text-[12px] text-[var(--app-fg)] hover:bg-[var(--app-hover)] cursor-pointer"
            >
              Close
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}

interface FileEditorModalProps {
  folderPath: string;
  initialRelativePath: string;
  initialContent: string;
  isNewFile?: boolean;
  onSave: (relativePath: string, content: string) => Promise<void>;
  onClose: () => void;
}

export function FileEditorModal({
  folderPath,
  initialRelativePath,
  initialContent,
  isNewFile = false,
  onSave,
  onClose,
}: FileEditorModalProps) {
  const [relPath, setRelPath] = useState(initialRelativePath);
  const [content, setContent] = useState(initialContent);
  const [saving, setSaving] = useState(false);

  const handleSave = async () => {
    if (!relPath.trim()) return;
    setSaving(true);
    try {
      await onSave(relPath.trim(), content);
      onClose();
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/65 p-4">
      <div className="w-full max-w-3xl rounded-lg border border-[var(--app-border-strong)] bg-[var(--app-panel)] p-5 shadow-xl flex flex-col max-h-[85vh]">
        <div className="flex items-center justify-between gap-3 mb-3">
          <div className="flex items-center gap-2 min-w-0">
            <FileText className="w-4 h-4 text-[var(--app-accent)] shrink-0" />
            <h3 className="text-[14px] font-semibold text-[var(--app-fg)] truncate">
              {isNewFile ? 'New file in watched folder' : `Edit file (F4) — ${initialRelativePath}`}
            </h3>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1 rounded text-[var(--app-muted)] hover:bg-[var(--app-hover)] cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="text-[11px] font-mono-code text-[var(--app-muted)] mb-2 truncate">
          {folderPath}
        </div>

        {isNewFile && (
          <input
            type="text"
            placeholder="Relative path (e.g. docs/notes.md)"
            value={relPath}
            onChange={(e) => setRelPath(e.target.value)}
            className="mb-2.5 w-full rounded-md border border-[var(--app-border-strong)] bg-[var(--app-sunken)] px-3 py-1.5 font-mono-code text-[12px] text-[var(--app-fg)] outline-none focus:border-[var(--app-accent)]"
          />
        )}

        <textarea
          value={content}
          onChange={(e) => setContent(e.target.value)}
          spellCheck={false}
          className="flex-1 min-h-[300px] w-full rounded-md border border-[var(--app-border-strong)] bg-[var(--app-sunken)] p-3 font-mono-code text-[12.5px] leading-relaxed text-[var(--app-fg)] outline-none focus:border-[var(--app-accent)] resize-none"
        />

        <div className="flex items-center justify-between gap-2 mt-4">
          <span className="text-[11.5px] text-[var(--app-muted)]">
            Saving writes to disk — press Check changes or Take snapshot to see the diff.
          </span>
          <div className="flex gap-2">
            <button
              type="button"
              onClick={onClose}
              className="px-3.5 py-1.5 rounded-md border border-[var(--app-border-strong)] bg-[var(--app-panel-alt)] text-[12.5px] text-[var(--app-fg)] hover:bg-[var(--app-hover)] cursor-pointer"
            >
              Cancel
            </button>
            <button
              type="button"
              disabled={saving || !relPath.trim()}
              onClick={handleSave}
              className="inline-flex items-center gap-1.5 px-4 py-1.5 rounded-md bg-[var(--app-accent)] text-[12.5px] font-medium text-white hover:bg-[var(--app-accent-hover)] disabled:opacity-50 cursor-pointer"
            >
              <Save className="w-3.5 h-3.5" />
              {saving ? 'Saving…' : 'Save file'}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
