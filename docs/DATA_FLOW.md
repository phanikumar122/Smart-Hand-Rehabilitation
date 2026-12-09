# Data flow and runtime state

## Firmware boundary

`smart_glove.ino` owns actual ADC, GPIO, SoftwareSerial, Wire, EEPROM and USB diagnostic operations. `glove_core.h` owns bounded framing, complete command validation, filtering, signed movement mapping, calibration, automatic/manual requests, effective outputs, timers and record encoding. It has no Arduino dependency or heap allocation and is executed directly in host tests. `text_oled.h` streams text to the SSD1306 in 16-column slices, retaining only one 22-byte text row and a cached display snapshot.

```text
Six-channel ADC acquisition
    -> independently initialized integer EMA
    -> one SensorFrame: raw, filtered, movement, grip ADC, grip delta
        -> automatic haptic requests -> mode/safety arbitration -> GPIO writer
        -> CSV serialization / Bluetooth and USB diagnostics
        -> snapshot used by all eight OLED text rows
```

Acquisition is the only ADC reader. The Bluetooth, OLED and haptic functions all consume the cached frame. The slower display refresh can show a snapshot from an earlier acquisition than the latest transmitted frame.

## Scheduling and backpressure

| Work | Schedule |
|---|---|
| Sample/filter/map/haptics | Every 20 ms nominal, phase retained by unsigned subtraction |
| Bluetooth commands | Every loop, at most 16 buffered bytes per receive pass |
| Haptic safety/GPIO | Before/after loop work and after processing commands/samples |
| Sensor telemetry | Every 100 ms nominal, skipped when control traffic or saving occupies TX |
| OLED snapshot | Every 250 ms nominal, transfer one slice during idle windows |
| EEPROM | At most one update per 5 ms pass, only when hardware ready |
| USB diagnostics | Every 10 s on the hardware UART at 115200 baud |

The scheduler counts skipped acquisitions and resumes on the nominal schedule. It uses elapsed-time checks with unsigned subtraction to handle timer rollover. The USB record `DIAG,MISSED,count,OLED,0|1` reports skipped sample periods and OLED availability. A value of `0` means display work is disabled.

Three fixed 64-byte outgoing slots bound response memory. Excess responses are dropped on overflow, and the firmware emits a LINK error when a slot becomes available. Motor timeout events are coalesced by finger outside the FIFO and emitted with the latest output mask.

The OLED uses AVR Wire's 2500 µs timeout. A failed initialization or transfer disables display updates while sensor acquisition and control continue. The OLED RX indicator tracks recently received serial bytes.

## Memory and persistence

Firmware uses fixed arrays and fixed-width arithmetic. Protocol formats, long responses and OLED glyphs and initialization data are stored in AVR flash. USB debug strings use `F()`.

Calibration saves use a two-slot EEPROM journal. For the record layout and recovery rules, see [calibration persistence](CALIBRATION_GUIDE.md#persistence).

## App connection and protocol lifecycle

`GloveConnection` gives both clients the same byte-stream and write interface.

| Client | Transport and lifecycle |
|---|---|
| Android | The app starts at the connection screen and uses `flutter_classic_bluetooth`. With **Auto Reconnect** enabled, the provider retries a dropped link up to three times, two seconds apart. |
| Web | The dashboard opens immediately. Web Serial reads and writes through the browser-selected RFCOMM port. Each connection starts with a user gesture. |

`GloveDataProvider` assembles lines from incoming chunks and routes sensor rows and control responses separately. It sends `STATUS` on connection and polls once per second while the command slot is idle. A pending command is confirmed by an ACK that matches its request ID and expected fields. The haptic panel distinguishes requested output from firmware-reported output and announces safety messages through accessible live regions.

An unavailable initial `STATUS` leaves sensor display available. Upgraded recording and haptic controls require confirmed firmware state. For retries, write deadlines, acknowledgements and legacy operation, see the [protocol guide](PROTOCOL.md).

## Patient capture and reanalysis

- Each successful Bluetooth connection opens patient intake. MySQL saves the profile and creates the recording together. Returning patients use the existing ID and profile revision so stale forms cannot overwrite newer details. The app keeps processing firmware control replies during intake and discards sensor frames received before the transaction is confirmed, including partial lines that started earlier.
- The assigned patient ID and recording ID travel together with each upload. The app sends validated frames in order with a stable sequence number. MySQL checks ownership and accepts identical retries without adding duplicates.
- Link loss, manual disconnect and provider disposal stop intake and release the patient assignment. The buffer retains readings under their original recording ID until acknowledged. The API closes the recording after its queued rows and writes the SQL snapshot. During an outage, the app retries while it is open. A full buffer triggers disconnect to protect queued readings.
- Reanalysis uses the stored raw readings for grip statistics and elapsed sample time. Movement averages use only frames received with confirmed valid calibration. Comparison looks up the previous completed recording for the same exact patient ID.

## Live data and timed exercises

- A valid sensor frame is fresh for 1.5 seconds. The watchdog checks freshness every 500 ms. Control traffic leaves sensor freshness, history and session metrics unchanged.
- Recent readings are exposed as a read-only view of up to 3,000 readings from the last five minutes. Disconnect clears the live signal, recent readings and partial frame buffer.
- With 3.0 firmware, starting a session requires a fresh sample received after valid IDLE calibration was confirmed. A session can start once any previous recording and save have finished. Stale telemetry, invalid or unknown calibration, or a disconnect ends recording at the last accepted reading. The user starts a new recording after recovery.
- The provider owns recording timers across navigation. Only readings received during the session contribute. Maximum grip is the highest filtered ADC reading. Average movement is the integer mean across all five fingers and all accepted readings. A session with zero readings is discarded.

New timed exercise summaries are stored in MySQL under the original recording, including when a disconnect ends an exercise. A summary contains the ID, start time, duration in whole seconds, maximum grip, average movement and reading count. **Earlier local sessions** uses `StorageService` to display prior summaries already in SharedPreferences. Those summaries have no patient ID and stay separate from patient history.

## Automated coverage

Host firmware tests exercise the real core and sketch with doubles for electrical and runtime boundaries. AddressSanitizer and UndefinedBehaviorSanitizer cover the exercised memory and arithmetic paths. Tests include malformed traffic, timer rollover, GPIO mapping, OLED failure and interrupted EEPROM saves.

Flutter tests cover interleaved frames, request matching, command timeouts, calibration and freshness gates, recording, storage and large-text layouts. Run them using the [development checks](SETUP_GUIDE.md#development-checks).
