# Quip

Internal Freightcom rate, book, and label interface. PocketBase serves the API hooks and the Material 3 UI in `pb_public`.

## Run locally

1. Download PocketBase 0.40.6 and place the binary in this directory, or use Docker.
2. Create the first login in the PocketBase admin. There is no first-run setup screen.
3. Start PocketBase. For recorded Freightcom responses (not live rates), save the Freightcom key `faketoken` in Settings, or set `QUIP_FREIGHTCOM_FIXTURES=1`.

```bash
./pocketbase serve --http=127.0.0.1:8090
```

Docker:

```bash
docker build -t quip .
docker run --rm -p 8090:8090 -v quip-data:/pb_data -e QUIP_FREIGHTCOM_FIXTURES=1 quip
```

The container stores PocketBase data in `/pb_data` (`--dir=/pb_data`). Mount the volume at that exact path. A volume mounted elsewhere loses data on redeploy.

Open `http://127.0.0.1:8090`. Temporary testing: the app opens on New shipment with sign-in commented out. Restore login before any production key or public use. While login is off, a real Freightcom key cannot make live calls.

## Deploy

Railway does not support the Dockerfile `VOLUME` instruction. Persistence comes from a Railway Volume attached to the service.

Create a Railway Volume on the service mounted at `/pb_data` — exactly the PocketBase `--dir` value. A volume mounted anywhere else silently loses data on redeploy. That was the O2QM failure mode: the volume was at `/pb_data` while PocketBase ran with `--dir=/app/pb_data`.

After first deploy, verify persistence by creating data, redeploying, and confirming it survives — before any production key is entered.

## Settings

Appearance is Dark, Light, or System. The choice is stored in this browser under `quip-theme`, applies immediately, and is not saved to PocketBase. System follows the operating system.

Freightcom and Google Places keys are entered in Settings, stored in PocketBase, and read only on the server. After entry they are shown masked. With no Freightcom key, rates and booking stay disabled and point to Settings. With no Places key, destination and ship-from entry are plain text.

Restrict the Google Places key by server IP address and Places APIs. Do not use an HTTP referrer restriction: Quip proxies Places on the server, so a referrer-restricted key fails. Set a quota cap in Google Cloud. The free monthly allowance is 10,000 Autocomplete requests and 10,000 Place Details Essentials requests.

## API log

The API log records every outbound Freightcom and Places call: timestamp, environment, endpoint, redacted request, response status and body, elapsed time, and transport errors. Open it from Settings under Diagnostics. The log stays locked until the PocketBase users password is entered. Download the raw JSONL file from that view. The existing `log.txt` QUOTE/BOOKED history is unchanged. Temporary testing: app login is commented out; the log gate is separate and does not restore sign-in.

Retention is capped at 500 entries or 2 MB, whichever binds first. Oldest entries are dropped so the volume cannot grow without limit. Diagnostic logging is retried and never fails a rate, book, or poll.

## Visitors

Quip counts app page loads in PocketBase. The browser calls `POST /api/quip/visit` once on boot and ignores failure. Each stored row keeps a timestamp and a SHA-256 hash of a server-side salt, IP, and user-agent. Raw IP and raw user-agent are never stored. Obvious bot user-agents, and a missing user-agent, are excluded. Daily unique visitors are distinct hashes per America/Toronto calendar day. Counts are approximate.

Raw visit rows are pruned after 90 days. Daily aggregates are kept. Settings Diagnostics shows a Visitors row under API log. Counts use the same user-password gate as the API log and are not public. Leaving Log or Visitors drops the unlock, so Settings shows that the count is locked until that gate is opened again.

## Tests

```bash
npm test
```

`npm test` runs unit tests only. Integration tests need a running PocketBase:

```bash
npm run test:integration
```

Integration tests expect PocketBase at `QUIP_TEST_URL` (default `http://127.0.0.1:8090`). Temporary testing: login is commented out, so they call `/api/quip/*` without an app session. Log reads need `QUIP_TEST_ADMIN_EMAIL`, `QUIP_TEST_ADMIN_PASSWORD`, and `QUIP_TEST_USER_PASSWORD` so the suite can create a users record and unlock the log.

## Material 3

The UI uses Material Web 2.0 (`@material/web`). Material Web Components are in maintenance mode. Material 3 Expressive is not implemented on Web. See issue #1 and https://m3.material.io/develop/web.
