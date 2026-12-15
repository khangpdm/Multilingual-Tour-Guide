# Mobile installation presence

`POST /mobile/heartbeat` accepts `installation_id` (UUID). The app saves a UUIDv4
in AsyncStorage before its first heartbeat. It sends on startup, on return to the
foreground, and every 30 seconds while foregrounded. Repeated requests use the
same UUID; invalid saved values are replaced and persisted before sending.

`GET /admin/mobile/active-devices` requires `poi.view` and returns:

```json
{"active_devices": 2, "total_installations": 5, "window_seconds": 120}
```

- `active_devices`: rows with `last_seen_at >= UTC_TIMESTAMP(3) - INTERVAL 2 MINUTE`.
- `total_installations`: all rows in `mobile_presence`, including expired rows.
- The primary key is `installation_id`; heartbeat uses an atomic MySQL upsert and
  server UTC time. Do not purge this table if cumulative counts must be retained.
- Admin refreshes every 15 seconds with a pending-request guard, 10-second timeout,
  abort on unmount, and timer cleanup. Loading, errors and demo show a dash and an
  explanatory note, never a fabricated zero.
- Audio/QR/browser analytics are separate. `unique_devices` keeps its existing
  meaning in analytics reports and does not contribute to either dashboard card.

This counts installations, not physical phones or signed-in users. Clearing app
storage or reinstalling can create a new UUID. Only successful heartbeats count;
there is no reconstruction of installs from before heartbeat recording began.
Network loss/backgrounding stops signals, so active counts expire after 120 seconds.

## Deploy

Restart the main backend to run its idempotent schema initializer. Existing
`mobile_presence` data is retained. Mobile and Admin must point at backends using
this same database.

Set `EXPO_PUBLIC_API_URL=https://<your-public-backend>` in the EAS environment used
by both the preview/production build and any EAS Update. Rebuild/update the app
because Expo public variables are bundled at build time. Check `/health` and a
successful `/mobile/heartbeat` on that hostname from a real phone. Do not use
localhost or 10.0.2.2 in a deployed build: they are only development defaults for
local iOS/web and Android emulator respectively. Real phones in development need
a reachable LAN address. Release requests reject a missing or non-HTTPS URL.

The current local Mobile `.env` has no `EXPO_PUBLIC_API_URL`; therefore development
still uses the emulator/local defaults. A public deployment hostname must be
configured before building a distributed app. Do not place secrets in EXPO_PUBLIC
variables; the API URL is public configuration.

## Verification

Install test dependencies with `python -m pip install -r requirements-dev.txt`.
Run from Backend:

```powershell
$env:RUN_MYSQL_TESTS='1'
.venv/Scripts/python.exe -m unittest tests.test_mobile_presence -v
```

The integration test creates a connection-local TEMPORARY table that shadows
`mobile_presence`. It checks new installations, repeats, expiry and reactivation
without changing stored production heartbeats. Omit the environment flag to run
only the mocked endpoint and validation tests.
