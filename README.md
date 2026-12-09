# Smart Glove App — Smart Hand Rehabilitation

Smart Glove App is the Android and web companion for an Arduino Nano rehabilitation glove. The glove reads five flex sensors and a grip sensor, drives five independent vibration motors, and displays its state on an SSD1306 OLED. The HC-05 or HC-06 module connects the glove through Bluetooth Classic.

The Flutter app provides a live hand view, guided calibration, haptic controls and patient history in English, Telugu and Hindi. After the glove connects, save the patient’s contact details and care contacts to start a MySQL recording. Disconnecting ends capture and writes a SQL snapshot of the saved readings. Look up the same patient ID to reanalyze older recordings or compare a repeat visit.

## Start here

| Guide | What it covers |
|---|---|
| [Setup](docs/SETUP_GUIDE.md) | Set up MySQL, run Android or the web app, pair the glove and review patient recordings |
| [Hardware](docs/HARDWARE_GUIDE.md) | Pin map, sensor dividers, protected motor drivers and power supply |
| [Calibration](docs/CALIBRATION_GUIDE.md) | Open-hand and bent-hand captures, EEPROM recovery and sensor tuning |
| [Protocol](docs/PROTOCOL.md) | 3.0 sensor frames, commands, acknowledgements, haptic limits and legacy compatibility |
| [Data flow](docs/DATA_FLOW.md) | Firmware scheduling, Android and browser transports, recording and storage |
| [Bench and soak tests](docs/BENCH_TEST_GUIDE.md) | Acceptance tests for the assembled glove on Android and the web |

## Verification status

The Android and web builds passed, and the Chrome connection and recording flow was exercised with simulated serial data. The physical browser connection still needs a bench test. Electrical reliability and clinical suitability require separate qualification.

Standard copyright restrictions apply.
