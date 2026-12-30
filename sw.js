/* ZZZ CAM service worker v2.0.5 — 页面/代码「网络优先」永远拿最新；图片/音频「缓存优先 + 后台刷新」；断网回退缓存 */
var VER = 'zzzcam-v2.0.5';
var CORE = [
  './', 'index.html', 'app.css', 'app.js', 'manifest.webmanifest',
  'data/filters.js', 'data/frames.js',
  'icons/icon-192.png', 'icons/icon-512.png', 'icons/apple-touch-icon.png',
  'assets/audio/boot.wav', 'assets/audio/shutter.wav', 'assets/audio/done.wav', 'assets/audio/tickA.wav', 'assets/audio/tickB.wav',
  'assets/audio/shutter_u1.wav', 'assets/audio/shutter_u3.wav', 'assets/audio/shutter_u4.wav',
  'assets/sample_lake.jpg', 'assets/filters/none.jpg'
];
var MEDIA_RE = /\.(?:webp|png|jpe?g|gif|svg|ico|wav|mp3|ogg|m4a|woff2?|ttf)$/i;

self.addEventListener('install', function (e) {
  e.waitUntil(
    caches.open(VER).then(function (c) {
      return Promise.all(CORE.map(function (u) {
        return fetch(new Request(u, { cache: 'reload' })).then(function (r) { if (r && r.ok) return c.put(u, r); }).catch(function () {});
      }));
    }).then(function () { return self.skipWaiting(); })
  );
});

self.addEventListener('activate', function (e) {
  e.waitUntil(
    caches.keys().then(function (keys) {
      var hadOld = keys.some(function (k) { return k !== VER; });
      return Promise.all(keys.filter(function (k) { return k !== VER; }).map(function (k) { return caches.delete(k); })).then(function () { return hadOld; });
    }).then(function (hadOld) {
      return self.clients.claim().then(function () {
        if (!hadOld) return;
        /* 旧版页面可能还停在旧缓存上：新 SW 接管后请窗口重新导航一次，直接看到新版 */
        return self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then(function (cs) {
          return Promise.all(cs.map(function (c) {
            try { if (!c.navigate) return null; var p = c.navigate(c.url); return (p && p.catch) ? p.catch(function () {}) : p; } catch (err) { return null; }
          }));
        });
      });
    }).catch(function () {})
  );
});

self.addEventListener('fetch', function (e) {
  var req = e.request;
  if (req.method !== 'GET') return;
  var url = new URL(req.url);
  if (url.origin !== self.location.origin) return;

  /* 1) 页面导航：先走网络，断网才回退缓存里的 index.html */
  if (req.mode === 'navigate') {
    e.respondWith(
      fetch(req, { cache: 'no-store' }).then(function (res) {
        if (res && res.ok) { var cp = res.clone(); caches.open(VER).then(function (c) { c.put('index.html', cp); }); }
        return res;
      }).catch(function () {
        return caches.match('index.html').then(function (r) { return r || caches.match('./'); });
      })
    );
    return;
  }

  /* 2) 图片/音频/字体：缓存优先 + 后台悄悄刷新（下次打开就是新的） */
  if (MEDIA_RE.test(url.pathname)) {
    e.respondWith(caches.match(req, { ignoreSearch: true }).then(function (hit) {
      var net = fetch(req).then(function (res) {
        if (res && res.ok && res.type === 'basic') { var cp = res.clone(); caches.open(VER).then(function (c) { c.put(req, cp); }); }
        return res;
      });
      if (hit) { net.catch(function () {}); return hit; }
      return net;
    }));
    return;
  }

  /* 3) 代码/数据/清单：网络优先（服务器 no-cache，总是最新），断网回退缓存 */
  e.respondWith(
    fetch(req, { cache: 'no-cache' }).then(function (res) {
      if (res && res.ok) { var cp = res.clone(); caches.open(VER).then(function (c) { c.put(req, cp); }); }
      return res;
    }).catch(function () {
      return caches.match(req, { ignoreSearch: true }).then(function (r) { return r || new Response('', { status: 504, statusText: 'offline' }); });
    })
  );
});
