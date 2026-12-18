(function (global) {
  'use strict';

  const root = global.EBD || (global.EBD = {});

  const VIDEO_EXT_RE = /\.(mp4|mkv|avi|webm|mov|m4v|ts|flv|wmv)(?:[?#]|$)/i;
  const HOSTED_VIDEO_EXT_RE = /\.(mp4|mkv|avi|webm|mov|m4v|ts|flv|wmv)\.html?(?:[?#]|$)/i;
  const ARCHIVE_EXT_RE = /\.(zip|rar|7z)(?:[?#]|$)/i;
  const SUBTITLE_EXT_RE = /\.(srt|vtt|ass|ssa|sub)(?:[?#]|$)/i;
  const KNOWN_HOSTER_RE = /^https?:\/\/([^/]+\.)?(downloadwella\.com|wetafiles\.com)\//i;

  const SXXEXX_RE = /\bS(\d{1,2})[\s._-]*E(\d{1,3})\b/i;
  const X_FORMAT_RE = /\b(\d{1,2})x(\d{1,3})\b/i;
  const SEASON_EP_RE = /\bSeason[\s._-]*(\d{1,2})[\s._,-]*(?:Episode|Ep\.?)[\s._-]*(\d{1,3})\b/i;
  const EP_ONLY_RE = /\b(?:Episode|Ep\.?)[\s._-]*(\d{1,3})\b/i;
  const SEASON_ONLY_RE = /\bSeason[\s._-]*(\d{1,2})\b/i;
  const QUALITY_RE = /\b(2160p|4K|1080p|720p|480p|360p|WEB-DL|WEBRip|BluRay|HDRip)\b/i;

  const NON_DOWNLOAD_PATH_RE = /\/(login|signin|register|signup|account|profile|search|tag|category|genre|about|contact|privacy|terms)\b/i;

  function pad2(n) {
    return String(n).padStart(2, '0');
  }

  /**
   * Sanitize a path segment (folder or filename) for Windows, macOS, and Linux.
   */
  function sanitizePathSegment(name, fallback = 'Unknown') {
    if (!name || typeof name !== 'string') return fallback;
    const cleaned = name
      .replace(/[<>:"/\\|?*\x00-\x1f]/g, ' ')
      .replace(/\s+/g, ' ')
      .trim()
      .replace(/^\.+|\.+$/g, '');
    return cleaned || fallback;
  }

  /**
   * Extract file extension from URL or filename, defaulting to `.mp4` for unknown streams.
   */
  function extractExtension(url, downloadAttr) {
    const candidates = [downloadAttr, url].filter(Boolean);
    for (const item of candidates) {
      const videoMatch = item.match(VIDEO_EXT_RE);
      if (videoMatch) return `.${videoMatch[1].toLowerCase()}`;
      const hostedMatch = item.match(HOSTED_VIDEO_EXT_RE);
      if (hostedMatch) return `.${hostedMatch[1].toLowerCase()}`;
      const archiveMatch = item.match(ARCHIVE_EXT_RE);
      if (archiveMatch) return `.${archiveMatch[1].toLowerCase()}`;
    }
    return '.mp4';
  }

  /**
   * Determine whether a URL points to an intermediate hoster HTML page rather than a direct file.
   */
  function isIntermediateHosterUrl(url) {
    if (!url || typeof url !== 'string') return false;
    if (HOSTED_VIDEO_EXT_RE.test(url)) return true;
    if (KNOWN_HOSTER_RE.test(url) && !VIDEO_EXT_RE.test(url) && !ARCHIVE_EXT_RE.test(url)) {
      return true;
    }
    return /\.html?(?:[?#]|$)/i.test(url);
  }

  /**
   * Parse season, episode, and quality from one or more text sources.
   */
  function parseEpisodeMeta(sources) {
    const combined = sources.filter(Boolean).join(' ');

    let season = null;
    let episode = null;

    let match = combined.match(SXXEXX_RE);
    if (match) {
      season = parseInt(match[1], 10);
      episode = parseInt(match[2], 10);
    } else if ((match = combined.match(X_FORMAT_RE))) {
      season = parseInt(match[1], 10);
      episode = parseInt(match[2], 10);
    } else if ((match = combined.match(SEASON_EP_RE))) {
      season = parseInt(match[1], 10);
      episode = parseInt(match[2], 10);
    } else if ((match = combined.match(EP_ONLY_RE))) {
      episode = parseInt(match[1], 10);
      const seasonMatch = combined.match(SEASON_ONLY_RE);
      season = seasonMatch ? parseInt(seasonMatch[1], 10) : 1;
    }

    const qualityMatch = combined.match(QUALITY_RE);
    const quality = qualityMatch ? qualityMatch[1].toUpperCase() : null;

    return { season, episode, quality };
  }

  /**
   * Clean a page title or heading into a neat series folder name.
   */
  function inferSeriesTitle(rawTitle) {
    if (!rawTitle || typeof rawTitle !== 'string') return 'Series Downloads';
    const cleaned = rawTitle
      .replace(/\s*[-|–—:]\s*(Download|Watch|Free|Full|HD|Episodes?|Season\s*\d+|TV\s*Series).*$/i, '')
      .replace(/\b(Download|Watch Online|Full Series|All Episodes|Complete)\b/gi, '')
      .replace(/\(\s*\)/g, '')
      .replace(/\(\d{4}\)/g, '')
      .replace(/\s+/g, ' ')
      .trim();
    return sanitizePathSegment(cleaned, 'Series Downloads');
  }

  /**
   * Score and parse a candidate link object:
   * { url, text, downloadAttr, contextText, titleAttr }
   * Returns null if the link is not a plausible episode download.
   */
  function analyzeCandidateLink(candidate) {
    const url = (candidate.url || '').trim();
    if (!url || /^(javascript:|mailto:|tel:|#)/i.test(url)) return null;
    if (SUBTITLE_EXT_RE.test(url)) return null;
    if (NON_DOWNLOAD_PATH_RE.test(url) && !VIDEO_EXT_RE.test(url)) return null;

    const hasVideoExt = VIDEO_EXT_RE.test(url) || VIDEO_EXT_RE.test(candidate.downloadAttr || '');
    const hasArchiveExt = ARCHIVE_EXT_RE.test(url) || ARCHIVE_EXT_RE.test(candidate.downloadAttr || '');
    const hasDownloadAttr = Boolean(candidate.downloadAttr);
    const hasDownloadKeyword = /\b(download|dl|mirror|direct|mp4|mkv|1080p|720p|480p)\b/i.test(
      `${candidate.text || ''} ${candidate.titleAttr || ''} ${url}`
    );

    // Extract episode info from URL + link text + immediate context (e.g. row/card)
    const meta = parseEpisodeMeta([
      candidate.downloadAttr,
      url,
      candidate.text,
      candidate.titleAttr,
      candidate.contextText
    ]);

    const hasEpisodePattern = meta.episode !== null;

    // Require strong signal: either an episode pattern + download/media signal,
    // or a direct video/archive file with an episode pattern.
    let score = 0;
    if (hasVideoExt) score += 4;
    if (hasArchiveExt) score += 2;
    if (hasDownloadAttr) score += 3;
    if (hasEpisodePattern) score += 4;
    if (hasDownloadKeyword) score += 2;

    if (!hasEpisodePattern || score < 6) {
      return null;
    }

    const season = meta.season ?? 1;
    const episode = meta.episode;
    const ext = extractExtension(url, candidate.downloadAttr);
    const code = `S${pad2(season)}E${pad2(episode)}`;
    const qualityTag = meta.quality ? ` [${meta.quality}]` : '';
    const filename = sanitizePathSegment(`${code}${qualityTag}${ext}`, `${code}${ext}`);

    return {
      url,
      season,
      episode,
      code,
      quality: meta.quality || 'Standard',
      ext,
      filename,
      label: (candidate.text || candidate.downloadAttr || code).trim().slice(0, 80),
      score
    };
  }

  /**
   * Build the relative download path inside the browser's Downloads directory.
   */
  function buildDownloadPath(seriesTitle, item) {
    const safeSeries = sanitizePathSegment(seriesTitle, 'Series Downloads');
    const seasonFolder = `Season ${pad2(item.season)}`;
    const safeFilename = sanitizePathSegment(item.filename, `${item.code}.mp4`);
    return `${safeSeries}/${seasonFolder}/${safeFilename}`;
  }

  root.parser = {
    pad2,
    sanitizePathSegment,
    extractExtension,
    isIntermediateHosterUrl,
    parseEpisodeMeta,
    inferSeriesTitle,
    analyzeCandidateLink,
    buildDownloadPath
  };
})(typeof globalThis !== 'undefined' ? globalThis : self);
