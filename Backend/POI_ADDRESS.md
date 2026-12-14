# POI administrative address

## Data and matching

- Existing Mapbox Geocoding v6 supplies coordinate reverse lookup and explicit
  address search. Both send `permanent=true` because selected coordinates and
  names may be stored with the POI. No temporary result is persisted.
- Use only a public `pk.` token in `VITE_MAPBOX_ACCESS_TOKEN`; never a secret `sk.`
  token. The Mapbox account must meet permanent-geocoding requirements (valid
  payment method or an eligible enterprise contract). Configure permitted URLs
  for the Admin deployment. Provider 401/403/429 or network failures are surfaced
  with a manual-selection fallback; do not remove `permanent=true` to bypass them.
- Terms and API reference: https://docs.mapbox.com/api/search/geocoding/
- The current administrative catalog is https://provinces.open-api.vn/api/v2/.
  This is the post-July-2025 catalog already used by Admin; it is a third-party
  directory, not a new official boundary source. Do not use `/api/v1/` here.
- Province names match exactly after accent, spacing and administrative-prefix
  normalization. Wards match only within that province. Ambiguous matches are
  rejected. Mapbox locality is not inherently a ward: only names explicitly
  beginning with Phuong, Xa or Dac khu (in Vietnamese) are eligible. District and
  neighborhood fields are never substituted for wards. No guessed merger aliases
  or fuzzy matching are used. Legacy/unmatched names remain a manual choice.
- At verification time Mapbox returned HTTP 429 for a sample reverse request.
  Catalog loads and manual selections worked; successful reverse results and race
  conditions are covered by deterministic tests. Provider coverage is not a
  guarantee of current boundary accuracy, so the UI asks the editor to verify.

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
Detail text is preserved. Timeout is 15 seconds, and ward-list reads are guarded
against stale province changes. Unmount aborts requests/timers.

## Migration

The normal backend initializer adds `poi.administrative_address JSON NULL`
idempotently. Fresh-install SQL schemas include it too. Restart backend before
using the updated Admin. Existing records remain valid with null metadata; no
backfill or destructive migration is required. The column has also been ensured
in the current local DB, with the POI row count unchanged.

## Checks

```powershell
# Backend
.venv/Scripts/python.exe -m unittest tests.test_poi_address -v
# Frontend/Admin (Node 24+)
node --test tests/administrativeAddress.test.mjs tests/zoneGeometry.test.mjs
node node_modules/typescript/bin/tsc --noEmit
npm.cmd run build
```

Browser checks use sample/demo data: POI manual coordinate confirmation, provider
error fallback, province/ward dropdowns, tour stop selection/publication guards,
accent-insensitive list search, and layouts at 390px. The temporary UI review
entry points are removed before committing.
