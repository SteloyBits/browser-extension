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

test('getQualityRank and getUniqueQualities order qualities highest-first', () => {
  assert.ok(parser.getQualityRank('4K') > parser.getQualityRank('1080P'));
  assert.equal(parser.getQualityRank('4K'), parser.getQualityRank('2160P'));
  assert.ok(parser.getQualityRank('1080P') > parser.getQualityRank('720P'));
  assert.ok(parser.getQualityRank('720P') > parser.getQualityRank('480P'));
  assert.ok(parser.getQualityRank('480P') > parser.getQualityRank('Standard'));

  const sorted = parser.getUniqueQualities([
    { quality: 'Standard' },
    { quality: '720P' },
    { quality: '1080P' },
    { quality: '720P' },
    { quality: '480P' },
    { quality: '2160P' }
  ]);
  assert.deepEqual([...sorted], ['2160P', '1080P', '720P', '480P', 'Standard']);
});

test('selectBestEpisodes picks highest quality, prefers direct links over hosters, and handles empty input', () => {
  const empty = parser.selectBestEpisodes([]);
  assert.deepEqual(
    { selected: [...empty.selected], duplicateCount: empty.duplicateCount, fallbackUrls: [...empty.fallbackUrls] },
    { selected: [], duplicateCount: 0, fallbackUrls: [] }
  );

  const candidates = [
    {
      code: 'S01E01', season: 1, episode: 1, quality: '720P', score: 10,
      url: 'https://cdn.example.com/S01E01.720p.mp4'
    },
    {
      code: 'S01E01', season: 1, episode: 1, quality: '1080P', score: 12,
      url: 'https://downloadwella.com/abc/S01E01.1080p.mkv.html'
    },
    {
      code: 'S01E01', season: 1, episode: 1, quality: '1080P', score: 8,
      url: 'https://cdn.example.com/S01E01.1080p.mp4'
    },
    {
      code: 'S01E02', season: 1, episode: 2, quality: '720P', score: 10,
      url: 'https://cdn.example.com/S01E02.720p.mp4'
    }
  ];

  const best = parser.selectBestEpisodes(candidates, 'ALL');
  assert.equal(best.selected.length, 2);
  assert.equal(best.duplicateCount, 2);
  assert.deepEqual([...best.fallbackUrls], []);
  assert.equal(best.selected[0].url, 'https://cdn.example.com/S01E01.1080p.mp4');
  assert.equal(best.selected[1].url, 'https://cdn.example.com/S01E02.720p.mp4');
});

test('selectBestEpisodes honors preferredQuality and tracks fallbacks', () => {
  const candidates = [
    {
      code: 'S01E01', season: 1, episode: 1, quality: '1080P', score: 10,
      url: 'https://cdn.example.com/S01E01.1080p.mp4'
    },
    {
      code: 'S01E01', season: 1, episode: 1, quality: '720P', score: 10,
      url: 'https://cdn.example.com/S01E01.720p.mp4'
    },
    {
      code: 'S01E02', season: 1, episode: 2, quality: '1080P', score: 10,
      url: 'https://cdn.example.com/S01E02.1080p.mp4'
    },
    {
      code: 'S01E02', season: 1, episode: 2, quality: '480P', score: 10,
      url: 'https://cdn.example.com/S01E02.480p.mp4'
    },
    {
      code: 'S02E01', season: 2, episode: 1, quality: '720P', score: 10,
      url: 'https://cdn.example.com/S02E01.720p.mp4'
    }
  ];

  const res = parser.selectBestEpisodes(candidates, '720P');
  assert.equal(res.selected.length, 3);
  assert.equal(res.duplicateCount, 2);
  assert.equal(res.selected[0].url, 'https://cdn.example.com/S01E01.720p.mp4');
  assert.equal(res.selected[1].url, 'https://cdn.example.com/S01E02.1080p.mp4');
  assert.equal(res.selected[2].url, 'https://cdn.example.com/S02E01.720p.mp4');
  assert.deepEqual([...res.fallbackUrls], ['https://cdn.example.com/S01E02.1080p.mp4']);
});
