const CACHE='triptrail-v70';
const CORE=['./','./index.html','./styles.css?v=70','./app.js?v=70','./accounts.js?v=70','./route-suggestions.js?v=70','./trip-cars.js?v=70','./expense-bills.js?v=70','./routing-options.js?v=70','./fr-tariffs.js?v=70','./fr-pdf-tariffs.js?v=70','./fr-stations-map.js?v=70','./europe-tolls.js?v=70','./leg-choices.js?v=70','./packing-items.js?v=70','./itinerary-times.js?v=70','./proposal-routing.js?v=70','./route-layout.js?v=70','./map-pois.js?v=70','./supabase-config.js?v=70','./manifest.webmanifest','./icon.svg','./assets/logo/logo.png'];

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
