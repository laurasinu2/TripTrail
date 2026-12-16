const CACHE='triptrail-v72';
const CORE=['./','./index.html','./styles.css?v=72','./app.js?v=72','./accounts.js?v=72','./route-suggestions.js?v=72','./trip-cars.js?v=72','./expense-bills.js?v=72','./routing-options.js?v=72','./fr-tariffs.js?v=72','./fr-pdf-tariffs.js?v=72','./fr-stations-map.js?v=72','./europe-tolls.js?v=72','./leg-choices.js?v=72','./packing-items.js?v=72','./itinerary-times.js?v=72','./day-planner.js?v=72','./proposal-routing.js?v=72','./route-layout.js?v=72','./map-pois.js?v=72','./supabase-config.js?v=72','./manifest.webmanifest','./icon.svg','./assets/logo/logo.png'];

self.addEventListener('install',event=>{
  event.waitUntil(caches.open(CACHE).then(cache=>cache.addAll(CORE)).then(()=>self.skipWaiting()));
});

self.addEventListener('activate',event=>{
  event.waitUntil(
    caches.keys()
      .then(keys=>Promise.all(keys.filter(key=>key!==CACHE&&key.startsWith('triptrail-v')).map(key=>caches.delete(key))))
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

