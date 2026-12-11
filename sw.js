const CACHE='triptrail-v51';
const CORE=['./','./index.html','./styles.css?v=51','./app.js?v=51','./accounts.js?v=51','./route-suggestions.js?v=51','./trip-cars.js?v=51','./expense-bills.js?v=51','./routing-options.js?v=51','./packing-items.js?v=51','./itinerary-times.js?v=51','./proposal-routing.js?v=51','./route-layout.js?v=51','./map-pois.js?v=51','./supabase-config.js?v=51','./manifest.webmanifest','./icon.svg','./assets/logo/logo.png'];

self.addEventListener('install',event=>{
  event.waitUntil(caches.open(CACHE).then(cache=>cache.addAll(CORE)).then(()=>self.skipWaiting()));
});

self.addEventListener('activate',event=>{
  event.waitUntil(
    caches.keys()
      .then(keys=>Promise.all(keys.filter(key=>key!==CACHE).map(key=>caches.delete(key))))
      .then(()=>self.clients.claim())
  );
});

self.addEventListener('fetch',event=>{
  if(event.request.method!=='GET')return;
  const url=new URL(event.request.url);
  if(url.origin!==self.location.origin||url.pathname.includes('/functions/v1/'))return;

  // Network-first para que al actualizar TripTrail no se quede enganchada una versión vieja.
  event.respondWith(
    fetch(event.request)
      .then(response=>{
        const copy=response.clone();
        caches.open(CACHE).then(cache=>cache.put(event.request,copy));
        return response;
      })
      .catch(()=>caches.match(event.request))
  );
});
