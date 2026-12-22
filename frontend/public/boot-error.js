(function () {
  var state = { booted: false };
  function messageOf(e) {
    if (!e) return 'Unknown error';
    if (typeof e === 'string') return e;
    if (e.message) return String(e.message);
    try { return String(e); } catch (x) { return 'Unknown error'; }
  }
  function clearCard() {
    var root = document.getElementById('root');
    if (!root) return;
    var cards = root.querySelectorAll('[data-dailyos-boot-error]');
    for (var i = 0; i < cards.length; i++) {
      if (cards[i].parentNode) cards[i].parentNode.removeChild(cards[i]);
    }
  }
  function show(error, force) {
    if (state.booted) return;
    var root = document.getElementById('root');
    if (!root || (!force && root.childNodes.length > 0)) return;
    while (root.firstChild) root.removeChild(root.firstChild);
    var card = document.createElement('div');
    card.setAttribute('role', 'alert');
    card.setAttribute('data-dailyos-boot-error', '1');
    card.style.cssText = 'box-sizing:border-box;max-width:420px;margin:15vh 16px 0;padding:24px;border-radius:16px;background:#fff;color:#16171A;border:1px solid #d9dadf;font:15px/1.6 system-ui,sans-serif;box-shadow:0 8px 24px rgba(0,0,0,.12)';
    card.style.marginLeft = 'auto';
    card.style.marginRight = 'auto';
    var lines = [
      ['font-weight:600;font-size:17px;margin:0 0 4px', '行板无法启动'],
      ['margin:0 0 12px', '请升级 Android System WebView（或 Chrome）后重试。'],
      ['font-weight:600;font-size:17px;margin:0 0 4px', 'Folven Day could not start'],
      ['margin:0 0 12px', 'Please update Android System WebView (or Chrome) and try again.'],
      ['margin:0 0 14px;padding:8px 10px;border-radius:8px;background:#f1f1f4;font:12px/1.5 monospace;word-break:break-word', messageOf(error)]
    ];
    for (var i = 0; i < lines.length; i++) {
      var p = document.createElement('p');
      p.style.cssText = lines[i][0];
      p.appendChild(document.createTextNode(lines[i][1]));
      card.appendChild(p);
    }
    var btn = document.createElement('button');
    btn.setAttribute('type', 'button');
    btn.style.cssText = 'padding:8px 14px;border-radius:10px;border:none;background:#16171A;color:#fff;font:600 14px/1.4 system-ui,sans-serif;cursor:pointer';
    btn.appendChild(document.createTextNode('重新加载 / Reload'));
    btn.onclick = function () { window.location.reload(); };
    card.appendChild(btn);
    root.appendChild(card);
  }
  window.addEventListener('error', function (e) {
    var t = e && e.target;
    if (t && t !== window) {
      if (t.tagName === 'SCRIPT') show('Failed to load ' + (t.src || 'script'));
      return;
    }
    if (e) show(e.error || e.message);
  }, true);
  window.addEventListener('unhandledrejection', function (e) {
    show(e && e.reason);
  });
  window.__DAILYOS_SHOW_BOOT_ERROR__ = function (error) { show(error, true); };
  window.__DAILYOS_BOOT_SUCCEEDED__ = function () { state.booted = true; clearCard(); };
})();
