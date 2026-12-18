(function (global) {
  'use strict';

  const { api } = global.EBD;

  const tabs = document.querySelectorAll('.tab');
  const panels = {
    page: document.getElementById('tab-page'),
    queue: document.getElementById('tab-queue')
  };

  const seriesFolderInput = document.getElementById('series-folder');
  const qualityFilter = document.getElementById('quality-filter');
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
  const queueListEl = document.getElementById('queue-list');

  let pageEpisodes = [];
  let allSelected = true;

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
    const checked = episodeListEl.querySelectorAll('.ep-check:checked').length;
    selectedSummaryEl.textContent = `${checked} episode${checked === 1 ? '' : 's'} selected`;
    downloadBtn.disabled = checked === 0;
  }

  function renderPageEpisodes(data) {
    pageEpisodes = Array.isArray(data?.episodes) ? data.episodes : [];
    seriesFolderInput.value = data?.seriesTitle || 'Series Downloads';

    const qualities = Array.from(new Set(pageEpisodes.map((e) => e.quality)));
    qualityFilter.innerHTML = `<option value="ALL">All Qualities</option>` +
      qualities.map((q) => `<option value="${escapeHtml(q)}">${escapeHtml(q)}</option>`).join('');

    if (pageEpisodes.length === 0) {
      pageEmptyEl.classList.remove('hidden');
      episodeListEl.innerHTML = '';
      updateSelectedSummary();
      return;
    }

    pageEmptyEl.classList.add('hidden');
    episodeListEl.innerHTML = pageEpisodes.map((ep, idx) => `
      <label class="item" data-quality="${escapeHtml(ep.quality)}">
        <input type="checkbox" class="ep-check" data-index="${idx}" checked />
        <span class="ep-code">${escapeHtml(ep.code)}</span>
        <span class="ep-label" title="${escapeHtml(ep.filename)}">${escapeHtml(ep.label)}</span>
        <span class="tag">${escapeHtml(ep.quality)}</span>
      </label>
    `).join('');

    allSelected = true;
    toggleSelectBtn.textContent = 'Select None';
    updateSelectedSummary();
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

  qualityFilter.addEventListener('change', () => {
    const val = qualityFilter.value;
    for (const item of episodeListEl.querySelectorAll('.item')) {
      const match = val === 'ALL' || item.dataset.quality === val;
      item.classList.toggle('hidden', !match);
      const cb = item.querySelector('.ep-check');
      if (cb) cb.checked = match;
    }
    updateSelectedSummary();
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

    if (items.length === 0) {
      queueEmptyEl.classList.remove('hidden');
      queueListEl.innerHTML = '';
      return;
    }

    queueEmptyEl.classList.add('hidden');
    queueListEl.innerHTML = items.map((item) => `
      <div class="item">
        <span class="ep-code">${escapeHtml(item.code)}</span>
        <span class="ep-label" title="${escapeHtml(item.relativePath)}">${escapeHtml(item.relativePath)}</span>
        <span class="status-pill status-${escapeHtml(item.status)}">${escapeHtml(item.status)}</span>
      </div>
    `).join('');
  }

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

  scanActiveTab();
  refreshQueue();
  setInterval(refreshQueue, 1500);
})(typeof globalThis !== 'undefined' ? globalThis : self);
