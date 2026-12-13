const CACHE='triptrail-v66';
const CORE=['./','./index.html','./styles.css?v=66','./app.js?v=66','./accounts.js?v=66','./route-suggestions.js?v=66','./trip-cars.js?v=66','./expense-bills.js?v=66','./routing-options.js?v=66','./fr-tariffs.js?v=66','./fr-pdf-tariffs.js?v=66','./fr-stations-map.js?v=66','./europe-tolls.js?v=66','./packing-items.js?v=66','./itinerary-times.js?v=66','./proposal-routing.js?v=66','./route-layout.js?v=66','./map-pois.js?v=66','./supabase-config.js?v=66','./manifest.webmanifest','./icon.svg','./assets/logo/logo.png'];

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
