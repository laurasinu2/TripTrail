const CACHE='triptrail-v42';
const CORE=['./','./index.html','./styles.css?v=42','./app.js?v=42','./accounts.js?v=42','./route-suggestions.js?v=42','./trip-cars.js?v=42','./expense-bills.js?v=42','./routing-options.js?v=42','./packing-items.js?v=42','./itinerary-times.js?v=42','./proposal-routing.js?v=42','./route-layout.js?v=42','./map-pois.js?v=42','./supabase-config.js?v=42','./manifest.webmanifest','./icon.svg','./assets/logo/logo.png'];

self.addEventListener('install',event=>{
  event.waitUntil(caches.open(CACHE).then(cache=>cache.addAll(CORE)).then(()=>self.skipWaiting()));
});

self.addEventListener('activate',event=>{
  event.waitUntil(
    caches.keys()
      .then(keys=>Promise.all(keys.filter(key=>key!==CACHE).map(key=>caches.delete(key))))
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
