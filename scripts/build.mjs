import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, '..');
const srcDir = path.join(rootDir, 'src');
const distDir = path.join(rootDir, 'dist');

function copyDir(src, dest) {
  fs.mkdirSync(dest, { recursive: true });
  for (const entry of fs.readdirSync(src, { withFileTypes: true })) {
    if (entry.name === 'manifest.base.json') continue;
    const srcPath = path.join(src, entry.name);
    const destPath = path.join(dest, entry.name);
    if (entry.isDirectory()) {
      copyDir(srcPath, destPath);
    } else {
      fs.copyFileSync(srcPath, destPath);
    }
  }
}

function generatePlaceholderPng(size) {
  // Minimal valid 1x1 PNG? Better: create a clean solid-color PNG of the exact size using Node zlib.
  // Actually, let's generate a proper uncompressed/deflated RGBA PNG of `size x size` with an indigo rounded square look.
  // Using node:zlib so zero external dependencies are needed.
  const zlib = globalThis.process.getBuiltinModule('node:zlib');

  const width = size;
  const height = size;
  const rawData = Buffer.alloc((width * 4 + 1) * height);

  const cx = width / 2;
  const cy = height / 2;
  const radius = width * 0.42;

  for (let y = 0; y < height; y++) {
    const rowStart = y * (width * 4 + 1);
    rawData[rowStart] = 0; // filter type 0
    for (let x = 0; x < width; x++) {
      const idx = rowStart + 1 + x * 4;
      const dx = Math.abs(x + 0.5 - cx);
      const dy = Math.abs(y + 0.5 - cy);
      const inBox = dx <= radius && dy <= radius;

      if (inBox) {
        // Draw a simple white down-arrow / layers motif in the center
        const nx = (x + 0.5 - cx) / radius;
        const ny = (y + 0.5 - cy) / radius;
        const isStem = Math.abs(nx) < 0.16 && ny > -0.45 && ny < 0.25;
        const isHead = ny >= 0.05 && ny < 0.45 && Math.abs(nx) <= (0.48 - (ny - 0.05) * 1.1);
        const isBar = ny >= 0.52 && ny <= 0.66 && Math.abs(nx) < 0.5;

        if (isStem || isHead || isBar) {
          rawData[idx] = 255;
          rawData[idx + 1] = 255;
          rawData[idx + 2] = 255;
          rawData[idx + 3] = 255;
        } else {
          // Indigo-600 (#4f46e5)
          rawData[idx] = 79;
          rawData[idx + 1] = 70;
          rawData[idx + 2] = 229;
          rawData[idx + 3] = 255;
        }
      } else {
        rawData[idx] = 0;
        rawData[idx + 1] = 0;
        rawData[idx + 2] = 0;
        rawData[idx + 3] = 0;
      }
    }
  }

  function crc32(buf) {
    let crc = 0xffffffff;
    for (let i = 0; i < buf.length; i++) {
      crc ^= buf[i];
      for (let j = 0; j < 8; j++) {
        crc = (crc >>> 1) ^ (crc & 1 ? 0xedb88320 : 0);
      }
    }
    return (crc ^ 0xffffffff) >>> 0;
  }

  function chunk(type, data) {
    const len = Buffer.alloc(4);
    len.writeUInt32BE(data.length, 0);
    const typeBuf = Buffer.from(type, 'ascii');
    const crcBuf = Buffer.alloc(4);
    const combined = Buffer.concat([typeBuf, data]);
    crcBuf.writeUInt32BE(crc32(combined), 0);
    return Buffer.concat([len, typeBuf, data, crcBuf]);
  }

  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 6; // RGBA
  ihdr[10] = 0;
  ihdr[11] = 0;
  ihdr[12] = 0;

  const idat = zlib.deflateSync(rawData);
  const signature = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);

  return Buffer.concat([
    signature,
    chunk('IHDR', ihdr),
    chunk('IDAT', idat),
    chunk('IEND', Buffer.alloc(0))
  ]);
}

function writeIcons(targetDir) {
  const iconsDir = path.join(targetDir, 'icons');
  fs.mkdirSync(iconsDir, { recursive: true });
  for (const size of [16, 48, 128]) {
    fs.writeFileSync(path.join(iconsDir, `icon-${size}.png`), generatePlaceholderPng(size));
  }
}

function buildTarget(target) {
  const outDir = path.join(distDir, target);
  fs.rmSync(outDir, { recursive: true, force: true });
  copyDir(srcDir, outDir);
  writeIcons(outDir);

  const baseManifest = JSON.parse(
    fs.readFileSync(path.join(srcDir, 'manifest.base.json'), 'utf8')
  );

  if (target === 'chromium') {
    baseManifest.background = {
      service_worker: 'background/worker.js'
    };
  } else if (target === 'firefox') {
    baseManifest.background = {
      scripts: [
        'shared/browser-api.js',
        'shared/episode-parser.js',
        'background/worker.js'
      ]
    };
    baseManifest.browser_specific_settings = {
      gecko: {
        id: 'episode-batch-downloader@example.local',
        strict_min_version: '109.0'
      }
    };
  }

  fs.writeFileSync(
    path.join(outDir, 'manifest.json'),
    JSON.stringify(baseManifest, null, 2) + '\n'
  );
  console.log(`Built ${target} -> ${path.relative(rootDir, outDir)}`);
}

fs.mkdirSync(distDir, { recursive: true });
buildTarget('chromium');
buildTarget('firefox');
