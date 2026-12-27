import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, '..');
const distDir = path.join(rootDir, 'dist');
const packagesDir = path.join(distDir, 'packages');

fs.mkdirSync(packagesDir, { recursive: true });

function zipDirectory(sourceDir, outZipPath) {
  fs.rmSync(outZipPath, { force: true });

  if (process.platform === 'win32') {
    execFileSync(
      'powershell',
      [
        '-NoProfile',
        '-Command',
        `$ProgressPreference = 'SilentlyContinue'; $ErrorActionPreference = 'Stop'; Compress-Archive -Path '${path.join(sourceDir, '*')}' -DestinationPath '${outZipPath}' -Force`
      ],
      { stdio: 'inherit' }
    );
  } else {
    execFileSync('zip', ['-r', '-q', outZipPath, '.'], {
      cwd: sourceDir,
      stdio: 'inherit'
    });
  }

  if (!fs.existsSync(outZipPath) || fs.statSync(outZipPath).size === 0) {
    throw new Error(`Failed to create package archive: ${outZipPath}`);
  }
}

for (const target of ['chromium', 'firefox']) {
  const sourceDir = path.join(distDir, target);
  if (!fs.existsSync(sourceDir)) {
    throw new Error(`Missing build output for ${target}. Run "npm run build" first.`);
  }
  const zipPath = path.join(packagesDir, `episode-batch-downloader-${target}.zip`);
  zipDirectory(sourceDir, zipPath);
  console.log(`Packaged ${target} -> ${path.relative(rootDir, zipPath)}`);
}
