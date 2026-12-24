# React web application

The frontend is React, Vite and Three.js. The existing Node/Express API uses the configured **TiDB Cloud** database in `server/.env.tidb`. The schema, Bluetooth Classic protocol and Arduino firmware are shared without a data migration. No local MySQL server is required.

## Run locally

Use Node.js 22.12 or newer. From the repository root:

```powershell
npm ci
npm run dev
```

The development server runs at `http://localhost:8421` and forwards `/api` to `http://127.0.0.1:8420`. For an API configured without Tailscale access control, this matches `WEB_DEV_ORIGIN=http://localhost:8421`. The API must be running for patient intake and recording:

```powershell
npm --prefix server ci
npm --prefix server start
```

Both `npm start` at the repository root and `npm --prefix server start` load `server/.env.tidb`. They do not load the earlier local `server/.env` or fall back to it. Keep the existing TiDB, SMTP and Tailscale settings in `server/.env.tidb`. The API checks its connection and all six tables before listening; a failed check prints a diagnostic error code and exits.

When `TAILSCALE_ORIGIN` and `TAILSCALE_OPERATORS` are configured, use the existing approved private HTTPS website for patient operations. Direct localhost access and the Vite proxy do not carry the required Tailscale identity. Build with `npm run build` and open the private website to use the React app with these access controls.

See [the TiDB Cloud guide](TIDB_CLOUD_GUIDE.md). Root environment settings are documented in [the example](../.env.example). Only `VITE_` settings are exposed to the browser; never put database or SMTP credentials there. Same-origin hosting is recommended.

## Production

```powershell
npm ci
npm run build
npm --prefix server ci
npm start
```

The React build goes to `build/web`, which the existing API already serves. It replaces the Flutter web build at that location. `npm start` runs the API with `server/.env.tidb` and verifies the cloud connection before listening. No Flutter SDK or local MySQL server is needed. Continue to use the existing HTTPS/Tailscale deployment.

The build includes a replacement `flutter_service_worker.js` that retires the previous Flutter offline worker and its three app caches. It preserves browser preferences and local sessions and never reloads an open recording tab. After an existing installation updates, open a fresh tab to load React. If an old installation still displays Flutter, unregister the old worker once in browser DevTools → Application → Service Workers. Do not clear site storage: it may hold earlier sessions and preferences. The React app reads earlier `flutter.rehab_sessions`, `flutter.app_locale` and `flutter.theme_mode` keys when no React preference is saved. Browser storage is specific to its origin, so earlier local sessions appear only on their original origin. Patient recordings remain in the same database.

## Connect the same glove

1. Pair the powered HC-05 or HC-06 in the computer’s Bluetooth settings.
2. Use desktop Chrome or Edge over HTTPS or localhost. The app displays an availability message when Web Serial is unavailable. Mobile layouts support viewing and history; physical glove connection requires a browser exposing Bluetooth Classic RFCOMM through Web Serial.
3. Choose **Connect Glove** and enter the same patient ID, required details and report mail address. **Load saved details** retains profile revision checks and existing care contacts.
4. Choose the paired glove in the browser’s port chooser. The connection uses SPP service `0x1101`, 9600 baud, 8N1, matching the existing Flutter web transport.
5. Recording begins only after the API acknowledges patient intake. An ambiguous intake retry keeps its original recording UUID and profile. Pending batches retain their original patient ID and sequence. Keep the page open until queued readings finish saving. The page warns before closing with an open connection or queued data.

Disconnect explicitly before changing patients. Browser reconnection requires selecting the paired glove again. There is no automatic chooser or synthetic data mode in the product.

## Feature mapping

| Existing workflow | React frontend |
| --- | --- |
| Today, Live, Session, Progress, Settings | Same destinations, responsive navigation |
| Independent left-hand movement | Bundled GLB and skin texture, independent finger posing, eased movement, finger inspection and reduced motion |
| Five flex sensors | Five animated traces in a combined chart, individual finger charts, numeric readings and a selectable 30s / 1min / 5min window |
| Grip and average movement trends | Progress → Live trends; grip also appears during timed exercises |
| Patient intake and care team | Same required fields, optional contacts, report address, saved profile lookup and revision conflict checks |
| Continuous patient recording | Same API contracts, 100-reading batches, stable sequences, retries and 10,000-reading backpressure limit |
| Timed exercises | Confirmed calibration and fresh sample gate; interruption saves measured samples through the same API |
| Calibration | Open, bent, save, cancel, reset and status; capture completion remains event-driven |
| Haptics | Automatic/manual modes, all on/off, individual motors, confirmed masks, rearm indication and urgent all-off override |
| Older firmware | Explicit legacy option until upgraded protocol is confirmed; output remains unconfirmed |
| Progress and patient comparison | Saved recordings, current/previous analysis, five finger averages and timed exercise summaries |
| CSV, animated SVG, email | Existing endpoints and download formats; email sends only after an explicit button click |
| Earlier browser sessions | Read from Flutter browser storage on the same origin; confirmed local-history deletion |
| Appearance and languages | System/light/dark, English/Telugu/Hindi, existing translation catalogs and local fonts |

Movement is the existing normalized `0–90` scale, not a measured anatomical angle. Grip stays filtered ADC `0–1023`. A missing signal clears live values after 1.5 seconds, interrupts an exercise and leaves gaps in the graph. The graph invents no readings.

The command controller retains sequenced IDs, matching ACKs, three retries, 850ms response timeouts, a one-second write deadline, status polling and the manual control lease. Write timeouts quarantine the link. A successful browser write alone never confirms a motor state. Firmware safety limits remain on the glove.

## Verification

```powershell
npm test
npm run build
npx playwright install chromium
npm run test:browser
```

Browser tests inject a serial transport and mock patient API responses. They cover patient assignment, five distinct graph traces, exercises, calibration, haptics, CSV/SVG downloads, mail requests, themes, languages, mobile overflow and signal-loss interruption. Unit tests cover corrupt/split frames, ACK correlation, retries, urgent stop, calibration event ordering and recording isolation. `PLAYWRIGHT_CHROMIUM_EXECUTABLE` can select an existing Chromium binary.

These checks do not replace pairing and motor tests with the physical glove, database integration tests, or actual SMTP delivery. See [the bench guide](BENCH_TEST_GUIDE.md).
