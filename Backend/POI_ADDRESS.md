# POI administrative address

## Provider, usage policy and configuration

The map still uses Mapbox, but POI reverse lookup and explicit address search
(including the zone editor) now call authenticated backend endpoints:

- `GET /admin/geocoding/reverse?lat=...&lng=...`
- `GET /admin/geocoding/search?q=...`

Both require `poi.view`. The backend uses Nominatim/OpenStreetMap with Photon
fallback on network/provider failures and Nominatim cooldown. No geocoding
API key or Mapbox payment method is required. The public Nominatim service is
only suitable for light usage, has no availability guarantee, and requires:
https://operations.osmfoundation.org/policies/nominatim/

- Maximum one upstream request per second across all users. A MySQL named lock
  serializes calls across workers/instances sharing this database; a persistent
  gate spaces requests by at least 1.1 seconds. Busy callers receive a readable
  retry message. Provider failures set a shared cooldown (at least 60 seconds for
  HTTP errors, honoring numeric Retry-After up to 1 hour). Network failures get
  one retry after 1.1 seconds while holding the shared lock; HTTP errors are not retried.
- Persistent seven-day MySQL result cache, including empty matches. Repeated
  identical queries/coordinates use cache without consuming a provider request.
- Identifying User-Agent, explicit user actions only (search button/Enter;
  no autocomplete, background scans, bulk geocoding or periodic calls).
- Visible attribution/link to OpenStreetMap and ODbL. Storing results is allowed
  subject to ODbL obligations; retain attribution when sharing/exporting derived
  address datasets and assess share-alike obligations for substantial extracts.

Backend `.env` options: `NOMINATIM_ENABLED` (default true),
`NOMINATIM_BASE_URL` (HTTPS; default https://nominatim.openstreetmap.org),
`NOMINATIM_USER_AGENT` (identifies this project; add an operator contact in deploy).
Restart backend after changes. Operators can disable/switch the provider without
releasing a new frontend. For larger deployments use a compatible dedicated or
self-hosted Nominatim instance. Instances of this app must share the database/rate
gate; independent databases must not independently consume the same public quota.
`VITE_MAPBOX_ACCESS_TOKEN` remains a public pk. token for map rendering only.

`PHOTON_ENABLED` defaults to true; `PHOTON_BASE_URL` defaults to
https://photon.komoot.io (HTTPS required). Photon has a separate shared rate
gate, lock and seven-day cache; public service availability is not guaranteed.
See https://github.com/komoot/photon for deployment and public-service guidance.
Disabling Nominatim disables lookups entirely. Authentication errors, local busy
locks and invalid configuration do not trigger fallback. Photon results outside
Vietnam are excluded. Its district candidate may omit the ward prefix, so it
must match exactly one current ward in the selected province catalog; ambiguous
or obsolete names stay unselected. No fuzzy matching or inferred merger aliases.

## Matching

The existing https://provinces.open-api.vn/api/v2/ catalog supplies current
province/ward IDs. This is a third-party directory, not an official boundary
source. Do not use the pre-July-2025 `/api/v1/` directory.

Nominatim state/city determines province candidates. Only suburb/quarter/village/
municipality names explicitly prefixed Phuong, Xa or Dac khu in Vietnamese are
ward candidates; district/county/neighbourhood fields are excluded. Ambiguous
ward candidates are rejected. Frontend then matches exact normalized names
within the selected province. No guessed merger aliases or fuzzy matches.
Province-only/unmatched/error results leave the ward unselected for manual input.

The sample coordinates 10.780369,106.699167 returned Phuong Sai Gon, Thanh pho Ho
Chi Minh from Nominatim during verification. Coverage can still be stale after
administrative changes; editors must verify before saving.

## Editing and persistence

`poi.administrative_address` is nullable JSON containing province_code,
province_name, ward_code, ward_name and detail. Codes are strings using the v2
catalog IDs. Existing free-text `poi_content.address` values are preserved; no
bulk parsing or rewrite is performed. For a legacy POI, the saved string appears
in the detail field until the editor deliberately updates the address.

Create and info-edit save this JSON together with the POI, in the existing
version-checked transaction, and synchronize the display string to English
content. Other locales, names, descriptions, scripts and audio are preserved.
The English address is edited in the Info tab; translated addresses remain
editable in their locale. Legacy API clients changing the English free-text
address invalidate the old structured codes instead of leaving inconsistent data.
Version restore also restores structured address metadata, or null for a legacy
snapshot. Nothing is saved merely by selecting coordinates.

Map clicks, drag-end, selected search results, geolocation and explicit manual
coordinate confirmation share one callback. Opening/re-rendering an editor does
not trigger reverse lookup. Changes debounce for 450ms, clear old administrative
selections, and abort/invalidate the prior request, including its ward-loading
stage. Manual edits cancel pending lookup until the next coordinate change.
Selecting a new pin also replaces detail with the returned house number/road,
or clears it if unavailable, so a previous street is not attached to a new pin.
Timeout is 45 seconds to allow provider fallback, and ward-list reads are guarded
against stale province changes. Unmount aborts requests/timers.

## Shared Admin address controls

The POI editor, localized-content address editor and zone map search use the
same Provinces API v2 province/ward selector. Localized addresses remain strings
saved for the selected locale; existing translations are preserved. Empty locale
addresses default to the POI address. Editors can explicitly copy the POI address
or adjust its translated display text without changing the POI's shared location.

The zone map supports a draggable lookup pin in view mode and province/ward
search. Its lookup address is temporary navigation state, not a zone address or
boundary. Draw/edit gestures continue to edit vertices without geocoding each
vertex. Pin movement cancels older lookups. Manual selection cancels the lookup.

## Migration

The normal backend initializer creates `admin_geocoding_cache` (cache key, JSON
payload, expiry) and adds `poi.administrative_address JSON NULL`
idempotently. Fresh-install SQL schemas include it too. Restart backend before
using the updated Admin. Existing records remain valid with null metadata; no
backfill or destructive migration is required. The column has also been ensured
in the current local DB, with the POI row count unchanged.

## Checks

```powershell
# Backend
.venv/Scripts/python.exe -m unittest tests.test_poi_address tests.test_geocoding -v
# Frontend/Admin (Node 24+)
node --test tests/administrativeAddress.test.mjs tests/zoneGeometry.test.mjs
node node_modules/typescript/bin/tsc --noEmit
npm.cmd run build
```

Browser checks use sample/demo data: POI manual coordinate confirmation, provider
error fallback, province/ward dropdowns, tour stop selection/publication guards,
accent-insensitive list search, and layouts at 390px. The temporary UI review
entry points are removed before committing.
