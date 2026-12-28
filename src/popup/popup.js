(function (global) {
  'use strict';

  const { api, parser, format } = global.EBD;
  const PREFS_KEY = 'ebdPreferences';

  const tabs = document.querySelectorAll('.tab');
  const panels = {
    page: document.getElementById('tab-page'),
    queue: document.getElementById('tab-queue')
  };

  const seriesFolderInput = document.getElementById('series-folder');
  const seasonFilter = document.getElementById('season-filter');
  const qualityFilter = document.getElementById('quality-filter');
  const dedupeToggle = document.getElementById('dedupe-toggle');
  const dedupeNoteEl = document.getElementById('dedupe-note');
  const toggleSelectBtn = document.getElementById('toggle-select');
  const rescanBtn = document.getElementById('rescan-btn');
  const episodeListEl = document.getElementById('episode-list');
  const pageEmptyEl = document.getElementById('page-empty');
  const selectedSummaryEl = document.getElementById('selected-summary');
  const downloadBtn = document.getElementById('download-btn');

  const queueBadge = document.getElementById('queue-badge');
  const concurrencySelect = document.getElementById('concurrency-select');
  const pauseResumeBtn = document.getElementById('pause-resume-btn');
  const retryBtn = document.getElementById('retry-btn');
  const clearBtn = document.getElementById('clear-btn');
  const cancelAllBtn = document.getElementById('cancel-all-btn');
  const queueEmptyEl = document.getElementById('queue-empty');
  const queueSummaryEl = document.getElementById('queue-summary');
  const queueListEl = document.getElementById('queue-list');

  let pageEpisodes = [];
  let allSelected = true;
  let prefs = {
    dedupeEnabled: true,
    preferredQuality: 'ALL'
  };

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
    dedupeToggle.checked = prefs.dedupeEnabled;
  }

  async function savePreferences() {
    try {
      await api.storage.local.set({ [PREFS_KEY]: prefs });
    } catch {
      // ignore storage errors
    }
  }

  function switchTab(target) {
    tabs.forEach((t) => t.classList.toggle('active', t.dataset.tab === target));
    Object.entries(panels).forEach(([key, el]) => {
      el.classList.toggle('active', key === target);
    });
  }

  tabs.forEach((tab) => {
    tab.addEventListener('click', () => switchTab(tab.dataset.tab));
  });

  function escapeHtml(str) {
    return String(str)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  function updateSelectedSummary() {
    const checkedBoxes = Array.from(episodeListEl.querySelectorAll('.ep-check:checked'));
    const checked = checkedBoxes.length;
    if (!dedupeToggle.checked && checked > 0) {
      const uniqueCodes = new Set(
        checkedBoxes.map((cb) => pageEpisodes[Number(cb.dataset.index)]?.code).filter(Boolean)
      ).size;
      if (checked > uniqueCodes) {
        selectedSummaryEl.textContent = `${checked} links (${uniqueCodes} ep${uniqueCodes === 1 ? '' : 's'}) selected`;
        downloadBtn.disabled = false;
        return;
      }
    }
    selectedSummaryEl.textContent = `${checked} episode${checked === 1 ? '' : 's'} selected`;
    downloadBtn.disabled = checked === 0;
  }

  function updateQualityDefaultLabel() {
    const defaultOpt = qualityFilter.querySelector('option[value="ALL"]');
    if (defaultOpt) {
      defaultOpt.textContent = dedupeToggle.checked ? 'Best Quality' : 'All Qualities';
    }
  }

  function renderPageEpisodes(data) {
    pageEpisodes = Array.isArray(data?.episodes) ? data.episodes : [];
    seriesFolderInput.value = data?.seriesTitle || 'Series Downloads';

    const seasons = Array.from(new Set(pageEpisodes.map((e) => e.season))).sort((a, b) => a - b);
    seasonFilter.innerHTML = `<option value="ALL">All Seasons</option>` +
      seasons.map((s) => `<option value="${s}">Season ${parser.pad2(s)}</option>`).join('');

    const qualities = parser.getUniqueQualities(pageEpisodes);
    const defaultLabel = prefs.dedupeEnabled ? 'Best Quality' : 'All Qualities';
    qualityFilter.innerHTML = `<option value="ALL">${defaultLabel}</option>` +
      qualities.map((q) => `<option value="${escapeHtml(q)}">${escapeHtml(q)}</option>`).join('');

    dedupeToggle.checked = prefs.dedupeEnabled;
    if (prefs.preferredQuality !== 'ALL' && qualities.includes(prefs.preferredQuality)) {
      qualityFilter.value = prefs.preferredQuality;
    } else {
      qualityFilter.value = 'ALL';
    }

    if (pageEpisodes.length === 0) {
      pageEmptyEl.classList.remove('hidden');
      dedupeNoteEl.classList.add('hidden');
      episodeListEl.innerHTML = '';
      updateSelectedSummary();
      return;
    }

    pageEmptyEl.classList.add('hidden');
    episodeListEl.innerHTML = pageEpisodes.map((ep, idx) => `
      <label class="item" data-season="${ep.season}" data-quality="${escapeHtml(ep.quality)}">
        <input type="checkbox" class="ep-check" data-index="${idx}" checked />
        <span class="ep-code">${escapeHtml(ep.code)}</span>
        <span class="ep-label" title="${escapeHtml(ep.filename)}">${escapeHtml(ep.label)}</span>
        <span class="tag">${escapeHtml(ep.quality)}</span>
      </label>
    `).join('');

    applyPageFilters();
  }

  async function scanActiveTab() {
    try {
      const [tab] = await api.tabs.query({ active: true, currentWindow: true });
      if (!tab?.id) {
        renderPageEpisodes({ episodes: [] });
        return;
      }
      const response = await api.tabs.sendMessage(tab.id, { type: 'GET_DETECTED_EPISODES' });
      renderPageEpisodes(response);
    } catch {
      renderPageEpisodes({ episodes: [] });
    }
  }

  function applyPageFilters() {
    const seasonVal = seasonFilter.value;
    const qualityVal = qualityFilter.value;
    const dedupeOn = dedupeToggle.checked;

    updateQualityDefaultLabel();

    const items = Array.from(episodeListEl.querySelectorAll('.item'));
    if (dedupeOn) {
      const seasonMatches = pageEpisodes.filter(
        (ep) => seasonVal === 'ALL' || String(ep.season) === seasonVal
      );
      const { selected, duplicateCount, fallbackUrls } = parser.selectBestEpisodes(
        seasonMatches,
        qualityVal
      );
      const selectedSet = new Set(selected);
      const fallbackSet = new Set(fallbackUrls);

      for (const item of items) {
        const cb = item.querySelector('.ep-check');
        const ep = pageEpisodes[Number(cb?.dataset.index)];
        const match = Boolean(ep) && selectedSet.has(ep);
        item.classList.toggle('hidden', !match);
        if (cb) cb.checked = match;

        const tag = item.querySelector('.tag');
        if (tag && ep) {
          const isFallback = match && fallbackSet.has(ep.url);
          tag.classList.toggle('tag-fallback', isFallback);
          tag.title = isFallback
            ? `Preferred ${qualityVal} unavailable; using ${ep.quality}`
            : '';
        }
      }

      const noteParts = [];
      if (duplicateCount > 0) {
        noteParts.push(`${duplicateCount} dup${duplicateCount === 1 ? '' : 's'} hidden`);
      }
      if (fallbackUrls.length > 0) {
        noteParts.push(`${fallbackUrls.length} fallback${fallbackUrls.length === 1 ? '' : 's'}`);
      }
      if (noteParts.length > 0) {
        dedupeNoteEl.textContent = noteParts.join(' • ');
        dedupeNoteEl.classList.remove('hidden');
      } else {
        dedupeNoteEl.classList.add('hidden');
      }
    } else {
      for (const item of items) {
        const matchSeason = seasonVal === 'ALL' || item.dataset.season === seasonVal;
        const matchQuality = qualityVal === 'ALL' || item.dataset.quality === qualityVal;
        const match = matchSeason && matchQuality;
        item.classList.toggle('hidden', !match);
        const cb = item.querySelector('.ep-check');
        if (cb) cb.checked = match;

        const tag = item.querySelector('.tag');
        if (tag) {
          tag.classList.remove('tag-fallback');
          tag.title = '';
        }
      }
      dedupeNoteEl.classList.add('hidden');
    }

    allSelected = true;
    toggleSelectBtn.textContent = 'Select None';
    updateSelectedSummary();
  }

  seasonFilter.addEventListener('change', applyPageFilters);
  qualityFilter.addEventListener('change', () => {
    prefs.preferredQuality = qualityFilter.value;
    savePreferences();
    applyPageFilters();
  });
  dedupeToggle.addEventListener('change', () => {
    prefs.dedupeEnabled = dedupeToggle.checked;
    savePreferences();
    applyPageFilters();
  });

  toggleSelectBtn.addEventListener('click', () => {
    allSelected = !allSelected;
    for (const cb of episodeListEl.querySelectorAll('.ep-check')) {
      if (!cb.closest('.item').classList.contains('hidden')) {
        cb.checked = allSelected;
      }
    }
    toggleSelectBtn.textContent = allSelected ? 'Select None' : 'Select All';
    updateSelectedSummary();
  });

  episodeListEl.addEventListener('change', updateSelectedSummary);
  rescanBtn.addEventListener('click', scanActiveTab);

  downloadBtn.addEventListener('click', async () => {
    const selected = [];
    for (const cb of episodeListEl.querySelectorAll('.ep-check:checked')) {
      const idx = Number(cb.dataset.index);
      if (pageEpisodes[idx]) selected.push(pageEpisodes[idx]);
    }
    if (selected.length === 0) return;

    downloadBtn.disabled = true;
    downloadBtn.textContent = 'Queueing...';

    await api.runtime.sendMessage({
      type: 'START_BATCH_DOWNLOAD',
      payload: {
        seriesTitle: seriesFolderInput.value.trim() || 'Series Downloads',
        episodes: selected
      }
    });

    downloadBtn.textContent = 'Download Selected';
    updateSelectedSummary();
    await refreshQueue();
    switchTab('queue');
  });

  function renderQueueActions(item) {
    const id = escapeHtml(item.id);
    const buttons = [];

    if (item.status === 'completed' && item.downloadId !== null) {
      buttons.push(`<button class="icon-btn" data-action="show" data-id="${id}" title="Show in folder" aria-label="Show in folder">📁</button>`);
    }
    if (item.status === 'failed' || item.status === 'cancelled') {
      buttons.push(`<button class="icon-btn" data-action="retry" data-id="${id}" title="Retry download" aria-label="Retry download">↻</button>`);
    }
    if (item.status === 'queued' || item.status === 'resolving' || item.status === 'downloading') {
      buttons.push(`<button class="icon-btn danger" data-action="cancel" data-id="${id}" title="Cancel download" aria-label="Cancel download">×</button>`);
    } else {
      buttons.push(`<button class="icon-btn danger" data-action="remove" data-id="${id}" title="Remove from queue" aria-label="Remove from queue">×</button>`);
    }

    return `<span class="queue-actions">${buttons.join('')}</span>`;
  }

  function renderQueue(queueState) {
    const items = queueState?.items || [];
    const activeCount = items.filter(
      (i) => i.status === 'queued' || i.status === 'resolving' || i.status === 'downloading'
    ).length;

    if (activeCount > 0) {
      queueBadge.textContent = String(activeCount);
      queueBadge.classList.remove('hidden');
    } else {
      queueBadge.classList.add('hidden');
    }

    concurrencySelect.value = String(queueState?.concurrency || 2);
    pauseResumeBtn.textContent = queueState?.paused ? 'Resume' : 'Pause';

    const doneCount = items.filter((i) => i.status === 'completed').length;
    const failedCount = items.filter((i) => i.status === 'failed').length;
    const clearableCount = items.filter(
      (i) => i.status === 'completed' || i.status === 'cancelled'
    ).length;

    retryBtn.disabled = failedCount === 0;
    clearBtn.disabled = clearableCount === 0;
    cancelAllBtn.disabled = items.length === 0;

    if (items.length === 0) {
      queueSummaryEl.classList.add('hidden');
      queueEmptyEl.classList.remove('hidden');
      queueListEl.innerHTML = '';
      return;
    }

    const totalSpeed = items.reduce(
      (sum, i) => sum + (i.status === 'downloading' && i.bytesPerSec > 0 ? i.bytesPerSec : 0),
      0
    );
    const summaryParts = [
      `${doneCount}/${items.length} completed`,
      `${activeCount} active`,
      `${failedCount} failed`
    ];
    const totalSpeedLabel = format.formatSpeed(totalSpeed);
    if (totalSpeedLabel) {
      summaryParts.push(totalSpeedLabel);
    }
    queueSummaryEl.textContent = summaryParts.join(' • ');
    queueSummaryEl.classList.remove('hidden');

    queueEmptyEl.classList.add('hidden');
    queueListEl.innerHTML = items.map((item) => {
      const hasTotal = item.totalBytes > 0;
      const pct = hasTotal
        ? Math.min(100, Math.round(((item.bytesReceived || 0) / item.totalBytes) * 100))
        : (item.status === 'completed' ? 100 : 0);
      const isDownloading = item.status === 'downloading';
      const isResolving = item.status === 'resolving';
      const showDeterminate = isDownloading && hasTotal;
      const showIndeterminate = isResolving || (isDownloading && !hasTotal);
      const statusLabel = showDeterminate ? `${pct}%` : item.status;

      let metaHtml = '';
      if (isDownloading) {
        const sizeText = hasTotal
          ? `${format.formatBytes(item.bytesReceived || 0)} / ${format.formatBytes(item.totalBytes)}`
          : format.formatBytes(item.bytesReceived || 0);
        const rateParts = [];
        const speedText = format.formatSpeed(item.bytesPerSec);
        const etaText = format.formatEta(item.etaSeconds);
        if (speedText) rateParts.push(speedText);
        if (etaText) rateParts.push(`ETA ${etaText}`);
        metaHtml = `
          <div class="queue-meta">
            <span>${escapeHtml(sizeText)}</span>
            <span>${escapeHtml(rateParts.join(' • '))}</span>
          </div>
        `;
      } else if (isResolving) {
        metaHtml = `<div class="queue-meta"><span>Resolving hoster link…</span><span></span></div>`;
      }

      let errorHtml = '';
      if (item.status === 'failed' && item.error) {
        const readableError = format.formatErrorReason(item.error);
        const titleAttr = readableError !== item.error ? ` title="${escapeHtml(item.error)}"` : '';
        errorHtml = `<div class="queue-error"${titleAttr}>${escapeHtml(readableError)}</div>`;
      }

      let progressHtml = '';
      if (showDeterminate) {
        progressHtml = `<div class="progress-track"><div class="progress-fill" style="width:${pct}%"></div></div>`;
      } else if (showIndeterminate) {
        progressHtml = `<div class="progress-track"><div class="progress-fill indeterminate"></div></div>`;
      }

      return `
        <div class="item queue-item">
          <div class="queue-item-top">
            <span class="ep-code">${escapeHtml(item.code)}</span>
            <span class="ep-label" title="${escapeHtml(item.relativePath)}">${escapeHtml(item.relativePath)}</span>
            <span class="status-pill status-${escapeHtml(item.status)}">${escapeHtml(statusLabel)}</span>
            ${renderQueueActions(item)}
          </div>
          ${progressHtml}
          ${metaHtml}
          ${errorHtml}
        </div>
      `;
    }).join('');
  }

  queueListEl.addEventListener('click', async (event) => {
    const btn = event.target.closest('button[data-action][data-id]');
    if (!btn) return;
    const { action, id } = btn.dataset;

    let msgType = null;
    if (action === 'show') msgType = 'SHOW_IN_FOLDER';
    else if (action === 'retry') msgType = 'RETRY_ITEM';
    else if (action === 'cancel') msgType = 'CANCEL_ITEM';
    else if (action === 'remove') msgType = 'REMOVE_ITEM';
    if (!msgType) return;

    const res = await api.runtime.sendMessage({ type: msgType, id });
    if (res?.state) renderQueue(res.state);
  });

  async function refreshQueue() {
    try {
      const res = await api.runtime.sendMessage({ type: 'GET_QUEUE_STATE' });
      if (res?.state) renderQueue(res.state);
    } catch {
      // ignore transient errors
    }
  }

  pauseResumeBtn.addEventListener('click', async () => {
    const isPaused = pauseResumeBtn.textContent === 'Resume';
    const res = await api.runtime.sendMessage({
      type: isPaused ? 'RESUME_QUEUE' : 'PAUSE_QUEUE'
    });
    if (res?.state) renderQueue(res.state);
  });

  retryBtn.addEventListener('click', async () => {
    const res = await api.runtime.sendMessage({ type: 'RETRY_FAILED' });
    if (res?.state) renderQueue(res.state);
  });

  clearBtn.addEventListener('click', async () => {
    const res = await api.runtime.sendMessage({ type: 'CLEAR_COMPLETED' });
    if (res?.state) renderQueue(res.state);
  });

  cancelAllBtn.addEventListener('click', async () => {
    const res = await api.runtime.sendMessage({ type: 'CANCEL_ALL' });
    if (res?.state) renderQueue(res.state);
  });

  concurrencySelect.addEventListener('change', async () => {
    const res = await api.runtime.sendMessage({
      type: 'SET_CONCURRENCY',
      concurrency: Number(concurrencySelect.value)
    });
    if (res?.state) renderQueue(res.state);
  });

  loadPreferences().then(scanActiveTab);
  refreshQueue();
  setInterval(refreshQueue, 1500);
})(typeof globalThis !== 'undefined' ? globalThis : self);
