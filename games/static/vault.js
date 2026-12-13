// Saves one game's files for offline play, then returns to the portal page that asked (PRF-005).
(async () => {
  const msg = document.getElementById('msg');
  const params = new URLSearchParams(location.search);
  const slug = params.get('add') || '';
  const back = params.get('return') || '';
  const portal = document.documentElement.dataset.portal || '';
  // Only ever return to the portal itself (no open redirect).
  const safeBack = back.startsWith(portal + '/') ? back : portal + '/offline';
  if (!/^[a-z0-9-]{2,60}$/.test(slug)) { msg.textContent = 'Unknown game.'; return; }
  try {
    await navigator.serviceWorker.register('/sw.js');
    await navigator.serviceWorker.ready;
    const files = ['index.html', 'game.js', 'thumb.svg'].map((f) => `/${slug}/${f}`);
    const cache = await caches.open('vault');
    await cache.addAll(files);
    msg.textContent = 'Saved. Taking you back…';
    location.replace(safeBack);
  } catch (e) {
    msg.textContent = 'This browser could not save the game for offline play.';
    const a = document.createElement('a'); a.href = safeBack; a.textContent = 'Go back'; document.body.appendChild(a);
  }
})();
