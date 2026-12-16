const scope = self.registration.scope;
const prefix = 'calendar-offline:' + scope + ':';
const shell = prefix + 'month-v1';
const urls = ['offline.html','offline.js','style.css','calendar-core.js','offline-month.css','offline-month.js'].map(path => new URL(path,scope).href);
const entries = [scope,new URL('index.html',scope).href];

self.addEventListener('install',event => {
  event.waitUntil((async () => {
    const cache = await caches.open(shell);
    await Promise.all(urls.map(async url => {
      const response = await fetch(url,{cache:'reload',credentials:'omit',redirect:'error'});
      const type = url.endsWith('.js') ? 'javascript' : url.endsWith('.css') ? 'text/css' : 'text/html';
      if (!response.ok || !response.headers.get('Content-Type')?.includes(type)) throw new Error('Invalid offline asset');
      await cache.put(url,response);
    }));
    await self.skipWaiting();
  })());
});

self.addEventListener('activate',event => {
  event.waitUntil((async () => {
    for (const key of await caches.keys()) {
      if (key.startsWith(prefix) && key !== shell) await caches.delete(key);
    }
    await self.clients.claim();
  })());
});

self.addEventListener('message',event => {
  if (event.data === 'calendar-month-ready') event.ports[0]?.postMessage('month-v1');
});

self.addEventListener('fetch',event => {
  if (event.request.method !== 'GET') return;
  const url = new URL(event.request.url);
  const versioned = Boolean(url.search);
  url.search = '';
  const entry = event.request.mode === 'navigate' && entries.includes(url.href);
  if (!entry && (versioned || !urls.includes(url.href))) return;
  event.respondWith((async () => {
    const fallback = () => caches.match(entry ? urls[0] : url.href,{cacheName:shell});
    if (!self.navigator.onLine || !entry) {
      const cached = await fallback();
      if (cached) return cached;
    }
    try {
      const response = await fetch(event.request);
      if (response.status >= 500) return (await fallback()) || response;
      return response;
    } catch {
      return (await fallback()) || Response.error();
    }
  })());
});
