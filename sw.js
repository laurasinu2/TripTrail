const CACHE='triptrail-v61';
const CORE=['./','./index.html','./styles.css?v=61','./app.js?v=61','./accounts.js?v=61','./route-suggestions.js?v=61','./trip-cars.js?v=61','./expense-bills.js?v=61','./routing-options.js?v=61','./fr-tariffs.js?v=61','./packing-items.js?v=61','./itinerary-times.js?v=61','./proposal-routing.js?v=61','./route-layout.js?v=61','./map-pois.js?v=61','./supabase-config.js?v=61','./manifest.webmanifest','./icon.svg','./assets/logo/logo.png'];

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
