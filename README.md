# Episode Batch Downloader

Cross-browser Manifest V3 extension for **Mozilla Firefox**, **Chromium / Chrome**, and **Vivaldi** that detects multi-episode download listings on a page and batch-downloads selected episodes directly into organized `<Series Name>/Season XX/` folders.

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
