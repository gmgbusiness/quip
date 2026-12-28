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

Open `http://127.0.0.1:8090`. Sign in, then enter any six digits on the dummy two-factor screen.

If a Railway volume is used later, mount it at `/pb_data`, matching `--dir=/pb_data`.

## Settings

Freightcom and Google Places keys are entered in Settings, stored in PocketBase, and read only on the server. After entry they are shown masked. With no Freightcom key, rates and booking stay disabled and point to Settings. With no Places key, destination entry is plain text.

Restrict the Places key by API and by IP. This proxy is server-side, so an HTTP referrer restriction will not work. Set a quota cap in Google Cloud.

## Tests

```bash
npm test
```

`npm test` runs unit tests and does not need PocketBase.

Integration tests stay opt-in:

```bash
npm run test:integration
```

They expect PocketBase at `QUIP_TEST_URL` (default `http://127.0.0.1:8090`) with fixtures enabled. Set `QUIP_TEST_EMAIL` and `QUIP_TEST_PASSWORD` to the test login. The tests skip when those are unset.

## Material 3

The UI uses Material Web 2.0 (`@material/web`). Material Web Components are in maintenance mode. Material 3 Expressive is not implemented on Web. See issue #1 and https://m3.material.io/develop/web.
