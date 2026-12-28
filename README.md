# Quip

Internal Freightcom rate, book, and label interface. PocketBase serves the API hooks and the Material 3 UI in `pb_public`.

## Run locally

1. Download PocketBase 0.40.6 and place the binary in this directory, or use Docker.
2. Create the first login in the PocketBase admin. There is no first-run setup screen.
3. Start PocketBase. For recorded Freightcom responses (not live rates), set `QUIP_FREIGHTCOM_FIXTURES=1`.

```bash
./pocketbase serve --http=127.0.0.1:8090
```

Docker:

```bash
docker build -t quip .
docker run --rm -p 8090:8090 -v quip-data:/pb_data -e QUIP_FREIGHTCOM_FIXTURES=1 quip
```

The container stores PocketBase data in `/pb_data` (`--dir=/pb_data`). Mount the volume at that exact path. A volume mounted elsewhere loses data on redeploy. This build does not deploy to Railway; if it is hosted there later, attach the volume to `/pb_data` and confirm a saved address survives the first redeploy.

Open `http://127.0.0.1:8090`. Sign in, then enter any six digits on the dummy two-factor screen.

## Settings

Freightcom and Google Places keys are entered in Settings, stored in PocketBase, and read only on the server. After entry they are shown masked. With no Freightcom key, rates and booking stay disabled and point to Settings. With no Places key, destination and ship-from entry are plain text.

Restrict the Google Places key by server IP address and Places APIs. Do not use an HTTP referrer restriction: Quip proxies Places on the server, so a referrer-restricted key fails. Set a quota cap in Google Cloud. The free monthly allowance is 10,000 Autocomplete requests and 10,000 Place Details Essentials requests.

## Tests

```bash
npm test
```

`npm test` runs unit tests only. Integration tests need a running PocketBase:

```bash
QUIP_TEST_EMAIL=... QUIP_TEST_PASSWORD=... npm run test:integration
```

Integration tests expect PocketBase at `QUIP_TEST_URL` (default `http://127.0.0.1:8090`) with fixtures enabled. They skip when `QUIP_TEST_EMAIL` or `QUIP_TEST_PASSWORD` is unset.

## Material 3

The UI uses Material Web 2.0 (`@material/web`). Material Web Components are in maintenance mode. Material 3 Expressive is not implemented on Web. See issue #1 and https://m3.material.io/develop/web.
