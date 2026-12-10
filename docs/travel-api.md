# TripTrail travel services

## Current deployment

On 2026-12-09 the follow-up migration `20261209170452_osm_travel_services.sql`, `travel-api` Edge Function and cleanup schedule were applied to project `bimewwdykigfuxrnimam`. Existing trips and account tables were retained. No HERE key is required. Historical HERE tariff copies are removed and outgoing HERE calls are disabled. The original migration remains for fresh installations only.

## Required Supabase configuration

In Edge Functions > Secrets, add:

- `OPENROUTESERVICE_API_KEY`: your OpenRouteService key. Check its actual allowance and lower database limits when necessary.
- Pelias reuses that same key. `NOMINATIM_CONTACT` and `NOMINATIM_ENDPOINT` are unused; public Nominatim is disabled.

`HERE_ENABLED=false` and `TRIPTRAIL_ALLOWED_ORIGINS=http://127.0.0.1:5500,http://localhost:5500` are already configured. Never put private credentials into frontend files, browser environment variables or GitHub Pages. The URL and publishable key in `supabase-config.js` are intentionally public.

No SQL action is needed on this existing project. Do not rerun the base schema or migrations. For a separate new installation, apply the existing account schema and travel migrations in filename order in filename order, deploy the function, then apply `supabase/travel-maintenance.sql`.

The API dashboard is restricted to application administrators, separately from administrators of individual trips. Grant application access through the existing `travel_private.admins` table using SQL Editor, after verifying the intended Auth user ID.

## Architecture and limits

- OSM tiles retain visible attribution. HeiGIT Pelias handles worldwide search, autocomplete and reverse via `https://api.heigit.org/pelias/v1/`. The private key is sent only in backend Authorization headers. Autocomplete requires three characters and 500 ms debounce. Requests abort on editing/closing; late responses cannot overwrite current input.
- Pelias has separate `pelias_search`, `pelias_autocomplete` and `pelias_reverse` counters, plus `heigit_geocoding` for their combined budget. Real tests confirmed the existing key has a shared daily quota of 3,000 (remaining 2,999, 2,998, 2,997). The published Standard plan has 100/minute for Pelias. TripTrail conservatively caps each endpoint and their combined use to 999/day and 39/minute, and applies any lower observed quota/remaining allowance. Reservations and completions lock the shared pool before endpoint rows. Requests from every user and retries count globally.
- Licensed result caches reuse `travel_private.geocodes`, use provider-specific hashes and expire after one day without extending on reads. `PELIAS_CACHE_ENABLED` and `PELIAS_CACHE_SECONDS` control caching. Source names and attribution are preserved. OSM identities are accepted only from explicit typed `openstreetmap` source IDs; numeric IDs from GeoNames, Who's On First or other datasets never become OSM IDs.
- ORS provides every displayed route, distance and duration. Current endpoint is `https://api.heigit.org`; directions limits are capped at 1,999/day and 39/minute across the application. Provider headers lower allowances and refine reset times. All outgoing attempts reserve capacity atomically first; failures remain counted. Existing cached routes remain available at quota exhaustion.
- Whole routes and legs share persistent normalized caches. Geometry, mode and avoidance preferences affect cache keys; time, names and notes do not. Insertion/reordering recalculates missing segments. Default route cache is one day, configurable through backend settings.
- Overpass supplies OSM toll evidence and available prices. Global query queue, deduplication, concurrency 1, default 100 requests/day and 6/minute, exponential overload suspension, bounded queries and geometry matching protect public servers. Configure `OVERPASS_ENDPOINT` to use your own instance; no endpoint rotation.
- `toll_prices` stores shared OSM identities, tags and nullable context-specific prices with source `openstreetmap_overpass`. Default retention is 30 days. Reads never renew expiry. Empty query results and missing prices are cached too. Expired OSM records remain historical and are not displayed as current.
- Distance-based, conditional, vehicle-ambiguous and overlapping tariffs are not presented as complete estimates. Nearby tolls need route geometry evidence. Area charges without reliable applicability remain a coverage limitation; no worldwide vignette price catalogue is implied.
- HERE is isolated in an unimported legacy module. Active endpoints and database reservation routines disable HERE even if an old key remains configured. No paid fallback exists.

Provider limits and relevant cache settings live in `travel_private.settings`, writable only by trusted backend/database administrators. Frontend users cannot reserve or reset provider capacity. Usage dashboards do not trigger upstream requests.

## Local and GitHub Pages

Use Live Server or `python -m http.server 5500`. Refresh the app to install service worker v25.

For GitHub Pages, push to a public repository's `main` branch and select GitHub Actions in Settings > Pages. `.github/workflows/pages.yml` publishes an explicit public-file allowlist using `node tools/package-pages.mjs`. It excludes Supabase sources, SQL, tests, node_modules and environment files. The packager requires an empty output directory.

When the GitHub URL exists, add its origin (for example `https://USERNAME.github.io`, without repository path) to the comma-separated `TRIPTRAIL_ALLOWED_ORIGINS`. Add the full application URL to Supabase Authentication > URL Configuration. Preserve localhost origins if continuing local development. GitHub Pages hosts only the frontend; secrets and API requests stay in Supabase.

## Verification

Mocked providers exercise shared caches, affected-segment routing, quota failure, tariff ambiguity and graceful degradation. PGlite runs actual migrations, concurrency boundary checks, role restrictions, shared tariff expiry and request queue tests. Existing account/car/expense/suggestion/interface regressions remain included. Live tests of search (Madrid), autocomplete (Barcelo) and reverse (Puerta del Sol) all returned HTTP 200 on 2026-12-09 using the existing Supabase secret. A JWT- and scoped-token-protected temporary check ran through the same quota/cache code and was removed along with its token immediately afterward. Regression tests use mocks and do not consume provider quotas.

Service policies: [HeiGIT terms and source licenses](https://account.heigit.org/info/tos), [free plan](https://account.heigit.org/info/plans), [Overpass shared resources](https://dev.overpass-api.de/overpass-doc/en/preface/commons.html), [OSM toll tags](https://wiki.openstreetmap.org/wiki/Key:toll), [ORS quota resets](https://ask.openrouteservice.org/t/rate-limit-exceeded-how-does-it-work/5067).

## Pelias update deployed 2026-12-09

Migrations `20261209183000_pelias_geocoding.sql` and `20261209190000_pelias_quota_lock_order.sql` are applied to the existing project. No user SQL or new key is required. Pelias UI tests cover minimum length, debounce, duplicate suppression, stale results, cancellation and result selection. The database test checks combined quota races, separate counters, header reconciliation, negative caches, expiry and protected writes.
