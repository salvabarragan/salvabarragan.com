// Incrementar la versión al cambiar recursos del shell.
const scope = self.registration.scope;
const prefix = 'cestika:' + scope + ':';
const version = prefix + '14';
const files = ['./','index.html','legal.html','tokens.css','brand.css','app.css','theme.js','config.js','manifest.json',
  'icons/alpha01-icon-192.png','icons/alpha01-icon-512.png','fonts/inter.woff2','fonts/sora.woff2',
  ...['app','data','stock','images','supabase','supabase-client','logo','register'].map(n => 'js/'+n+'.js'),
  ...['logo','logo-dark','symbol','symbol-dark'].map(n => 'logos/'+n+'.svg'),
  ...['favicon.svg','favicon-32.png','icon-maskable-512.png','apple-touch-icon.png'].map(n => 'icons/alpha-'+n)
].map(path => new URL(path, scope).href);
self.addEventListener('install', e => e.waitUntil((async () => {
  const cache = await caches.open(version);
  await cache.addAll(files.map(url => new Request(url,{cache:'reload'})));
  await self.skipWaiting();
})()));
self.addEventListener('activate', e => e.waitUntil((async () => {
  for (const key of await caches.keys()) {
    if ((key.startsWith(prefix) && key !== version) ||
        (new URL(scope).pathname === '/' && ['cestiva-v4','cesta-v3'].includes(key))) await caches.delete(key);
  }
  await self.clients.claim();
})()));
self.addEventListener('fetch', e => {
  const req = e.request;
  if (req.method !== 'GET' || !files.includes(req.url)) return;
  e.respondWith((async () => {
    const cache = await caches.open(version);
    try {
      const res = await fetch(req);
      if (res.ok && !res.redirected && res.type === 'basic') await cache.put(req,res.clone()).catch(()=>{});
      return res;
    } catch (error) {
      const hit = await cache.match(req);
      if (hit) return hit;
      throw error;
    }
  })());
});
