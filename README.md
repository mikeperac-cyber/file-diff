# FileDiff (Web)

A full-stack TypeScript / React / Express web port of **FileDiff** — remember the state of a folder and see exactly what changed on the next scan.

## Features

- **Content-addressed snapshots**: SHA-256 hashing with Brotli-compressed blob storage (`.filediff-data/`) and fast-path incremental scanning that skips unchanged files.
- **Line-by-line Myers diffs**: Exact port of `LineDiffer` with common prefix/suffix stripping, patience anchor-splitting fallback, `git diff`-compatible hunks, and inline character-level change emphasis.
- **Move detection & live comparison**: Detects added, modified, deleted, and moved files; supports comparing any two snapshots or running a live non-destructive *Check changes* scan.
- **Commander operations**: `F3` Quick View, `F4` in-app file editor, `F5` Copy and `F6` Move to second panel, Rename, `F7` Mkdir, `F8` Delete, `Ctrl+U` Swap panels, and `Ctrl+D` Pin favorites.
- **Exports**: Downloadable Git `.patch`, self-contained HTML report, and RFC 4180 CSV.
- **Notes, Settings & Dual Themes**: Persistent sidebar notes with reminders, configurable ignore globs & capture limits, and Dark/Light themes.

## Running locally

```bash
npm install
npm run dev
```

The server listens on `http://0.0.0.0:3000` and pre-seeds a sample `FileDiffDemo` folder inside `./workspace/`.
