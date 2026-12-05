import express from 'express';
import fs from 'node:fs';
import path from 'node:path';
import { createServer as createViteServer } from 'vite';
import { buildCsvExport, buildHtmlExport, buildPatchExport } from './src/core/exporters.ts';
import {
  addNote,
  buildFileDiffDocument,
  cleanupProjectData,
  clearDoneNotes,
  commanderCopy,
  commanderDelete,
  commanderMkdir,
  commanderMove,
  commanderReadFile,
  commanderRename,
  commanderWriteFile,
  compareSnapshots,
  DATA_ROOT,
  deleteNote,
  deleteSavedSnapshot,
  ensureDemoWorkspaceSeeded,
  listFolderDiskFiles,
  listSnapshots,
  listWorkspaceFolders,
  loadNotes,
  loadSettings,
  quickViewFile,
  resolveSafeFolder,
  saveSettings,
  scanAndCapture,
  toggleNote,
  uploadFolderFiles,
  WORKSPACE_ROOT,
} from './src/core/serverStore.ts';
import type { FileChange } from './src/types/filediff.ts';

const PORT = Number(process.env.PORT || 3000);
const isProduction = process.env.NODE_ENV === 'production';

async function startServer() {
  ensureDemoWorkspaceSeeded();

  const app = express();
  app.use(express.json({ limit: '25mb' }));

  // Health & workspace bootstrap
  app.get('/api/bootstrap', (_req, res) => {
    try {
      const settings = loadSettings();
      const folders = listWorkspaceFolders();
      const notes = loadNotes();

      let activeFolder = settings.lastRootPath;
      try {
        activeFolder = resolveSafeFolder(activeFolder);
        if (!fs.existsSync(activeFolder)) {
          activeFolder = folders[0]?.path ?? path.join(WORKSPACE_ROOT, 'FileDiffDemo');
        }
      } catch {
        activeFolder = folders[0]?.path ?? path.join(WORKSPACE_ROOT, 'FileDiffDemo');
      }

      const timeline = listSnapshots(activeFolder);
      res.json({
        settings: { ...settings, lastRootPath: activeFolder },
        folders,
        notes,
        timeline,
        workspaceRoot: WORKSPACE_ROOT,
        dataRoot: DATA_ROOT,
      });
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Bootstrap failed' });
    }
  });

  app.post('/api/settings', (req, res) => {
    try {
      const updated = saveSettings(req.body ?? {});
      res.json({ settings: updated });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Invalid settings' });
    }
  });

  app.get('/api/folders', (_req, res) => {
    try {
      res.json({ folders: listWorkspaceFolders(), workspaceRoot: WORKSPACE_ROOT });
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Failed to list folders' });
    }
  });

  app.post('/api/folders/create', (req, res) => {
    try {
      const name = String(req.body?.name ?? '').trim();
      if (!name) return res.status(400).json({ error: 'Folder name is required.' });
      const target = resolveSafeFolder(path.join(WORKSPACE_ROOT, name));
      fs.mkdirSync(target, { recursive: true });
      res.json({ folderPath: target, folders: listWorkspaceFolders() });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Failed to create folder' });
    }
  });

  app.post('/api/folders/upload', (req, res) => {
    try {
      const folderName = String(req.body?.folderName ?? 'UploadedFolder');
      const files = Array.isArray(req.body?.files) ? req.body.files : [];
      const result = uploadFolderFiles(folderName, files);
      res.json({ ...result, folders: listWorkspaceFolders() });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Upload failed' });
    }
  });

  app.get('/api/timeline', (req, res) => {
    try {
      const folder = resolveSafeFolder(String(req.query.folder ?? ''));
      const timeline = listSnapshots(folder);
      res.json({ folder, ...timeline });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Failed to load timeline' });
    }
  });

  app.post('/api/snapshot', (req, res) => {
    try {
      const folder = resolveSafeFolder(String(req.body?.folder ?? ''));
      const save = Boolean(req.body?.save);
      const settings = loadSettings();
      const result = scanAndCapture(folder, save, settings);
      res.json({
        folder,
        manifest: result.manifest,
        snapshots: result.snapshots,
        storageBytes: result.storageBytes,
        settings: loadSettings(),
      });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Scan failed' });
    }
  });

  app.delete('/api/snapshot', (req, res) => {
    try {
      const folder = resolveSafeFolder(String(req.body?.folder ?? ''));
      const snapshotId = String(req.body?.snapshotId ?? '');
      const result = deleteSavedSnapshot(folder, snapshotId);
      res.json(result);
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Delete failed' });
    }
  });

  app.post('/api/compare', (req, res) => {
    try {
      const folder = resolveSafeFolder(String(req.body?.folder ?? ''));
      const baselineId = req.body?.baselineId ? String(req.body.baselineId) : null;
      const targetId = req.body?.targetId ? String(req.body.targetId) : null;
      const contextLines = Number(req.body?.contextLines ?? loadSettings().contextLines);
      const diff = compareSnapshots(folder, baselineId, targetId, contextLines);
      res.json({ diff });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Comparison failed' });
    }
  });

  app.post('/api/diff-document', (req, res) => {
    try {
      const folder = resolveSafeFolder(String(req.body?.folder ?? ''));
      const change = req.body?.change as FileChange;
      const contextLines = Number(req.body?.contextLines ?? loadSettings().contextLines);
      const document = buildFileDiffDocument(folder, change, contextLines);
      res.json({ document });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Diff document failed' });
    }
  });

  app.post('/api/cleanup', (req, res) => {
    try {
      const folder = resolveSafeFolder(String(req.body?.folder ?? ''));
      const result = cleanupProjectData(folder);
      res.json(result);
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Cleanup failed' });
    }
  });

  app.post('/api/export', (req, res) => {
    try {
      const folder = resolveSafeFolder(String(req.body?.folder ?? ''));
      const format = String(req.body?.format ?? 'patch');
      const baselineId = req.body?.baselineId ? String(req.body.baselineId) : null;
      const targetId = req.body?.targetId ? String(req.body.targetId) : null;
      const baselineLabel = String(req.body?.baselineLabel ?? 'Baseline');
      const targetLabel = String(req.body?.targetLabel ?? 'Target');
      const note = req.body?.note ? String(req.body.note) : undefined;
      const settings = loadSettings();

      const diff = compareSnapshots(folder, baselineId, targetId, settings.contextLines);
      const request = {
        diff,
        baselineLabel,
        targetLabel,
        note,
        appName: 'FileDiff',
        getDocument: (change: FileChange) => buildFileDiffDocument(folder, change, settings.contextLines),
      };

      const leaf = path.basename(folder) || 'folder';
      if (format === 'html') {
        res.json({
          filename: `${leaf}-diff.html`,
          mimeType: 'text/html;charset=utf-8',
          content: buildHtmlExport(request),
        });
      } else if (format === 'csv') {
        res.json({
          filename: `${leaf}-changes.csv`,
          mimeType: 'text/csv;charset=utf-8',
          content: buildCsvExport(request),
        });
      } else {
        res.json({
          filename: `${leaf}-changes.patch`,
          mimeType: 'text/plain;charset=utf-8',
          content: buildPatchExport(request),
        });
      }
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Export failed' });
    }
  });

  // Commander file operations
  app.get('/api/commander/list', (req, res) => {
    try {
      const folder = resolveSafeFolder(String(req.query.folder ?? ''));
      res.json({ files: listFolderDiskFiles(folder) });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'List failed' });
    }
  });

  app.post('/api/commander/quickview', (req, res) => {
    try {
      const folder = resolveSafeFolder(String(req.body?.folder ?? ''));
      const relativePath = String(req.body?.relativePath ?? '');
      res.json({ view: quickViewFile(folder, relativePath) });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Quick view failed' });
    }
  });

  app.post('/api/commander/read', (req, res) => {
    try {
      const folder = resolveSafeFolder(String(req.body?.folder ?? ''));
      const relativePath = String(req.body?.relativePath ?? '');
      res.json(commanderReadFile(folder, relativePath));
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Read failed' });
    }
  });

  app.post('/api/commander/write', (req, res) => {
    try {
      const folder = resolveSafeFolder(String(req.body?.folder ?? ''));
      const relativePath = String(req.body?.relativePath ?? '');
      const content = String(req.body?.content ?? '');
      res.json(commanderWriteFile(folder, relativePath, content));
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Write failed' });
    }
  });

  app.post('/api/commander/copy', (req, res) => {
    try {
      const result = commanderCopy(
        String(req.body?.folder ?? ''),
        String(req.body?.relativePath ?? ''),
        String(req.body?.destinationFolder ?? '')
      );
      res.json(result);
    } catch (err) {
      res.status(400).json({ ok: false, message: err instanceof Error ? err.message : 'Copy failed' });
    }
  });

  app.post('/api/commander/move', (req, res) => {
    try {
      const result = commanderMove(
        String(req.body?.folder ?? ''),
        String(req.body?.relativePath ?? ''),
        String(req.body?.destinationFolder ?? '')
      );
      res.json(result);
    } catch (err) {
      res.status(400).json({ ok: false, message: err instanceof Error ? err.message : 'Move failed' });
    }
  });

  app.post('/api/commander/rename', (req, res) => {
    try {
      const result = commanderRename(
        String(req.body?.folder ?? ''),
        String(req.body?.relativePath ?? ''),
        String(req.body?.newName ?? '')
      );
      res.json(result);
    } catch (err) {
      res.status(400).json({ ok: false, message: err instanceof Error ? err.message : 'Rename failed' });
    }
  });

  app.post('/api/commander/mkdir', (req, res) => {
    try {
      const result = commanderMkdir(
        String(req.body?.folder ?? ''),
        String(req.body?.relativePath ?? '')
      );
      res.json(result);
    } catch (err) {
      res.status(400).json({ ok: false, message: err instanceof Error ? err.message : 'Mkdir failed' });
    }
  });

  app.post('/api/commander/delete', (req, res) => {
    try {
      const result = commanderDelete(
        String(req.body?.folder ?? ''),
        String(req.body?.relativePath ?? ''),
        Boolean(req.body?.recursive)
      );
      res.json(result);
    } catch (err) {
      res.status(400).json({ ok: false, message: err instanceof Error ? err.message : 'Delete failed' });
    }
  });

  // Sidebar Notes
  app.get('/api/notes', (_req, res) => {
    res.json({ notes: loadNotes() });
  });

  app.post('/api/notes', (req, res) => {
    try {
      const notes = addNote(String(req.body?.text ?? ''), req.body?.dueLocal ? String(req.body.dueLocal) : null);
      res.json({ notes });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Failed to add note' });
    }
  });

  app.patch('/api/notes/:id/toggle', (req, res) => {
    res.json({ notes: toggleNote(req.params.id) });
  });

  app.delete('/api/notes/:id', (req, res) => {
    res.json({ notes: deleteNote(req.params.id) });
  });

  app.post('/api/notes/clear-done', (_req, res) => {
    res.json({ notes: clearDoneNotes() });
  });

  // Frontend serving: Vite middleware in dev, static dist in production
  if (!isProduction) {
    const vite = await createViteServer({
      server: { middlewareMode: true, hmr: false },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(process.cwd(), 'dist');
    app.use(express.static(distDir));
    app.get('/{*splat}', (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`FileDiff server listening on http://0.0.0.0:${PORT}`);
  });
}

startServer();
