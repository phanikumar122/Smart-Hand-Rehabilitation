# Bench and long-duration qualification

Record the board and bootloader, sensor and divider parts, motor, driver and diode parts, regulator and battery ratings, firmware and app revisions, Bluetooth module, ambient temperature and measurement equipment. Record the phone and Android version or the desktop OS, browser version and Bluetooth adapter, depending on the client under test.

## Electrical bench sequence

1. Disable motor power. Inspect all five driver circuits, diode orientation, pulldowns, grounds, polarity and insulation for wiring faults. Measure logic and module supply rails and GPIO voltage levels.
2. Confirm motor-rated supply voltage/current capacity from datasheets and measured startup current. Verify default OFF at power-on/reset and during boot/upload.
3. Capture raw ADC noise and open/bent range per finger and unloaded/loaded FSR values. Exercise each channel alone to detect wiring swaps/crosstalk. Use USB diagnostics plus an instrumented ADC log or debugger for raw readings; the six-field production packet carries normalized movement/filtered grip only.
4. Test each motor individually using MANUAL and then all five together. Scope motor rail, Nano rail, switch node and HC-05 RX divider. Verify flyback behavior and no brownouts/resets. Measure driver/motor/regulator temperatures over repeated pulses within ratings.
5. Verify the OLED address and the Bluetooth data-mode link. Test with the OLED disconnected and with controlled I2C faults isolated to the bus. Sensor and control operation must continue.

## Functional and timing tests

Use the physical client under test and a logic analyzer or oscilloscope on D2/D3 and driver GPIO. Run the connection, freshness and recording checks on both Android and the browser if both are in scope. Measure acquisition timing with a debugger or temporary spare-pin sample marker. Check the marker against the pin map and remove it from the production build. USB diagnostics provide the skipped-sample count and display state. [Firmware scheduling and diagnostics](DATA_FLOW.md#scheduling-and-backpressure)

| Test | Required observation |
|---|---|
| Open/bent/save | Stable independent endpoints, both sensor directions where installed, correct finger order, valid status after save/reboot |
| Unstable capture/short span | Candidate rejected, previous valid calibration retained, app explains recovery |
| Corrupt EEPROM/interrupted save | Latest complete record or previous complete record selected; reset remains invalid after reboot |
| AUTO | Bend/grip hysteresis without chatter; motor output and bend text independent |
| MANUAL | Sensor changes cannot overwrite manual output requests |
| Repeated ON/mode/retry | Continuous motor ON limit cannot be extended by repeated commands |
| Timeout/rearm | GPIO turns off at limit plus measured loop latency; ON cannot resume until release/cooldown |
| Calibration phases | All motors OFF during capture, between captures, failure and saving |
| Calibration commit | With the prior calibration requesting AUTO output, confirm no stale GPIO pulse at save/reset readback; after save, the first new sample alone determines requests |
| All off priority | With a STATUS/ON response delayed or lost, confirm All off cancels old app retries, reports OFF only after its own ACK, and remains in MANUAL. Check the per-finger OFF control after a trip. |
| Link loss/app background/kill | Motor pulses remain bounded; MANUAL lease expires; app invalidates pending/confirmed state as appropriate |
| Split/malformed/burst RX | Strict errors/recovery without resets, starvation or unexpected motor activation |
| Full load | Sampling/transmission jitter and command retries remain within accepted limits with five motors/OLED active |
| Freshness | ACK/status-only traffic cannot keep stale sensor values visible or start a session |
| Recording interruption | Interrupt telemetry or invalidate calibration during a recording; check that the saved duration ends at the last accepted reading and recording does not auto-resume |
| Reconnect | Pending ON commands are not replayed; authoritative mode/calibration/output status replaces guesses |
| Patient intake | Confirm the intake form appears after Bluetooth connects. Verify no readings for the new connection before the profile is saved. For a repeat visit, load the saved details and confirm that the new recording appears under the same ID. Use a second ID to check that profiles and recordings stay separate. |
| Queued database writes | Interrupt the MySQL API during a capture. Keep the app open, reconnect the API, and verify the queued sequences are saved once under the original patient. After disconnect, inspect the local SQL snapshot. |

Start with engineering targets and record actual distributions, not just one successful interaction. Suggested initial bench targets: approximately 20 ms sampling with no skipped periods in steady nominal operation; sustained telemetry near 10 Hz outside control bursts; command ACK 95th percentile under 250 ms and no unexplained timeout in 1000 paced command transactions. These are qualification targets, not measured guarantees. Log max sample gap, lost/skipped frames, retry count, median/95th/max command latency, resets and temperature. If the existing SoftwareSerial link cannot meet the chosen limits, revise the UART/controller architecture rather than calling it deterministic hard real-time.

## Browser connection and storage checks

Use the physical HC-05 or HC-06 and the target desktop browser. [Browser setup and Windows pairing](SETUP_GUIDE.md#desktop-browser)

1. Verify the serial picker lists the paired glove. Connect, assign a test patient ID, and check that **Settings** reports firmware 3.0 and that **Live** updates when each sensor moves.
2. Run the **Freshness**, **Recording interruption** and **Reconnect** rows above with the browser tab open. Reconnect through the picker after interrupting the link.
3. Disconnect the glove and open **Progress → Patient history**. Load the test ID and reanalyze the saved recording. Reopen the browser and repeat to check the database history. Perform another recording under the same ID and verify the previous recording appears in the comparison.

## Long-duration soak

Run at least 24 hours as an initial engineering trial, then 72 hours under the intended use conditions if temperatures/duty limits permit. Exercise sensor traffic and paced commands continuously, with controlled motor pulses respecting ratings, repeated reconnects, app background/resume, low-battery/regulator transitions and OLED faults. Do not leave a powered wearable on a person for the soak test.

Record the flash and static SRAM figures from the selected Nano build. Measure minimum stack headroom on AVR with high-water instrumentation. Stress maximum-length malformed input, response queues, five simultaneous trips, calibration and EEPROM saving. Record SRAM margin, resets, skipped samples, radio errors, unacknowledged commands, rail voltages and temperatures throughout. Keep endurance test writes paced. Normal operation writes EEPROM on explicit save and reset.

Acceptance requires no unexplained reset, unexpected energization, progressive memory deterioration or unbounded queue growth, and recorded timing/noise/temperature limits appropriate to the verified hardware. Any failure needs a reproducible log and a regression test where feasible.

## Professional review and known limits

Qualify electrical, thermal and battery behavior and assess clinical suitability separately before supervised use. Sensor mounting, user motion, hysteresis and supply variation affect normalized movement values. Clinical joint angles, pressure and force require separate measurements against independent references. Medical certification requires its own evaluation.

The current firmware relies on cooperative checks while the loop is running. Measure the driver outputs during an induced CPU lockup and during reset to characterize the electrical OFF behavior independently of firmware timing.
