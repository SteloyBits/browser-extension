(function (global) {
  'use strict';

  const { api } = global.EBD;
  const DIRECT_MEDIA_RE = /\.(mp4|mkv|avi|webm|mov|m4v|ts|flv|wmv|zip|rar|7z)(?:[?#]|$)/i;
  const CAPTCHA_SELECTOR = '.g-recaptcha, .h-captcha, .cf-turnstile, iframe[src*="recaptcha"], iframe[src*="hcaptcha"], iframe[src*="turnstile"], img[src*="captcha"]';

  function findDirectMediaLink(expectedCode) {
    const anchors = Array.from(document.querySelectorAll('a[href]'));
    let best = null;
    let bestScore = -1;

    for (const a of anchors) {
      const href = a.href;
      if (!href || /^(javascript:|mailto:|#)/i.test(href)) continue;
      if (/\.html?(?:[?#]|$)/i.test(href)) continue;
      if (!DIRECT_MEDIA_RE.test(href)) continue;

      let score = 1;
      if (expectedCode && href.toUpperCase().includes(expectedCode.toUpperCase())) score += 5;
      if (a.hasAttribute('download')) score += 3;
      if (a.closest('#direct_link, .download_box, .download-link, .down_btn')) score += 3;
      if (/\b(download|direct|click here)\b/i.test(a.textContent || '')) score += 2;

      if (score > bestScore) {
        bestScore = score;
        best = href;
      }
    }

    return best;
  }

  function hasCaptcha() {
    return Boolean(document.querySelector(CAPTCHA_SELECTOR));
  }

  function findXFileSharingForm() {
    const f1 = document.querySelector('form[name="F1"]');
    if (f1) return f1;

    for (const form of document.querySelectorAll('form')) {
      if (form.querySelector('input[name="op"]') && form.querySelector('input[name="id"]')) {
        return form;
      }
    }
    return null;
  }

  function isButtonReady(form) {
    const btn = form.querySelector('#downloadbtn, button[type="submit"], input[type="submit"], .downloadbtn');
    if (!btn) return true;
    return !btn.disabled && !btn.hasAttribute('disabled');
  }

  async function resolveCurrentPage(expectedCode) {
    const direct = findDirectMediaLink(expectedCode);
    if (direct) {
      return { status: 'resolved', directUrl: direct };
    }

    if (hasCaptcha()) {
      return { status: 'captcha_required' };
    }

    const form = findXFileSharingForm();
    if (!form) {
      return { status: 'not_found' };
    }

    // Wait up to 15s if a countdown disables the submit button
    const deadline = Date.now() + 15000;
    while (!isButtonReady(form) && Date.now() < deadline) {
      await new Promise((r) => setTimeout(r, 400));
      const directNow = findDirectMediaLink(expectedCode);
      if (directNow) {
        return { status: 'resolved', directUrl: directNow };
      }
    }

    if (!isButtonReady(form)) {
      return { status: 'not_found' };
    }

    // Submit form directly to bypass popunder click handlers on #downloadbtn
    HTMLFormElement.prototype.submit.call(form);
    return { status: 'submitted' };
  }

  api.runtime.onMessage.addListener((message, _sender, sendResponse) => {
    if (message?.type !== 'RESOLVE_HOSTER_LINK') return false;

    resolveCurrentPage(message.expectedCode || '')
      .then((res) => sendResponse(res))
      .catch((err) => sendResponse({ status: 'error', error: err?.message || 'Resolver error' }));
    return true;
  });
})(typeof globalThis !== 'undefined' ? globalThis : self);
