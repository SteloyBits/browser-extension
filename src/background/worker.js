if (typeof importScripts === 'function' && !globalThis.EBD?.parser) {
  importScripts('../shared/browser-api.js', '../shared/episode-parser.js');
}

(function (global) {
  'use strict';

  const { api, parser } = global.EBD;
  const STORAGE_KEY = 'ebdQueueState';

  let state = {
    concurrency: 2,
    paused: false,
    items: []
  };

  let initPromise = null;
  let pumping = false;

  async function ensureLoaded() {
    if (!initPromise) {
      initPromise = (async () => {
        try {
          const saved = await api.storage.local.get(STORAGE_KEY);
          if (saved && saved[STORAGE_KEY]) {
            state = {
              concurrency: saved[STORAGE_KEY].concurrency || 2,
              paused: Boolean(saved[STORAGE_KEY].paused),
              items: Array.isArray(saved[STORAGE_KEY].items) ? saved[STORAGE_KEY].items : []
            };
          }
        } catch (err) {
          console.warn('[EBD] Failed to load queue state:', err);
        }
      })();
    }
    return initPromise;
  }

  async function saveState() {
    try {
      await api.storage.local.set({ [STORAGE_KEY]: state });
    } catch (err) {
      console.warn('[EBD] Failed to save queue state:', err);
    }
  }

  async function pumpQueue() {
    if (pumping) return;
    pumping = true;
    try {
      await ensureLoaded();
      if (state.paused) return;

      const activeCount = state.items.filter((i) => i.status === 'downloading').length;
      let slots = Math.max(0, state.concurrency - activeCount);

      while (slots > 0) {
        const nextItem = state.items.find((i) => i.status === 'queued');
        if (!nextItem) break;

        nextItem.status = 'downloading';
        nextItem.error = null;
        slots -= 1;

        try {
          const downloadId = await api.downloads.download({
            url: nextItem.url,
            filename: nextItem.relativePath,
            conflictAction: 'uniquify',
            saveAs: false
          });
          nextItem.downloadId = downloadId;
        } catch (err) {
          nextItem.status = 'failed';
          nextItem.error = err?.message || 'Download failed to start';
          slots += 1;
        }
      }

      await saveState();
    } finally {
      pumping = false;
    }
  }

  api.downloads.onChanged.addListener(async (delta) => {
    await ensureLoaded();
    const item = state.items.find((i) => i.downloadId === delta.id);
    if (!item) return;

    if (delta.state?.current === 'complete') {
      item.status = 'completed';
      await saveState();
      pumpQueue();
    } else if (delta.state?.current === 'interrupted') {
      const reason = delta.error?.current || 'INTERRUPTED';
      item.status = reason === 'USER_CANCELED' ? 'cancelled' : 'failed';
      item.error = reason;
      await saveState();
      pumpQueue();
    }
  });

  api.runtime.onMessage.addListener((message, _sender, sendResponse) => {
    handleMessage(message)
      .then((res) => sendResponse(res))
      .catch((err) => sendResponse({ error: err?.message || 'Unknown error' }));
    return true;
  });

  async function handleMessage(message) {
    await ensureLoaded();

    switch (message?.type) {
      case 'START_BATCH_DOWNLOAD': {
        const { seriesTitle, episodes } = message.payload || {};
        if (!Array.isArray(episodes) || episodes.length === 0) {
          return { queued: 0 };
        }

        const existingActiveUrls = new Set(
          state.items
            .filter((i) => i.status === 'queued' || i.status === 'downloading')
            .map((i) => i.url)
        );

        let queued = 0;
        for (const ep of episodes) {
          if (!ep?.url || existingActiveUrls.has(ep.url)) continue;
          existingActiveUrls.add(ep.url);

          const relativePath = parser.buildDownloadPath(seriesTitle, ep);
          state.items.push({
            id: `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
            url: ep.url,
            code: ep.code,
            filename: ep.filename,
            relativePath,
            seriesTitle: seriesTitle || 'Series Downloads',
            status: 'queued',
            downloadId: null,
            error: null
          });
          queued += 1;
        }

        state.paused = false;
        await saveState();
        await pumpQueue();
        return { queued, state };
      }

      case 'GET_QUEUE_STATE': {
        return { state };
      }

      case 'PAUSE_QUEUE': {
        state.paused = true;
        await saveState();
        return { state };
      }

      case 'RESUME_QUEUE': {
        state.paused = false;
        await saveState();
        await pumpQueue();
        return { state };
      }

      case 'RETRY_FAILED': {
        for (const item of state.items) {
          if (item.status === 'failed') {
            item.status = 'queued';
            item.error = null;
            item.downloadId = null;
          }
        }
        state.paused = false;
        await saveState();
        await pumpQueue();
        return { state };
      }

      case 'CLEAR_COMPLETED': {
        state.items = state.items.filter(
          (i) => i.status === 'queued' || i.status === 'downloading' || i.status === 'failed'
        );
        await saveState();
        return { state };
      }

      case 'CANCEL_ALL': {
        for (const item of state.items) {
          if (item.status === 'downloading' && item.downloadId !== null) {
            try {
              await api.downloads.cancel(item.downloadId);
            } catch {
              // ignore if already finished
            }
          }
        }
        state.items = [];
        state.paused = false;
        await saveState();
        return { state };
      }

      case 'SET_CONCURRENCY': {
        const val = Number(message.concurrency);
        if (Number.isFinite(val) && val >= 1 && val <= 5) {
          state.concurrency = Math.round(val);
          await saveState();
          await pumpQueue();
        }
        return { state };
      }

      default:
        return { ok: false, error: 'Unknown message type' };
    }
  }

  ensureLoaded().then(() => pumpQueue());
})(typeof globalThis !== 'undefined' ? globalThis : self);
