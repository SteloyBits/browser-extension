# Episode Batch Downloader

Cross-browser Manifest V3 extension for **Mozilla Firefox**, **Chromium / Chrome**, and **Vivaldi** that detects multi-episode download listings on a page and batch-downloads selected episodes directly into organized `<Series Name>/Season XX/` folders.

## Features

- **Episode detection** — floating on-page drawer and toolbar popup detect `S01E02`, `1x02`, `Season X Episode Y`, and `Ep. N` links while filtering out navigation and subtitle files.
- **Smart deduplication & preferred quality** — defaults to one best link per episode (preferring your selected quality, higher resolution, direct links over hoster pages, and parser confidence), with fallback indicators and persisted preferences.
- **Download queue** — configurable concurrency (`1–5`), pause/resume, live progress bars with speed and ETA, readable error messages, and per-item **Show in folder**, **Retry**, **Cancel**, and **Remove** actions.
- **Hoster resolution** — resolves intermediate hoster links (`downloadwella.com`, `wetafiles.com`) in background tabs and cleans them up automatically on completion or cancel.

## Build & Package

```bash
npm run build     # Outputs dist/chromium/ and dist/firefox/
npm run package   # Also creates release zips in dist/packages/
```

This generates:
- `dist/chromium/` (for Chrome, Edge, Brave, Vivaldi)
- `dist/firefox/` (for Mozilla Firefox 109+)

## Run Tests

```bash
npm test
```

## Load Locally

- **Chrome / Chromium / Vivaldi:** Open `chrome://extensions` (or `vivaldi://extensions`), enable **Developer mode**, click **Load unpacked**, and select `dist/chromium/`.
- **Mozilla Firefox:** Open `about:debugging#/runtime/this-firefox`, click **Load Temporary Add-on...**, and select `dist/firefox/manifest.json`.
  *(Note: In Firefox, allow access to `file://` URLs or serve `tests/mock-series-page.html` over localhost if testing with the mock page.)*
