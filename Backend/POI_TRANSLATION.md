# POI script translation

After saving the English POI, open Content & audio and select an active language.
If its script is empty, Admin requests a translation of the saved English script.
The translated script is an unsaved draft. Existing scripts are never replaced
automatically. The English place name is used only when the target name is empty;
the editor can localize it before saving. Descriptions and introductions are not
translated by this feature.

`POST /admin/pois/{poi_id}/content/{locale}/translate` requires `poi.edit` and an
`If-Match` content version. It checks the version both before and after translation
and never writes POI data or queues audio. The existing content-save endpoint
performs persistence, versioning and audio scheduling after editor review.

The provider is MyMemory (`https://api.mymemory.translated.net/get`), also used by
the project's legacy audio worker. Only the English script is sent for translation;
credentials and account details are not sent. No API key is required. Public usage
has a daily quota (see https://mymemory.translated.net/doc/usagelimits.php); this is
not an unlimited translation service. Provider errors and exhausted quotas offer
retry/manual entry without inserting error messages as content. Review machine
translations before publication, especially proper names and historical facts.

Requests are split below the provider's 500-byte UTF-8 limit. Successful chunks
and full scripts are cached in bounded process memory; restarting a worker clears
this cache. At most two translations run concurrently per worker, with network
timeouts and an overall work deadline. No bulk translation or automatic retry.
Cancelled browser requests may still finish on the backend, but their results
cannot overwrite manual edits, another language, or a newer POI version.

Validation: `python -m unittest tests.test_admin_translation -v`. Browser checks
cover filling an empty script, retaining an existing script and retaining manual
input when an older translation finishes. Live provider verification uses only
synthetic sample text.
