import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const formatPath = path.resolve(__dirname, '../src/shared/format.js');
const formatSource = fs.readFileSync(formatPath, 'utf8');

const sandbox = { globalThis: {} };
sandbox.globalThis = sandbox;
vm.runInNewContext(formatSource, sandbox);
const { format } = sandbox.EBD;

test('formatBytes formats byte sizes cleanly across units', () => {
  assert.equal(format.formatBytes(-5), '0 B');
  assert.equal(format.formatBytes(0), '0 B');
  assert.equal(format.formatBytes(512), '512 B');
  assert.equal(format.formatBytes(1024), '1.0 KB');
  assert.equal(format.formatBytes(153600), '150 KB');
  assert.equal(format.formatBytes(14.2 * 1024 * 1024), '14.2 MB');
  assert.equal(format.formatBytes(1.25 * 1024 * 1024 * 1024), '1.3 GB');
});

test('formatSpeed returns empty string when inactive and formatted rate when active', () => {
  assert.equal(format.formatSpeed(0), '');
  assert.equal(format.formatSpeed(-100), '');
  assert.equal(format.formatSpeed(NaN), '');
  assert.equal(format.formatSpeed(2.4 * 1024 * 1024), '2.4 MB/s');
  assert.equal(format.formatSpeed(850 * 1024), '850 KB/s');
});

test('formatEta formats seconds, minutes, and hours', () => {
  assert.equal(format.formatEta(null), '');
  assert.equal(format.formatEta(0), '');
  assert.equal(format.formatEta(-12), '');
  assert.equal(format.formatEta(14.2), '15s');
  assert.equal(format.formatEta(192), '3m 12s');
  assert.equal(format.formatEta(3900), '1h 05m');
});

test('formatErrorReason maps browser error codes and preserves readable messages', () => {
  assert.equal(format.formatErrorReason(''), '');
  assert.equal(format.formatErrorReason(null), '');
  assert.equal(format.formatErrorReason('NETWORK_FAILED'), 'Network error');
  assert.equal(format.formatErrorReason('FILE_NO_SPACE'), 'Not enough disk space');
  assert.equal(format.formatErrorReason('SERVER_FORBIDDEN'), 'Access denied (403)');
  assert.equal(
    format.formatErrorReason('CAPTCHA required on hoster page'),
    'CAPTCHA required on hoster page'
  );
  assert.equal(
    format.formatErrorReason('Hoster resolution timed out'),
    'Hoster resolution timed out'
  );
});
