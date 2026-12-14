const CACHE='triptrail-v68';
const CORE=['./','./index.html','./styles.css?v=68','./app.js?v=68','./accounts.js?v=68','./route-suggestions.js?v=68','./trip-cars.js?v=68','./expense-bills.js?v=68','./routing-options.js?v=68','./fr-tariffs.js?v=68','./fr-pdf-tariffs.js?v=68','./fr-stations-map.js?v=68','./europe-tolls.js?v=68','./leg-choices.js?v=68','./packing-items.js?v=68','./itinerary-times.js?v=68','./proposal-routing.js?v=68','./route-layout.js?v=68','./map-pois.js?v=68','./supabase-config.js?v=68','./manifest.webmanifest','./icon.svg','./assets/logo/logo.png'];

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
