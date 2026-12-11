# Glove calibration and tuning

Begin calibration after the motor drivers and power supplies pass the [electrical bench checks](BENCH_TEST_GUIDE.md#electrical-bench-sequence).

## First use

1. Fit the glove and route wires with strain relief. Verify each channel responds to its intended finger and unloaded grip is stable.
2. Connect the glove from Android or the web. If the app opens patient intake, complete it and use a test patient ID for bench work. Open **Settings → Glove calibration** and confirm that the firmware reports `3.0`. Stop any active timed exercise before starting a capture. When patient recording is enabled, it continues during calibration and uses only calibrated samples for movement reanalysis.
3. Hold a comfortable open hand with no pressure on the FSR. Tap **Capture open hand** and hold still until completion, approximately 1.3 seconds.
4. Bend each finger through a comfortable intended exercise range. Do not force a fully closed hand. Tap **Capture bent hand** and hold still until completion.
5. Tap **Save calibration**. Wait for the app to confirm the save and show valid firmware status in `IDLE`. A fresh sensor sample allows the next timed exercise to begin.
6. Move each finger independently, check open near 0 and calibrated bend near 90, then verify grip response.

**Cancel calibration** discards the candidate in memory and restores the previous active calibration. **Reset calibration** commits an invalid record and requires a new open-hand and bent-hand capture followed by a save. At startup the glove loads saved calibration or starts uncalibrated.

## Capture validation

Each capture collects 64 raw samples per channel (`calibrationSamples`, with a compile-time range of 50–100). It removes one minimum and one maximum and averages the remaining values. The difference between the second-lowest and second-highest readings must be at most 25 ADC counts (`stableSpread`). The open capture includes the unloaded FSR. Bent capture checks the five flex channels.

Each flex endpoint falls within `0..1023`. The absolute open-to-bent span must be at least 30 ADC counts (`minimumFlexSpan`). Both increasing and decreasing sensor directions work. If the bent span is too short, the open candidate is retained so the bent capture can be retried. After an unstable capture, restart at open capture or cancel. A calibration candidate becomes active after a successful commit.

Mapping per finger is signed `(filtered - open) * 90 / (closed - open)`, constrained to `0..90`. A value of 90 represents the calibrated end of the user's comfortable range. Recalibrate after changing sensor position, glove fit, dividers, user or supply characteristics. EEPROM stores one active glove calibration shared by users of that glove.

## Persistence

EEPROM uses two 34-byte records at addresses 0 and 34: magic `A5 4E`, version 1, validity byte, 16-bit sequence, five open endpoints, five bent endpoints, grip baseline/ON/OFF deltas, CRC-16/CCITT-FALSE (initial FFFF, polynomial 1021), all multibyte values little endian. CRC covers bytes 0–31.

The firmware invalidates the alternate slot before writing its body. It writes the first magic byte last, then reads back the record before sending the save or reset ACK. Each scheduled pass writes at most one byte with `EEPROM.update` when EEPROM is ready. Reset writes a newer record marked invalid so the glove stays uncalibrated after reboot. On startup, the firmware chooses the newest complete record that passes validation. If neither slot passes, it uses uncalibrated defaults. The host test covers interrupted writes. Physical power-interruption testing is still pending. [Bench tests](BENCH_TEST_GUIDE.md#functional-and-timing-tests)

## Tuning defaults

The integer EMA initializes each channel from its first sample. At the nominal 50 Hz rate (`GloveCore::sampleInterval`), EMA 1/8 (`filterDivisor = 8`) has an approximately 150 ms time constant and 450 ms 95% step-settling time. Measure unloaded noise and loaded step response before adjusting the filter.

Choose a grip ON threshold above OFF and verify that both deltas are reachable above the installed baseline. Tune haptics with controlled pulses on the bench and verify current and temperature. See the [haptic defaults and rearm rules](PROTOCOL.md#haptic-state-and-safety).

## Troubleshooting

- For `UNSTABLE`, hold still and check wiring, grounding, supply stability, motor noise and sensor mounting before changing the stability threshold.
- For `INVALID_SPAN`, check the affected channel and mounting. Use the intended comfortable range and verify the divider selection.
- For `EEPROM`, keep power stable, wait for the save attempt to finish, then check readback and reboot behavior before retrying.
- If firmware status is unavailable, check the module's data-mode baud, wiring and firmware version, then reconnect.
- For `REARM_REQUIRED`, release the existing request and follow the [rearm rules](PROTOCOL.md#haptic-state-and-safety).
