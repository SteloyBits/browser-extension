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
  const speedSamples = new Map();
  const activeResolverCleanups = new Map();

  function updateSpeedMetrics(item, bytesReceived, totalBytes, estimatedEndTime) {
    const now = Date.now();
    const prev = speedSamples.get(item.id);
    let speed = prev ? prev.speed : 0;

    if (!prev) {
      speedSamples.set(item.id, { bytes: bytesReceived, ts: now, speed: 0 });
    } else {
      const dt = (now - prev.ts) / 1000;
      const deltaBytes = bytesReceived - prev.bytes;
      if (dt >= 0.25 && deltaBytes >= 0) {
        const instantSpeed = deltaBytes / dt;
        speed = prev.speed > 0 ? prev.speed * 0.6 + instantSpeed * 0.4 : instantSpeed;
        speedSamples.set(item.id, { bytes: bytesReceived, ts: now, speed });
      }
    }

    let etaSeconds = null;
    if (totalBytes > bytesReceived && speed > 0) {
      etaSeconds = Math.ceil((totalBytes - bytesReceived) / speed);
    } else if (estimatedEndTime) {
      const endMs = Date.parse(estimatedEndTime);
      if (Number.isFinite(endMs) && endMs > now) {
        etaSeconds = Math.ceil((endMs - now) / 1000);
      }
    }

    return { bytesPerSec: speed, etaSeconds };
  }

  async function cancelActiveItem(item) {
    speedSamples.delete(item.id);
    const cleanupResolver = activeResolverCleanups.get(item.id);
    if (cleanupResolver) {
      activeResolverCleanups.delete(item.id);
      cleanupResolver();
    }
    if (item.status === 'downloading' && item.downloadId !== null) {
      try {
        await api.downloads.cancel(item.downloadId);
      } catch {
        // ignore if already finished
      }
    }
  }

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

  async function resolveHosterUrl(itemId, url, expectedCode) {
    const tab = await api.tabs.create({ url, active: false });
    const tabId = tab.id;

    return new Promise((resolve, reject) => {
      let settled = false;
      let timer = null;

      function cleanup() {
        activeResolverCleanups.delete(itemId);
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

      activeResolverCleanups.set(itemId, () => finishErr('USER_CANCELED'));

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
      const directUrl = await resolveHosterUrl(item.id, item.url, item.code);
      const stillInQueue = state.items.find((i) => i.id === item.id);
      if (!stillInQueue || stillInQueue.status !== 'resolving' || state.paused) return;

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
      const current = state.items.find((i) => i.id === item.id);
      if (!current || current.status === 'cancelled') return;
      if (err?.message === 'USER_CANCELED') {
        item.status = 'cancelled';
        item.error = 'USER_CANCELED';
      } else {
        item.status = 'failed';
        item.error = err?.message || 'Hoster resolution failed';
      }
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
      speedSamples.delete(item.id);
      item.status = 'completed';
      item.error = null;
      await saveState();
      pumpQueue();
    } else if (delta.state?.current === 'interrupted') {
      speedSamples.delete(item.id);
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
        let stateChanged = false;
        const responseItems = [];

        for (const item of state.items) {
          let bytesPerSec = 0;
          let etaSeconds = null;

          if (item.status === 'downloading' && item.downloadId !== null) {
            try {
              const [dl] = await api.downloads.search({ id: item.downloadId });
              if (dl) {
                item.bytesReceived = dl.bytesReceived || 0;
                item.totalBytes = dl.totalBytes || 0;
                if (dl.state === 'complete') {
                  speedSamples.delete(item.id);
                  item.status = 'completed';
                  item.error = null;
                  stateChanged = true;
                } else if (dl.state === 'interrupted') {
                  speedSamples.delete(item.id);
                  const reason = dl.error || 'INTERRUPTED';
                  item.status = reason === 'USER_CANCELED' ? 'cancelled' : 'failed';
                  item.error = reason;
                  stateChanged = true;
                } else {
                  const metrics = updateSpeedMetrics(
                    item,
                    item.bytesReceived,
                    item.totalBytes,
                    dl.estimatedEndTime
                  );
                  bytesPerSec = metrics.bytesPerSec;
                  etaSeconds = metrics.etaSeconds;
                }
              }
            } catch {
              // ignore transient search errors
            }
          }

          responseItems.push({ ...item, bytesPerSec, etaSeconds });
        }

        if (stateChanged) {
          await saveState();
          pumpQueue();
        }

        return {
          state: {
            concurrency: state.concurrency,
            paused: state.paused,
            items: responseItems
          }
        };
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
            speedSamples.delete(item.id);
            item.status = 'queued';
            item.error = null;
            item.downloadId = null;
            item.bytesReceived = 0;
            item.totalBytes = 0;
          }
        }
        state.paused = false;
        await saveState();
        await pumpQueue();
        return { state };
      }

      case 'RETRY_ITEM': {
        const item = state.items.find((i) => i.id === message.id);
        if (item && (item.status === 'failed' || item.status === 'cancelled')) {
          speedSamples.delete(item.id);
          item.status = 'queued';
          item.error = null;
          item.downloadId = null;
          item.bytesReceived = 0;
          item.totalBytes = 0;
          state.paused = false;
          await saveState();
          await pumpQueue();
        }
        return { state };
      }

      case 'CANCEL_ITEM': {
        const item = state.items.find((i) => i.id === message.id);
        if (item && (item.status === 'queued' || item.status === 'resolving' || item.status === 'downloading')) {
          await cancelActiveItem(item);
          item.status = 'cancelled';
          item.error = 'USER_CANCELED';
          await saveState();
          await pumpQueue();
        }
        return { state };
      }

      case 'REMOVE_ITEM': {
        const idx = state.items.findIndex((i) => i.id === message.id);
        if (idx !== -1) {
          const item = state.items[idx];
          await cancelActiveItem(item);
          state.items.splice(idx, 1);
          await saveState();
          await pumpQueue();
        }
        return { state };
      }

      case 'SHOW_IN_FOLDER': {
        const item = state.items.find((i) => i.id === message.id);
        if (!item || item.downloadId === null) {
          return { ok: false, error: 'Download entry not found' };
        }
        try {
          await api.downloads.show(item.downloadId);
          return { ok: true };
        } catch (err) {
          return { ok: false, error: err?.message || 'Could not open folder' };
        }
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
          await cancelActiveItem(item);
        }
        speedSamples.clear();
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
