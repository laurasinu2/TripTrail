const CACHE='triptrail-v75';
const CORE=['./','./index.html','./styles.css?v=75','./app.js?v=75','./accounts.js?v=75','./route-suggestions.js?v=75','./trip-cars.js?v=75','./expense-bills.js?v=75','./routing-options.js?v=75','./fr-tariffs.js?v=75','./fr-pdf-tariffs.js?v=75','./fr-stations-map.js?v=75','./europe-tolls.js?v=75','./leg-choices.js?v=75','./packing-items.js?v=75','./itinerary-times.js?v=75','./day-planner.js?v=75','./route-plans.js?v=75','./proposal-routing.js?v=75','./route-layout.js?v=75','./map-pois.js?v=75','./supabase-config.js?v=75','./manifest.webmanifest','./icon.svg','./assets/logo/logo.png'];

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


