import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const parserPath = path.resolve(__dirname, '../src/shared/episode-parser.js');
const parserSource = fs.readFileSync(parserPath, 'utf8');

const sandbox = { globalThis: {} };
sandbox.globalThis = sandbox;
vm.runInNewContext(parserSource, sandbox);
const { parser } = sandbox.EBD;

test('parseEpisodeMeta handles S01E02, 1x02, and Season/Episode formats', () => {
  assert.deepEqual({ ...parser.parseEpisodeMeta(['Show.S02E05.1080p.mkv']) }, {
    season: 2,
    episode: 5,
    quality: '1080P'
  });

  assert.deepEqual({ ...parser.parseEpisodeMeta(['Episode 3x12 720p']) }, {
    season: 3,
    episode: 12,
    quality: '720P'
  });

  assert.deepEqual({ ...parser.parseEpisodeMeta(['Season 1 - Episode 9']) }, {
    season: 1,
    episode: 9,
    quality: null
  });
});

test('analyzeCandidateLink accepts valid episode links and rejects noise/subtitles', () => {
  const valid = parser.analyzeCandidateLink({
    url: 'https://cdn.example.com/files/Star_Odyssey_S01E04_1080p.mp4',
    text: 'Download S01E04 (1080p)',
    downloadAttr: '',
    titleAttr: '',
    contextText: 'Season 1 Episode 4'
  });

  assert.ok(valid);
  assert.equal(valid.season, 1);
  assert.equal(valid.episode, 4);
  assert.equal(valid.code, 'S01E04');
  assert.equal(valid.quality, '1080P');
  assert.equal(valid.ext, '.mp4');

  const subtitle = parser.analyzeCandidateLink({
    url: 'https://cdn.example.com/files/Star_Odyssey_S01E04.srt',
    text: 'Download Subtitles S01E04',
    downloadAttr: '',
    titleAttr: '',
    contextText: ''
  });
  assert.equal(subtitle, null);

  const navLink = parser.analyzeCandidateLink({
    url: 'https://example.com/login',
    text: 'Login',
    downloadAttr: '',
    titleAttr: '',
    contextText: ''
  });
  assert.equal(navLink, null);
});

test('buildDownloadPath sanitizes series title and formats season folder', () => {
  const rel = parser.buildDownloadPath('Star: Odyssey? (2025) - Download', {
    season: 2,
    code: 'S02E01',
    filename: 'S02E01 [1080P].mkv'
  });
  assert.equal(rel, 'Star Odyssey (2025) - Download/Season 02/S02E01 [1080P].mkv');

  const cleaned = parser.inferSeriesTitle('Star: Odyssey? (2025) - Download All Episodes');
  assert.equal(cleaned, 'Star Odyssey');

  const nkiriTitle = parser.inferSeriesTitle('DOWNLOAD Only Murders in the Building S03 (Complete) | TV Series');
  assert.equal(nkiriTitle, 'Only Murders in the Building S03');
});

test('analyzeCandidateLink and isIntermediateHosterUrl handle downloadwella and wetafiles links', () => {
  const hosterUrl = 'https://downloadwella.com/h2bl32kfcvu5/Only.Murders.in.the.Building.S03E01.(NKIRI.COM).mkv.html';
  const parsed = parser.analyzeCandidateLink({
    url: hosterUrl,
    text: 'Download Episode',
    downloadAttr: '',
    titleAttr: '',
    contextText: 'Episode 1 Download Episode'
  });

  assert.ok(parsed);
  assert.equal(parsed.code, 'S03E01');
  assert.equal(parsed.ext, '.mkv');
  assert.equal(parser.isIntermediateHosterUrl(hosterUrl), true);
  assert.equal(parser.isIntermediateHosterUrl('https://cdn.example.com/S03E01.mkv'), false);
});
