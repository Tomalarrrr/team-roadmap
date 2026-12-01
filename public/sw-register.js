(function() {
  if (!('serviceWorker' in navigator)) return;

  // Skip the service worker on local dev/preview (localhost) — it caches assets
  // and can serve stale JS/CSS that fights Vite HMR. Unregister any SW left over
  // from a prior run so a stale cache can't persist across `npm run dev`. On real
  // deployed domains the SW still registers and self-heals as normal.
  if (location.hostname === 'localhost' || location.hostname === '127.0.0.1') {
    navigator.serviceWorker.getRegistrations().then(function(regs) {
      regs.forEach(function(r) { r.unregister(); });
    }).catch(function() {});
    return;
  }

  // Register SW and force update check on every page load
  navigator.serviceWorker.register('/sw.js').then(function(reg) {
    // Immediately check for a newer SW file — picks up new deploys fast
    reg.update().catch(function() {});

    // If a new SW is waiting, activate it immediately so stale cache is purged
    if (reg.waiting) {
      reg.waiting.postMessage({ type: 'SKIP_WAITING' });
    }
    reg.addEventListener('updatefound', function() {
      var newSW = reg.installing;
      if (!newSW) return;
      newSW.addEventListener('statechange', function() {
        if (newSW.state === 'installed' && navigator.serviceWorker.controller) {
          // New SW installed while old one was active — activate it now
          newSW.postMessage({ type: 'SKIP_WAITING' });
        }
      });
    });
  }).catch(function() {});

  // When a new SW replaces an existing one, reload to pick up fresh assets.
  // Only reload if there was already a controller — on first visit the SW
  // claims control for the first time and a reload is unnecessary.
  var hadController = !!navigator.serviceWorker.controller;
  var refreshing = false;
  var waitingForLock = false;
  function refresh() {
    if (refreshing || window.__reloading) return;
    refreshing = true;
    location.reload();
  }
  // A reload locks the roadmap and ends a game in progress, so an unlocked page
  // takes the new build once it is locked again (App.tsx), or on its next load.
  navigator.serviceWorker.addEventListener('controllerchange', function() {
    if (!hadController) return;
    if (document.documentElement.dataset.unlocked === 'true') waitingForLock = true;
    else refresh();
  });
  window.addEventListener('roadmap-locked', function() {
    if (waitingForLock) refresh();
  });

  // The roadmap relocks on every reload, so once the page is up a file that fails
  // to load is worth one only if this tab is on an old build. A web filter that
  // blocks one game's files fails them the same way on every reload.
  var pageLoaded = false;
  function ifOnOldBuild(reload) {
    if (!pageLoaded) return reload();
    var running = document.querySelector('script[type="module"][src*="/assets/"]');
    fetch('/', { cache: 'no-store' }).then(function(res) {
      return res.ok ? res.text() : '';
    }).then(function(html) {
      var live = html.match(/<script[^>]+src="(\/assets\/[^"]+)"/);
      if (live && live[1] !== running.getAttribute('src')) reload();
    }).catch(function(err) {
      console.warn('[sw-register] Could not check for a newer build:', err);
    });
  }

  // If SW detects stale assets (404), it sends CACHE_BUSTED — reload onto the new build
  navigator.serviceWorker.addEventListener('message', function(e) {
    if (!e.data || e.data.type !== 'CACHE_BUSTED') return;
    ifOnOldBuild(function() {
      if (window.__reloading) return;
      window.__reloading = true;
      location.reload();
    });
  });

  function nukeAndReload() {
    if (window.__reloading) return;
    var attempts = parseInt(sessionStorage.getItem('reload-attempted') || '0', 10);
    if (attempts >= 2) return; // Give up after 2 attempts to avoid infinite loop
    sessionStorage.setItem('reload-attempted', String(attempts + 1));
    window.__reloading = true;

    // Unregister SW + clear all caches before reloading
    var tasks = [];
    if (caches) {
      tasks.push(caches.keys().then(function(keys) {
        return Promise.all(keys.map(function(k) { return caches.delete(k); }));
      }));
    }
    navigator.serviceWorker.getRegistrations().then(function(regs) {
      regs.forEach(function(r) { tasks.push(r.unregister()); });
      return Promise.all(tasks);
    }).then(function() { location.reload(); }).catch(function() { location.reload(); });
  }

  // Safety net: if critical JS/CSS fails to load (404), nuke caches, unregister SW, and reload.
  // Uses a counter instead of a boolean so a second deploy doesn't get locked out.
  window.addEventListener('error', function(e) {
    var t = e.target;
    if (t && (t.tagName === 'SCRIPT' || t.tagName === 'LINK')) ifOnOldBuild(nukeAndReload);
  }, true);

  // Clear the reload guard on successful load so future deploys can self-heal too
  window.addEventListener('load', function() {
    sessionStorage.removeItem('reload-attempted');
    pageLoaded = true;
  });
})();
