const CACHE='triptrail-v69';
const CORE=['./','./index.html','./styles.css?v=69','./app.js?v=69','./accounts.js?v=69','./route-suggestions.js?v=69','./trip-cars.js?v=69','./expense-bills.js?v=69','./routing-options.js?v=69','./fr-tariffs.js?v=69','./fr-pdf-tariffs.js?v=69','./fr-stations-map.js?v=69','./europe-tolls.js?v=69','./leg-choices.js?v=69','./packing-items.js?v=69','./itinerary-times.js?v=69','./proposal-routing.js?v=69','./route-layout.js?v=69','./map-pois.js?v=69','./supabase-config.js?v=69','./manifest.webmanifest','./icon.svg','./assets/logo/logo.png'];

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
