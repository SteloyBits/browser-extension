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

  async function resolveHosterUrl(url, expectedCode) {
    const tab = await api.tabs.create({ url, active: false });
    const tabId = tab.id;

    return new Promise((resolve, reject) => {
      let settled = false;
      let timer = null;

      function cleanup() {
        api.tabs.onUpdated.removeListener(onUpdated);
        if (timer) clearTimeout(timer);
        api.tabs.remove(tabId).catch(() => {});
      }

      function finishOk(directUrl) {
        if (settled) return;
        settled = true;
        cleanup();
        resolve(directUrl);
      }

      function finishErr(msg) {
        if (settled) return;
        settled = true;
        cleanup();
        reject(new Error(msg));
      }

      timer = setTimeout(() => {
        finishErr('Hoster resolution timed out');
      }, 35000);

      async function onUpdated(updatedTabId, changeInfo) {
        if (settled || updatedTabId !== tabId || changeInfo.status !== 'complete') return;

        try {
          const res = await api.tabs.sendMessage(tabId, {
            type: 'RESOLVE_HOSTER_LINK',
            expectedCode
          });

          if (res?.status === 'resolved' && res.directUrl) {
            finishOk(res.directUrl);
          } else if (res?.status === 'submitted') {
            // Wait for the next page load (Step 2) on the same tab
          } else if (res?.status === 'captcha_required') {
            finishErr('CAPTCHA required on hoster page');
          } else {
            finishErr(res?.error || 'Could not find direct download link on hoster page');
          }
        } catch (err) {
          // Content script may still be initializing; ignore until timeout unless fatal
        }
      }

      api.tabs.onUpdated.addListener(onUpdated);
    });
  }

  async function resolveAndDownload(item) {
    try {
      const directUrl = await resolveHosterUrl(item.url, item.code);
      const stillInQueue = state.items.find((i) => i.id === item.id);
      if (!stillInQueue || state.paused) return;

      item.status = 'downloading';
      item.error = null;
      const downloadId = await api.downloads.download({
        url: directUrl,
        filename: item.relativePath,
        conflictAction: 'uniquify',
        saveAs: false
      });
      item.downloadId = downloadId;
      await saveState();
    } catch (err) {
      item.status = 'failed';
      item.error = err?.message || 'Hoster resolution failed';
      await saveState();
      pumpQueue();
    }
  }

  async function pumpQueue() {
    if (pumping) return;
    pumping = true;
    try {
      await ensureLoaded();
      if (state.paused) return;

      const activeCount = state.items.filter(
        (i) => i.status === 'downloading' || i.status === 'resolving'
      ).length;
      let slots = Math.max(0, state.concurrency - activeCount);

      while (slots > 0) {
        const nextItem = state.items.find((i) => i.status === 'queued');
        if (!nextItem) break;

        nextItem.error = null;
        slots -= 1;

        if (parser.isIntermediateHosterUrl(nextItem.url)) {
          nextItem.status = 'resolving';
          resolveAndDownload(nextItem);
        } else {
          nextItem.status = 'downloading';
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
            .filter((i) => i.status === 'queued' || i.status === 'resolving' || i.status === 'downloading')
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
        for (const item of state.items) {
          if (item.status === 'downloading' && item.downloadId !== null) {
            try {
              const [dl] = await api.downloads.search({ id: item.downloadId });
              if (dl) {
                item.bytesReceived = dl.bytesReceived || 0;
                item.totalBytes = dl.totalBytes || 0;
                if (dl.state === 'complete') {
                  item.status = 'completed';
                }
              }
            } catch {
              // ignore transient search errors
            }
          }
        }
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
          (i) => i.status === 'queued' || i.status === 'resolving' || i.status === 'downloading' || i.status === 'failed'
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
