# TripTrail handoff ? Pelias integration, 2026-12-09

Current architecture: OSM maps; HeiGIT Pelias search/autocomplete/reverse; ORS routing; Overpass OSM tolls. HERE and public Nominatim requests disabled. All provider credentials remain in Supabase.

Applied to bimewwdykigfuxrnimam: Pelias migration 20261209183000 and quota lock ordering migration 20261209190000, in addition to the prior travel migrations. Separate endpoint counters and shared geocoding pool use atomic reservations. App cap 999/day, 39/minute, clamped to lower observed quotas. ORS 1999/day,39/minute unchanged. Licensed shared search cache TTL one day, configurable.

LIVE verification with existing OPENROUTESERVICE_API_KEY: all HTTP 200. Search Madrid -> Madrid, Spain; autocomplete Barcelo -> Barcelona; reverse [-3.7038,40.4168] -> Plaza de la Puerta del Sol, Madrid. Actual response headers confirmed shared quota 3000/day and remaining 2999/2998/2997. Official Standard Pelias rate is 100/minute. The temporary JWT/scoped-token-protected check function and token were deleted after testing. No privileged credential was extracted.

Frontend: three-character, 500 ms autocomplete; abort obsolete requests and on modal close; reject stale replies; preserve stop/map selection and only reliable typed OSM IDs. Service worker v25. Public GitHub Pages packaging remains prepared; no repository supplied for publishing.

New regression suites: tests/pelias-api.mjs, tests/pelias-ui.cjs, tests/pelias-database.cjs. Historical Nominatim test is scoped to its two original migrations. No new Supabase action is required from the user; refresh local app. Browser visual review unavailable in this session.

Final deployment verified: travel-api ACTIVE, version 10. Only travel-api remains deployed; temporary travel-check deleted. All 17 CJS suites pass after adding clearTimeout to browser test fixtures, plus both MJS API suites and Deno type checking. Live database counters: 1 successful request per Pelias endpoint, combined 3 successful/0 failed, observed shared limit 3000, remaining 2997. Refresh local frontend to service worker v25. Browser visual verification remains unavailable.

Map/stop update: service worker v26; route notices collapsed behind a 22px warning icon in a 44px touch target. Consultar precios moved into the notice. Arrival time optional, date still required; date-only stops sort by day without inventing a time. Expired route tokens now report a refresh requirement rather than silently becoming unknown toll prices. At inspection there were two successful ORS calls, no recorded Overpass calls, and no OSM toll price records; actual prices remain dependent on mapped OSM tariff data.

Packing and car scope update:
- New packing-items.js, loaded before itinerary-times boot and included in service worker v27 and Pages packaging.
- Equipaje follows Estadisticas in desktop/mobile navigation. General and activity-linked checklists live in each car trip's packingItems JSON, preserving existing exports and sharing flows. Members add/check own-car items and remove their own; admins remove any.
- Compact backpack action on saved stops; admin car icon opens multi-select. New stops default to all group cars, saved atomically with tt_set_stop_cars and revision guards. Admin top car selector is now a segmented button switch. Members retain their own-car view.
- Applied supabase/add-packing-and-stop-cars.sql to bimewwdykigfuxrnimam. Fresh supabase/schema.sql includes these functions. Packing privilege is in triptrail_private; public RPC is security invoker. Stop assignment uses RLS/security invoker plus admin checks. Anonymous EXECUTE explicitly revoked.
- All 18 CJS regression suites passed, including new tests/packing.cjs and tests/packing-database.cjs. Last privilege-layout change rechecked in actual PGlite. Frontend packaging passed. No provider API requests or keys needed for this feature. Browser visual verification remains unavailable.

Final Supabase security check: anonymous function access revoked; no new database security warnings. Only the pre-existing Auth leaked-password-protection warning remains. No further SQL is needed on the connected project.

Proposal routing and timeline update (service worker v28):
- itinerary-times.js now propagates genuine cached ORS durations forward/backward, preserves explicit arrival/departure/day anchors, inserts a 2h minimum gap after each arrival, updates displayed arrivals and handles midnight. Blank clocks stay optional when no time anchor exists. Initial stop is a departure; final stop has no fictitious onward departure. Cached timing updates do not request new geometry.
- proposal-routing.js bootstraps the app after all modules. Builds cached ORS virtual itineraries including pending suggestions, draws only genuine ORS dashed geometry in author colors and previews downstream times without mutating/persisting confirmed stops. Reuses unaffected legs. Do not remove this script from index/sw/Pages packaging.
- Participants have + connectors for intermediate proposals and can calculate timing in the form or edit their own pending proposals. insertAfter metadata survives map drafts, proposal storage and acceptance. Automatic order respects insertion chains and designated departures.
- Applied supabase/add-proposal-timing.sql to bimewwdykigfuxrnimam; fresh schema includes it. Only the proposer with membership may edit pending records; approval remains admin-only. Private privileged implementation, public invoker wrapper, explicit anonymous revocation. No provider keys or backend route deployment changes needed.
- Corrected malformed packing UI literals (A?adir, l?nea etc.) using JS Unicode escapes. Added tests/timeline-proposals.cjs; all 19 CJS suites passed, then targeted timing/packing checks repeated after anchor edge-case fixes. Existing tests/packing-database.cjs now verifies pending proposal ownership and rejection after approval. Public frontend packaging verified. Browser visual verification unavailable.
