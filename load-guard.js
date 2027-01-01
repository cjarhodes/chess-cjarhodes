// Says so when part of the app fails to download. The app is many classic
// scripts sharing globals, so one missing file leaves a page that looks
// normal but does not work. Loaded first, so it sees every later failure.
// Only files named in index.html count: scripts added at run time (puzzle
// data, for one) report their own errors, and a font or icon is not vital.
(function () {
  var shown = false;

  function show() {
    if (shown) return;
    shown = true;
    var bar = document.createElement('div');
    bar.id = 'load-failure';
    bar.setAttribute('role', 'alert');
    // Styled here with fallbacks: the stylesheets may be what failed.
    bar.style.cssText = 'position:fixed;top:0;left:0;right:0;z-index:2147483647;display:flex;flex-wrap:wrap;gap:12px;' +
      'align-items:center;justify-content:center;padding:12px 16px;font:16px/1.4 var(--family-ui, system-ui, sans-serif);' +
      'background:var(--surface, #fffdf7);color:var(--text, #1d231f);border-bottom:2px solid var(--danger, #b3261e)';
    var text = document.createElement('span');
    text.textContent = 'Part of the app didn’t load, so it may not work properly. Your saved progress is safe.';
    var button = document.createElement('button');
    button.type = 'button';
    button.textContent = 'Reload';
    button.style.cssText = 'min-height:44px;padding:0 20px;font:inherit;font-weight:600;cursor:pointer;border:0;border-radius:8px;' +
      'background:var(--accent, #e9ac3f);color:var(--accent-ink, #1d231f)';
    button.addEventListener('click', function () { location.reload(); });
    bar.appendChild(text);
    bar.appendChild(button);
    document.body.appendChild(bar);
  }

  // Load errors do not bubble, so listen in the capture phase.
  window.addEventListener('error', function (event) {
    var el = event.target;
    var script = el instanceof HTMLScriptElement && el.src && !el.async;
    var sheet = el instanceof HTMLLinkElement && el.rel === 'stylesheet';
    if (!script && !sheet) return;
    if (document.body) show();
    else document.addEventListener('DOMContentLoaded', show);
  }, true);
}());
