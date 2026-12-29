'use strict';
(function initTheme() {
  var THEME_KEY = 'decisionReviewWorkbench.theme';
  var pref = 'system';
  try {
    var saved = localStorage.getItem(THEME_KEY);
    if (saved === 'light' || saved === 'dark' || saved === 'system') pref = saved;
  } catch (_) {
    // Storage access blocked by browser privacy policy; fall back to system preference.
  }
  var prefersDark = false;
  try {
    prefersDark = Boolean(globalThis.matchMedia && globalThis.matchMedia('(prefers-color-scheme: dark)').matches);
  } catch (_) {
    prefersDark = false;
  }
  var resolved = pref === 'dark' || (pref === 'system' && prefersDark) ? 'dark' : 'light';
  var root = document.documentElement;
  root.dataset.themePref = pref;
  root.dataset.theme = resolved;
})();
