(function (global) {
  'use strict';

  const { api, parser } = global.EBD;
  const HOST_ID = 'ebd-floating-host';
  const PREFS_KEY = 'ebdPreferences';

  let detectedState = {
    seriesTitle: 'Series Downloads',
    episodes: [],
    url: global.location.href
  };
  let prefs = {
    dedupeEnabled: true,
    preferredQuality: 'ALL'
  };
  let dismissed = false;
  let drawerOpen = false;
  let shadowRoot = null;

  async function loadPreferences() {
    try {
      const saved = await api.storage.local.get(PREFS_KEY);
      const raw = saved && saved[PREFS_KEY];
      if (raw && typeof raw === 'object') {
        prefs = {
          dedupeEnabled: raw.dedupeEnabled !== false,
          preferredQuality: typeof raw.preferredQuality === 'string' ? raw.preferredQuality : 'ALL'
        };
      }
    } catch {
      // keep defaults
    }
  }

  async function savePreferences() {
    try {
      await api.storage.local.set({ [PREFS_KEY]: prefs });
    } catch {
      // ignore storage errors
    }
  }

  function getContextText(el) {
    const container = el.closest('tr, li, article, .episode, .episode-item, .download-row, .card') || el.parentElement;
    if (!container) return '';
    return (container.textContent || '').replace(/\s+/g, ' ').trim().slice(0, 160);
  }

  function detectPageTitle() {
    const h1 = document.querySelector('h1');
    const raw = (h1 && h1.textContent && h1.textContent.trim()) || document.title || 'Series Downloads';
    return parser.inferSeriesTitle(raw);
  }

  function scanPageForEpisodes() {
    const anchors = document.querySelectorAll('a[href]');
    const seenUrls = new Set();
    const results = [];

    for (const a of anchors) {
      const href = a.href;
      if (!href || seenUrls.has(href)) continue;

      const parsed = parser.analyzeCandidateLink({
        url: href,
        text: a.textContent,
        downloadAttr: a.getAttribute('download') || '',
        titleAttr: a.getAttribute('title') || '',
        contextText: getContextText(a)
      });

      if (parsed) {
        seenUrls.add(href);
        results.push(parsed);
      }
    }

    results.sort((a, b) => {
      if (a.season !== b.season) return a.season - b.season;
      if (a.episode !== b.episode) return a.episode - b.episode;
      return b.score - a.score;
    });

    detectedState = {
      seriesTitle: detectPageTitle(),
      episodes: results,
      url: global.location.href
    };

    return detectedState;
  }

  function countDistinctEpisodes(episodes) {
    return new Set(episodes.map((ep) => ep.code)).size;
  }

  function ensureShadowHost() {
    let host = document.getElementById(HOST_ID);
    if (!host) {
      host = document.createElement('div');
      host.id = HOST_ID;
      host.style.all = 'initial';
      host.style.position = 'fixed';
      host.style.zIndex = '2147483647';
      host.style.bottom = '20px';
      host.style.right = '20px';
      document.documentElement.appendChild(host);
      shadowRoot = host.attachShadow({ mode: 'open' });
    }
    return shadowRoot;
  }

  function removeFloatingUI() {
    const host = document.getElementById(HOST_ID);
    if (host) host.remove();
    shadowRoot = null;
  }

  function renderUI() {
    if (dismissed || countDistinctEpisodes(detectedState.episodes) < 2) {
      removeFloatingUI();
      return;
    }

    const root = ensureShadowHost();
    const totalCount = detectedState.episodes.length;
    const distinctCount = countDistinctEpisodes(detectedState.episodes);
    const qualities = parser.getUniqueQualities(detectedState.episodes);
    const seasons = Array.from(new Set(detectedState.episodes.map((e) => e.season))).sort((a, b) => a - b);
    const selectedQuality = prefs.preferredQuality !== 'ALL' && qualities.includes(prefs.preferredQuality)
      ? prefs.preferredQuality
      : 'ALL';
    const defaultQualityLabel = prefs.dedupeEnabled ? 'Best Quality' : 'All Qualities';

    root.innerHTML = `
      <style>
        :host {
          font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif;
          color: #111827;
        }
        .pill {
          display: inline-flex;
          align-items: center;
          gap: 8px;
          background: #4f46e5;
          color: #ffffff;
          border: none;
          border-radius: 9999px;
          padding: 10px 16px;
          font-size: 13px;
          font-weight: 600;
          box-shadow: 0 10px 25px rgba(79, 70, 229, 0.35);
          cursor: pointer;
          transition: transform 0.15s ease, background 0.15s ease;
        }
        .pill:hover {
          background: #4338ca;
          transform: translateY(-1px);
        }
        .pill-wrap {
          display: flex;
          align-items: center;
          gap: 6px;
        }
        .dismiss-btn {
          width: 26px;
          height: 26px;
          border-radius: 50%;
          border: none;
          background: rgba(17, 24, 39, 0.75);
          color: #fff;
          cursor: pointer;
          font-size: 14px;
          line-height: 1;
        }
        .drawer {
          width: 380px;
          max-width: calc(100vw - 40px);
          max-height: 75vh;
          background: #ffffff;
          border: 1px solid #e5e7eb;
          border-radius: 14px;
          box-shadow: 0 20px 45px rgba(0, 0, 0, 0.22);
          display: flex;
          flex-direction: column;
          overflow: hidden;
        }
        .header {
          padding: 12px 16px;
          background: #4f46e5;
          color: #fff;
          display: flex;
          justify-content: space-between;
          align-items: center;
        }
        .header h3 {
          margin: 0;
          font-size: 14px;
          font-weight: 600;
        }
        .close-btn {
          background: transparent;
          border: none;
          color: #fff;
          font-size: 18px;
          cursor: pointer;
        }
        .controls {
          padding: 10px 14px;
          border-bottom: 1px solid #e5e7eb;
          display: flex;
          flex-direction: column;
          gap: 8px;
          background: #f9fafb;
        }
        .row {
          display: flex;
          gap: 8px;
          align-items: center;
        }
        label {
          font-size: 12px;
          color: #4b5563;
          font-weight: 500;
        }
        input[type="text"], select {
          flex: 1;
          padding: 6px 8px;
          border: 1px solid #d1d5db;
          border-radius: 6px;
          font-size: 12px;
        }
        .list {
          flex: 1;
          overflow-y: auto;
          padding: 8px 14px;
          max-height: 320px;
        }
        .ep-item {
          display: flex;
          align-items: center;
          gap: 8px;
          padding: 6px 0;
          border-bottom: 1px solid #f3f4f6;
          font-size: 12px;
        }
        .ep-code {
          font-weight: 700;
          color: #4f46e5;
          min-width: 56px;
        }
        .ep-name {
          flex: 1;
          overflow: hidden;
          text-overflow: ellipsis;
          white-space: nowrap;
        }
        .badge {
          font-size: 10px;
          padding: 2px 6px;
          border-radius: 4px;
          background: #eef2ff;
          color: #4338ca;
          font-weight: 600;
        }
        .badge.fallback {
          background: #fef3c7;
          color: #92400e;
        }
        .dedupe-row {
          display: flex;
          align-items: center;
          justify-content: space-between;
          gap: 8px;
        }
        .checkbox-label {
          display: inline-flex;
          align-items: center;
          gap: 6px;
          font-size: 12px;
          color: #374151;
          font-weight: 500;
          cursor: pointer;
          user-select: none;
        }
        .dedupe-note {
          font-size: 11px;
          color: #6b7280;
          white-space: nowrap;
        }
        .footer {
          padding: 10px 14px;
          border-top: 1px solid #e5e7eb;
          display: flex;
          justify-content: space-between;
          align-items: center;
          gap: 8px;
          background: #fff;
        }
        .btn-primary {
          background: #4f46e5;
          color: #fff;
          border: none;
          border-radius: 8px;
          padding: 8px 14px;
          font-size: 12px;
          font-weight: 600;
          cursor: pointer;
        }
        .btn-primary:hover { background: #4338ca; }
        .btn-link {
          background: none;
          border: none;
          color: #4f46e5;
          font-size: 12px;
          cursor: pointer;
          padding: 0;
        }
        .status {
          font-size: 11px;
          color: #059669;
          padding: 0 14px 8px;
          display: none;
        }
      </style>

      ${drawerOpen ? `
        <div class="drawer">
          <div class="header">
            <h3>Detected ${distinctCount} Episodes (${totalCount} links)</h3>
            <button class="close-btn" id="ebd-close" title="Minimize">×</button>
          </div>
          <div class="controls">
            <div class="row">
              <label for="ebd-folder">Folder:</label>
              <input type="text" id="ebd-folder" value="${escapeHtml(detectedState.seriesTitle)}" />
            </div>
            <div class="row">
              <select id="ebd-season" title="Filter by season">
                <option value="ALL">All Seasons</option>
                ${seasons.map((s) => `<option value="${s}">Season ${parser.pad2(s)}</option>`).join('')}
              </select>
              <select id="ebd-quality" title="Filter or prefer quality">
                <option value="ALL">${defaultQualityLabel}</option>
                ${qualities.map((q) => `<option value="${escapeHtml(q)}"${q === selectedQuality ? ' selected' : ''}>${escapeHtml(q)}</option>`).join('')}
              </select>
              <button class="btn-link" id="ebd-toggle-all">Select None</button>
            </div>
            <div class="dedupe-row">
              <label class="checkbox-label">
                <input type="checkbox" id="ebd-dedupe"${prefs.dedupeEnabled ? ' checked' : ''} />
                <span>Best link per episode</span>
              </label>
              <span class="dedupe-note" id="ebd-dedupe-note"></span>
            </div>
          </div>
          <div class="list" id="ebd-list">
            ${detectedState.episodes.map((ep, idx) => `
              <label class="ep-item" data-season="${ep.season}" data-quality="${escapeHtml(ep.quality)}">
                <input type="checkbox" class="ebd-check" data-index="${idx}" checked />
                <span class="ep-code">${escapeHtml(ep.code)}</span>
                <span class="ep-name" title="${escapeHtml(ep.filename)}">${escapeHtml(ep.label)}</span>
                <span class="badge">${escapeHtml(ep.quality)}</span>
              </label>
            `).join('')}
          </div>
          <div class="status" id="ebd-status"></div>
          <div class="footer">
            <span style="font-size:11px;color:#6b7280;" id="ebd-selected-count">${totalCount} selected</span>
            <button class="btn-primary" id="ebd-download-btn">Download Selected</button>
          </div>
        </div>
      ` : `
        <div class="pill-wrap">
          <button class="pill" id="ebd-open-btn">
            <span>⬇</span>
            <span>Download All Episodes (${distinctCount})</span>
          </button>
          <button class="dismiss-btn" id="ebd-dismiss-btn" title="Dismiss">×</button>
        </div>
      `}
    `;

    bindEvents(root);
  }

  function escapeHtml(str) {
    return String(str)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  function bindEvents(root) {
    if (!drawerOpen) {
      root.getElementById('ebd-open-btn')?.addEventListener('click', () => {
        drawerOpen = true;
        renderUI();
      });
      root.getElementById('ebd-dismiss-btn')?.addEventListener('click', () => {
        dismissed = true;
        removeFloatingUI();
      });
      return;
    }

    root.getElementById('ebd-close')?.addEventListener('click', () => {
      drawerOpen = false;
      renderUI();
    });

    const seasonSelect = root.getElementById('ebd-season');
    const qualitySelect = root.getElementById('ebd-quality');
    const dedupeCheckbox = root.getElementById('ebd-dedupe');
    const dedupeNote = root.getElementById('ebd-dedupe-note');
    const toggleAllBtn = root.getElementById('ebd-toggle-all');
    const countEl = root.getElementById('ebd-selected-count');
    const statusEl = root.getElementById('ebd-status');

    let allSelected = true;

    function updateSelectedCount() {
      const checkedBoxes = Array.from(root.querySelectorAll('.ebd-check:checked'));
      const checked = checkedBoxes.length;
      if (countEl) {
        if (!dedupeCheckbox?.checked && checked > 0) {
          const uniqueCodes = new Set(
            checkedBoxes.map((cb) => detectedState.episodes[Number(cb.dataset.index)]?.code).filter(Boolean)
          ).size;
          if (checked > uniqueCodes) {
            countEl.textContent = `${checked} links (${uniqueCodes} ep${uniqueCodes === 1 ? '' : 's'}) selected`;
            return;
          }
        }
        countEl.textContent = `${checked} episode${checked === 1 ? '' : 's'} selected`;
      }
    }

    function applyFilters() {
      const seasonVal = seasonSelect ? seasonSelect.value : 'ALL';
      const qualityVal = qualitySelect ? qualitySelect.value : 'ALL';
      const dedupeOn = Boolean(dedupeCheckbox?.checked);

      const defaultOpt = qualitySelect?.querySelector('option[value="ALL"]');
      if (defaultOpt) {
        defaultOpt.textContent = dedupeOn ? 'Best Quality' : 'All Qualities';
      }

      const items = Array.from(root.querySelectorAll('.ep-item'));
      if (dedupeOn) {
        const seasonMatches = detectedState.episodes.filter(
          (ep) => seasonVal === 'ALL' || String(ep.season) === seasonVal
        );
        const { selected, duplicateCount, fallbackUrls } = parser.selectBestEpisodes(
          seasonMatches,
          qualityVal
        );
        const selectedSet = new Set(selected);
        const fallbackSet = new Set(fallbackUrls);

        for (const item of items) {
          const cb = item.querySelector('.ebd-check');
          const ep = detectedState.episodes[Number(cb?.dataset.index)];
          const match = Boolean(ep) && selectedSet.has(ep);
          item.style.display = match ? 'flex' : 'none';
          if (cb) cb.checked = match;

          const badge = item.querySelector('.badge');
          if (badge && ep) {
            const isFallback = match && fallbackSet.has(ep.url);
            badge.classList.toggle('fallback', isFallback);
            badge.title = isFallback
              ? `Preferred ${qualityVal} unavailable; using ${ep.quality}`
              : '';
          }
        }

        if (dedupeNote) {
          const noteParts = [];
          if (duplicateCount > 0) {
            noteParts.push(`${duplicateCount} dup${duplicateCount === 1 ? '' : 's'} hidden`);
          }
          if (fallbackUrls.length > 0) {
            noteParts.push(`${fallbackUrls.length} fallback${fallbackUrls.length === 1 ? '' : 's'}`);
          }
          dedupeNote.textContent = noteParts.join(' • ');
        }
      } else {
        for (const item of items) {
          const matchSeason = seasonVal === 'ALL' || item.dataset.season === seasonVal;
          const matchQuality = qualityVal === 'ALL' || item.dataset.quality === qualityVal;
          const match = matchSeason && matchQuality;
          item.style.display = match ? 'flex' : 'none';
          const cb = item.querySelector('.ebd-check');
          if (cb) cb.checked = match;

          const badge = item.querySelector('.badge');
          if (badge) {
            badge.classList.remove('fallback');
            badge.title = '';
          }
        }
        if (dedupeNote) dedupeNote.textContent = '';
      }

      allSelected = true;
      if (toggleAllBtn) toggleAllBtn.textContent = 'Select None';
      updateSelectedCount();
    }

    seasonSelect?.addEventListener('change', applyFilters);
    qualitySelect?.addEventListener('change', () => {
      prefs.preferredQuality = qualitySelect.value;
      savePreferences();
      applyFilters();
    });
    dedupeCheckbox?.addEventListener('change', () => {
      prefs.dedupeEnabled = dedupeCheckbox.checked;
      savePreferences();
      applyFilters();
    });

    toggleAllBtn?.addEventListener('click', () => {
      allSelected = !allSelected;
      for (const cb of root.querySelectorAll('.ebd-check')) {
        if (cb.closest('.ep-item').style.display !== 'none') {
          cb.checked = allSelected;
        }
      }
      toggleAllBtn.textContent = allSelected ? 'Select None' : 'Select All';
      updateSelectedCount();
    });

    applyFilters();

    root.getElementById('ebd-list')?.addEventListener('change', updateSelectedCount);

    root.getElementById('ebd-download-btn')?.addEventListener('click', async () => {
      const folderInput = root.getElementById('ebd-folder');
      const seriesTitle = (folderInput && folderInput.value.trim()) || detectedState.seriesTitle;
      const selected = [];

      for (const cb of root.querySelectorAll('.ebd-check:checked')) {
        const idx = Number(cb.dataset.index);
        if (detectedState.episodes[idx]) {
          selected.push(detectedState.episodes[idx]);
        }
      }

      if (selected.length === 0) return;

      const btn = root.getElementById('ebd-download-btn');
      btn.disabled = true;
      btn.textContent = 'Queueing...';

      try {
        const response = await api.runtime.sendMessage({
          type: 'START_BATCH_DOWNLOAD',
          payload: {
            seriesTitle,
            episodes: selected
          }
        });
        statusEl.style.display = 'block';
        statusEl.textContent = `Queued ${response?.queued ?? selected.length} episodes into Downloads/${parser.sanitizePathSegment(seriesTitle)}/`;
        btn.textContent = 'Queued!';
      } catch (err) {
        statusEl.style.display = 'block';
        statusEl.style.color = '#dc2626';
        statusEl.textContent = `Error: ${err.message || 'Could not queue downloads'}`;
        btn.disabled = false;
        btn.textContent = 'Download Selected';
      }
    });
  }

  // Listen for popup requests
  api.runtime.onMessage.addListener((message, _sender, sendResponse) => {
    if (message?.type === 'GET_DETECTED_EPISODES') {
      scanPageForEpisodes();
      renderUI();
      sendResponse(detectedState);
      return false;
    }
    return false;
  });

  // Initial scan + debounced MutationObserver for dynamic pages
  let scanTimer = null;
  function scheduleScan() {
    clearTimeout(scanTimer);
    scanTimer = setTimeout(() => {
      const prevCount = detectedState.episodes.length;
      scanPageForEpisodes();
      if (detectedState.episodes.length !== prevCount || !document.getElementById(HOST_ID)) {
        if (!drawerOpen) renderUI();
      }
    }, 600);
  }

  loadPreferences();
  scanPageForEpisodes();
  renderUI();

  const observer = new MutationObserver(scheduleScan);
  if (document.body) {
    observer.observe(document.body, { childList: true, subtree: true });
  }
})(typeof globalThis !== 'undefined' ? globalThis : self);
