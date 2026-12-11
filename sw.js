const CACHE='triptrail-v63';
const CORE=['./','./index.html','./styles.css?v=63','./app.js?v=63','./accounts.js?v=63','./route-suggestions.js?v=63','./trip-cars.js?v=63','./expense-bills.js?v=63','./routing-options.js?v=63','./fr-tariffs.js?v=63','./fr-stations-map.js?v=63','./packing-items.js?v=63','./itinerary-times.js?v=63','./proposal-routing.js?v=63','./route-layout.js?v=63','./map-pois.js?v=63','./supabase-config.js?v=63','./manifest.webmanifest','./icon.svg','./assets/logo/logo.png'];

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
