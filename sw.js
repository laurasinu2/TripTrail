const CACHE='triptrail-v77';
const CORE=['./','./index.html','./styles.css?v=77','./app.js?v=77','./accounts.js?v=77','./route-suggestions.js?v=77','./trip-cars.js?v=77','./expense-bills.js?v=77','./expense-pdf.js?v=77','./routing-options.js?v=77','./fr-tariffs.js?v=77','./fr-pdf-tariffs.js?v=77','./fr-stations-map.js?v=77','./europe-tolls.js?v=77','./leg-choices.js?v=77','./packing-items.js?v=77','./itinerary-times.js?v=77','./day-planner.js?v=77','./route-plans.js?v=77','./proposal-routing.js?v=77','./route-layout.js?v=77','./map-pois.js?v=77','./supabase-config.js?v=77','./manifest.webmanifest','./icon.svg','./assets/logo/logo.png'];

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


