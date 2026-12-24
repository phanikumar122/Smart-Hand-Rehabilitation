# Smart Glove App — Smart Hand Rehabilitation

The web frontend is **React + Vite + Three.js**, with a responsive rehabilitation dashboard, the existing animated left hand, and **five independent live finger graphs** from the same Bluetooth glove. Patient recording, calibration, haptics, timed exercises, history, CSV/SVG export, mail, themes and English/Telugu/Hindi remain connected to the existing API and protocol.

Run `npm ci`, `npm run build`, and `npm start` at the repository root. The API loads your existing **TiDB Cloud configuration from `server/.env.tidb`** and serves the React build from `build/web`. Open the existing private HTTPS/Tailscale website. No local MySQL server is required. `npm run dev` provides the frontend development server on port 8421; configured Tailscale identity checks still apply to patient operations.

See the **[React web setup and feature mapping](docs/REACT_WEB_GUIDE.md)** for production hosting, Bluetooth browser support, prior browser data, and verification commands.

Smart Glove is a web companion for an Arduino Nano rehabilitation glove. The glove reads five flex sensors and a grip sensor, drives five independent vibration motors, and displays its state on an SSD1306 OLED. The HC-05 or HC-06 module connects the glove through Bluetooth Classic.

The React web app provides a live hand view, guided calibration and haptic controls in English, Telugu and Hindi. It connects to the paired glove through Bluetooth Classic and saves patient recordings to TiDB Cloud.

Patient recording is available on the web with an API URL. Enter the patient’s details and a report mail address before connecting the glove. Recording starts after connection and the profile saves. Use the same patient ID to compare visits. **Export CSV** downloads saved readings, and **Send to mail** sends that CSV with an animated SVG of each recording to the saved address when SMTP is configured. The API supports local MySQL and TiDB Cloud. [TiDB Cloud setup](docs/TIDB_CLOUD_GUIDE.md)

The live view shows a left hand with independent finger movement, a 4096 × 4096 skin material, refined geometry and studio lighting. Rendering follows the display resolution. [Mail setup and the existing database migration](docs/SETUP_GUIDE.md#export-a-patients-hand-readings)

Each saved patient recording has an **Export hand animation** button in **Progress → Patient history**. It saves a standalone, theme-matched SVG of that visit’s left-hand movements at recorded speed. The hand frames use the app’s bundled skinned GLB mesh, texture, camera and independent 130 ms eased finger motion; the SVG embeds them as animated WebP and needs no script or external asset. The hand scales as an image inside the infinitely scalable SVG wrapper. The wrapper follows the browser’s light or dark color preference. Open the file directly in a browser to play it. [SVG export](docs/SETUP_GUIDE.md#export-a-recordings-hand-animation)

## Start here

| Guide | What it covers |
|---|---|
| [Setup](docs/SETUP_GUIDE.md) | Set up MySQL, run Android or the web app, use a Jetson Nano, and review or export patient recordings |
| [TiDB Cloud](docs/TIDB_CLOUD_GUIDE.md) | Connect the API to the online database, move existing records and share access with the phone and website |
| [Hardware](docs/HARDWARE_GUIDE.md) | Pin map, sensor dividers, protected motor drivers and power supply |
| [Calibration](docs/CALIBRATION_GUIDE.md) | Open-hand and bent-hand captures, EEPROM recovery and sensor tuning |
| [Protocol](docs/PROTOCOL.md) | 3.0 sensor frames, commands, acknowledgements, haptic limits and legacy compatibility |
| [Data flow](docs/DATA_FLOW.md) | Firmware scheduling, Android and browser transports, recording and storage |
| [Bench and soak tests](docs/BENCH_TEST_GUIDE.md) | Acceptance tests for the assembled glove on Android and the web |

## Verification status

Validation covers React unit and browser tests, API tests against MySQL, and the web build plus Arduino firmware checks. Chrome was exercised at desktop and phone widths. The Android emulator verified hand movement, reduced motion and signal loss, plus CSV saving with patient recording enabled. These checks used simulated glove data. [GitHub Validation](https://github.com/phanikumar122/Smart-Hand-Rehabilitation/actions/runs/48371537538)

Physical Bluetooth pairing, sensor response, motor behavior and Jetson Nano setup still need bench verification. Electrical reliability and clinical suitability require separate qualification. [Bench and soak tests](docs/BENCH_TEST_GUIDE.md)

CSV export and email delivery are available on demand. Scheduled weekly report generation is pending. The required report regex or an accepted sample and the demo document with expected extraction output are still needed for acceptance testing. [Current export format](docs/SETUP_GUIDE.md#export-a-patients-hand-readings)

Animated SVG export has automated API, patient-isolation, eased timing, embedded-WebP and file-saving coverage. A website download and browser playback were verified with simulated readings.

Force-closing the app can leave a visit marked open in the database. Use **Disconnect Glove** and leave the app open while pending readings save. [Recording lifecycle](docs/DATA_FLOW.md#patient-capture-and-reanalysis)

Standard copyright restrictions apply.
