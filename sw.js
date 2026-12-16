const CACHE='triptrail-v74';
const CORE=['./','./index.html','./styles.css?v=74','./app.js?v=74','./accounts.js?v=74','./route-suggestions.js?v=74','./trip-cars.js?v=74','./expense-bills.js?v=74','./routing-options.js?v=74','./fr-tariffs.js?v=74','./fr-pdf-tariffs.js?v=74','./fr-stations-map.js?v=74','./europe-tolls.js?v=74','./leg-choices.js?v=74','./packing-items.js?v=74','./itinerary-times.js?v=74','./day-planner.js?v=74','./route-plans.js?v=74','./proposal-routing.js?v=74','./route-layout.js?v=74','./map-pois.js?v=74','./supabase-config.js?v=74','./manifest.webmanifest','./icon.svg','./assets/logo/logo.png'];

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


