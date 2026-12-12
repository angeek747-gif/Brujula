// ¿Cuánto es?: funcionamiento sin conexión y alertas en segundo plano.
const VERSION = 'brujula-v8';
const SHELL = [
  './', 'index.html', 'styles.css', 'app.js', 'lib.js', 'manifest.webmanifest',
  'icons/icon-192.png', 'icons/icon-512.png', 'icons/apple-touch-icon.png', 'icons/favicon-32.png', 'privacy.html',
];
const DATA = ['data/latest.json', 'data/history.json'];

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(VERSION).then((c) => c.addAll([...SHELL, ...DATA])).then(() => self.skipWaiting()));
});

self.addEventListener('activate', (e) => {
  e.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== VERSION && k !== 'brujula-state').map((k) => caches.delete(k))))
      .then(() => self.clients.claim()),
  );
});

self.addEventListener('fetch', (e) => {
  const url = new URL(e.request.url);
  if (e.request.method !== 'GET' || url.origin !== location.origin) return;

  // Tasas: primero la red, y si no hay conexión, la última guardada.
  if (url.pathname.includes('/data/')) {
    const key = new URL(url.pathname, location.origin).toString();
    e.respondWith(
      fetch(e.request).then((res) => {
        if (res.ok) { const copy = res.clone(); caches.open(VERSION).then((c) => c.put(key, copy)); }
        return res;
      }).catch(() => caches.match(key).then((r) => r || new Response('{}', { headers: { 'Content-Type': 'application/json' } }))),
    );
    return;
  }

  // Resto de la app: lo guardado al instante y se renueva por detrás.
  e.respondWith(
    caches.match(e.request, { ignoreSearch: true }).then((cached) => {
      const net = fetch(e.request).then((res) => {
        if (res.ok) { const copy = res.clone(); caches.open(VERSION).then((c) => c.put(e.request, copy)); }
        return res;
      }).catch(() => cached || caches.match('index.html'));
      return cached || net;
    }),
  );
});

// ---------- alertas en segundo plano (Chrome Android con la app instalada) ----------
async function checkAlertsInBackground() {
  const state = await caches.open('brujula-state');
  const aRes = await state.match('./__alerts');
  if (!aRes) return;
  const alerts = await aRes.json();
  if (!Array.isArray(alerts) || !alerts.length) return;
  const fRes = await state.match('./__fired');
  const fired = fRes ? await fRes.json() : {};

  const res = await fetch(`data/latest.json?t=${Date.now()}`, { cache: 'no-store' });
  if (!res.ok) return;
  const latest = await res.json();
  const v = { usd_bcv: latest.rates?.usd_bcv?.value, eur_bcv: latest.rates?.eur_bcv?.value, usdt: latest.rates?.usdt?.value };
  const names = { usd_bcv: 'Dólar BCV', eur_bcv: 'Euro BCV', usdt: 'USDT P2P' };
  const fmt = (n) => new Intl.NumberFormat('es-VE', { minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(n);

  for (const a of alerts) {
    if (a.fired || fired[a.id]) continue;
    const now = v[a.series];
    if (!(now > 0)) continue;
    if (a.dir === 'above' ? now >= a.value : now <= a.value) {
      fired[a.id] = new Date().toISOString();
      await self.registration.showNotification('¿Cuánto es?', {
        body: `${names[a.series]} ${a.dir === 'above' ? 'subió' : 'bajó'} a ${fmt(now)} Bs (tu alerta: ${fmt(a.value)})`,
        icon: 'icons/icon-192.png', badge: 'icons/icon-192.png', tag: a.id,
      });
    }
  }
  await state.put('./__fired', new Response(JSON.stringify(fired), { headers: { 'Content-Type': 'application/json' } }));
}

self.addEventListener('periodicsync', (e) => {
  if (e.tag === 'brujula-rates') e.waitUntil(checkAlertsInBackground().catch(() => {}));
});

self.addEventListener('notificationclick', (e) => {
  e.notification.close();
  e.waitUntil(self.clients.matchAll({ type: 'window' }).then((list) => (list[0] ? list[0].focus() : self.clients.openWindow('./'))));
});
