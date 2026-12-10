const CACHE='triptrail-v46';
const CORE=['./','./index.html','./styles.css?v=46','./app.js?v=46','./accounts.js?v=46','./route-suggestions.js?v=46','./trip-cars.js?v=46','./expense-bills.js?v=46','./routing-options.js?v=46','./packing-items.js?v=46','./itinerary-times.js?v=46','./proposal-routing.js?v=46','./route-layout.js?v=46','./map-pois.js?v=46','./supabase-config.js?v=46','./manifest.webmanifest','./icon.svg','./assets/logo/logo.png'];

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
