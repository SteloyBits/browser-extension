(function (global) {
  'use strict';

  const root = global.EBD || (global.EBD = {});

  /**
   * Cross-browser WebExtension API wrapper.
   * Uses `browser` (Firefox, Promise-based) when available, falling back to
   * `chrome` (Chromium / Vivaldi, Promise-based in MV3).
   */
  const api = typeof global.browser !== 'undefined' ? global.browser : global.chrome;

  root.api = api;

  root.isFirefox = function isFirefox() {
    return typeof global.browser !== 'undefined' &&
      typeof global.browser.runtime?.getBrowserInfo === 'function';
  };

  root.sendMessage = function sendMessage(message) {
    return api.runtime.sendMessage(message);
  };

  root.sendTabMessage = function sendTabMessage(tabId, message) {
    return api.tabs.sendMessage(tabId, message);
  };
})(typeof globalThis !== 'undefined' ? globalThis : self);
