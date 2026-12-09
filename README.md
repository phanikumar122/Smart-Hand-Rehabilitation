# Smart Glove App — Smart Hand Rehabilitation

Smart Glove App is the Android and web companion for an Arduino Nano rehabilitation glove. The glove reads five flex sensors and a grip sensor, drives five independent vibration motors, and displays its state on an SSD1306 OLED. The HC-05 or HC-06 module connects the glove through Bluetooth Classic.

The Flutter app provides a live hand view, guided calibration, haptic controls, session recording and progress history in English, Telugu and Hindi. Session summaries stay on the Android device or in the browser where they were recorded.

## Start here

| Guide | What it covers |
|---|---|
| [Setup](docs/SETUP_GUIDE.md) | Run on Android or the web, pair the glove, troubleshoot the Windows serial picker, and upload the Nano firmware |
| [Hardware](docs/HARDWARE_GUIDE.md) | Pin map, sensor dividers, protected motor drivers and power supply |
| [Calibration](docs/CALIBRATION_GUIDE.md) | Open-hand and bent-hand captures, EEPROM recovery and sensor tuning |
| [Protocol](docs/PROTOCOL.md) | 3.0 sensor frames, commands, acknowledgements, haptic limits and legacy compatibility |
| [Data flow](docs/DATA_FLOW.md) | Firmware scheduling, Android and browser transports, recording and storage |
| [Bench and soak tests](docs/BENCH_TEST_GUIDE.md) | Acceptance tests for the assembled glove on Android and the web |

## Verification status

The Android and web builds passed, and the Chrome connection and recording flow was exercised with simulated serial data. The physical browser connection still needs a bench test. Electrical reliability and clinical suitability require separate qualification.

Standard copyright restrictions apply.
