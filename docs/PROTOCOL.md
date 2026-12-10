# Smart Glove App 3.0 protocol

The Android and web clients use the same Bluetooth Classic SPP protocol. The HC-05 or HC-06 UART uses 9600 baud, 8N1. Pair only the intended glove. The local link has no application authentication, end-to-end checksum or delivery guarantee. Firmware reads commands on the Bluetooth UART and sends USB diagnostics on the board's hardware UART.

## Sensor frames

```text
thumb,index,middle,ring,pinky,grip\n
12,28,40,33,18,642\n
```

Each frame has six unsigned decimal integers. The five finger fields are normalized movement values `0..90` from independent two-point calibration. Grip is the **filtered ADC** count, `0..1023`, matching earlier stored maximum-grip values. The firmware uses the baseline-corrected grip delta for haptics and shows it separately on the OLED.

The nominal transmission rate is 10 Hz. The firmware gives control replies priority and skips telemetry under load. Sampling continues during calibration, saving and transmission. Invalid calibration produces zero finger movement values and disables automatic haptics.

Frames end with LF. The app also accepts CRLF and assembles complete lines across transport chunks. It bounds its line buffer at 2048 bytes and drops damaged or oversized lines through the next LF.

## Commands

Case-sensitive, no spaces or newline inside commands. Firmware accepts at most 31 characters between markers. A partial command times out after 250 ms without another byte. Bytes outside markers are ignored; a new `<` restarts capture and reports malformed input. Oversized/nonprintable input is rejected through `>`; subsequent commands can recover.

| Payload | Effect |
|---|---|
| `VIB:ALL,0` / `VIB:ALL,1` | All motor requests off/on; selects MANUAL |
| `VIB:1,0` through `VIB:5,1` | One finger request, exact target `1..5`, exact state `0` or `1`; selects MANUAL |
| `MODE:AUTO` | Clear manual requests and use automatic requests |
| `MODE:MANUAL` | Clear manual requests; enter manual with all requested off |
| `CAL:OPEN` | Start open-hand and unloaded-grip capture |
| `CAL:CLOSED` | Capture bent values after successful open capture |
| `CAL:SAVE` | Validate and journal candidate calibration; acknowledge after write/readback |
| `CAL:RESET` | Journal an invalid/default record; all motors off; recalibration required |
| `CAL:CANCEL` | Discard candidate and return to previous active calibration; not accepted during EEPROM save |
| `STATUS` / `CAL:STATUS` / `PING` | Report firmware state and refresh manual-control lease |

Finger order: `1` thumb, `2` index, `3` middle, `4` ring, `5` pinky. ON commands are rejected while any targeted motor needs safety rearming. `VIB:ALL,0` works in all calibration phases: it clears requests and selects MANUAL. During a save it does not displace the in-progress save from the replay cache; other commands remain busy except retries of the same sequenced save.

Legacy syntax remains accepted:

```text
<VIB:ALL,1>
<VIB:3,0>
<MODE:AUTO>
<CAL:OPEN>
```

New app syntax adds a request ID:

```text
<Q:42:VIB:3,1>
<Q:43:STATUS>
```

IDs are decimal `1..65535`, at most five digits. App uses increasing IDs, retaining its counter across reconnects. ID `0` in responses means unsequenced/legacy or framing/link errors. Only **one sequenced command may be outstanding**. Firmware caches the most recent ID, payload and response. Retrying that ID/payload does not restart a motor timer, calibration, or EEPROM write. Reusing that ID for a different payload returns `ID_REUSE`. This is not a multi-command replay cache or exactly-once delivery across power loss. Repeated STATUS reports current state; repeated motor/mode ACKs update their effective output mask.

The app makes up to three attempts with the same ID. It starts each 850 ms response timer after the transport write and flush. Retries add offsets of 38 and 51 ms and can wait up to 130 ms for a receive window after the next complete sensor frame. The expected time to report failure is about 2.6–3.1 seconds plus transport time, with a one-second write and flush deadline per attempt.

A stalled write fails the command and closes the link so queued writes cannot carry forward. A timeout leaves delivery and output **unknown**. Disconnect cancels pending commands, and the next connection requests fresh status.

**All off** supersedes the previous ACK wait and retries. It sends after any write already in progress and needs its own ACK. Bytes already sent may still reach the glove. Use a physical power cutoff when an immediate stop is required.

## Responses

All responses are comma-separated ASCII lines terminated by LF. `mask` reports firmware GPIO output as an integer `0..31`. Bit 0 is the thumb and bit 4 is the pinky. Verify actual motor motion on the bench.

```text
ACK,id,VIB,target,state,mask
ACK,id,MODE,AUTO|MANUAL,mask
ACK,id,CAL,OPEN|CLOSED,STARTED
ACK,id,CAL,SAVED|RESET|CANCELLED
ACK,id,STATUS,3.0,AUTO|MANUAL,valid,phase,saved,mask
ERR,id,topic,reason
```

`valid` and `saved` are `0` or `1`. The first describes active calibration and the second reports its valid saved state. During a new capture, the previous calibration can still be active and saved while the candidate is incomplete. The `phase` field is one of `IDLE`, `OPEN`, `CLOSED`, `OPEN_READY`, `READY`, `SAVING` or `FAILED`.

With 3.0 firmware, the app requires confirmed valid calibration in `IDLE` and a fresh sample to start a timed exercise. The assigned patient’s visit can capture valid sensor frames in other phases, and the app marks which samples it can use for movement statistics. [Patient capture and reanalysis](DATA_FLOW.md#patient-capture-and-reanalysis)

Known error topics/reasons:

| Topic | Reasons |
|---|---|
| CMD | `UNKNOWN`, `BAD_ID`, `ID_REUSE`, `BUSY`, `MALFORMED`, `OVERSIZED`, `INCOMPLETE` |
| VIB | `BAD_TARGET`, `BAD_STATE`, `CALIBRATING`, `REARM_REQUIRED` |
| CAL | `BUSY`, `OPEN_REQUIRED`, `INVALID_SPAN`, `EEPROM` |
| LINK | `RX_OVERFLOW`, `TX_OVERFLOW` (ID 0) |

```text
EVT,VIB,finger,TIMEOUT,mask
EVT,OUTPUT,mask
EVT,LINK,LEASE_EXPIRED,0
EVT,CAL,OPEN|CLOSED,DONE|UNSTABLE
EVT,CAL,CLOSED,INVALID_SPAN
```

The capture ACK confirms that sampling started. An EVT reports the result, and a delayed start ACK leaves a completed phase intact. Periodic STATUS recovers the phase if an event is missed. Save and reset ACKs confirm EEPROM readback. AUTO and telemetry wait for a new sample under the committed calibration. A motor ACK reports the effective output after applying the request. Later timeout or output events and STATUS update that mask. The firmware groups output changes at the telemetry interval and queues one pending timeout event per finger.

## Haptic state and safety

```mermaid
stateDiagram-v2
    [*] --> AUTO: motors off; load calibration
    AUTO --> MANUAL: MODE:MANUAL or valid VIB command
    MANUAL --> AUTO: MODE:AUTO
    MANUAL --> MANUAL: VIB changes manual requests
```

| Setting | Default | Firmware field |
|---|---:|---|
| Finger bend ON / OFF | 40 / 15 normalized movement | `bendOn`, `bendOff` |
| Grip ON / OFF | 80 / 40 ADC counts above baseline | `gripOn`, `gripOff` in defaults and EEPROM |
| Maximum continuous motor ON | 1000 ms | `motorLimit` |
| Rearm cooldown | 2000 ms | `cooldown` |
| MANUAL lease | 3000 ms | `leaseLimit` |

In AUTO, a finger requests ON at or above the ON threshold and OFF at or below the OFF threshold. It retains the previous request between those values. Grip uses the same hysteresis and requests all five motors while active. AUTO runs on the glove without an app connection.

Firmware initializes the motor pins OFF before starting peripherals and inhibits effective output throughout calibration. A motor that reaches the continuous ON limit trips. To rearm, release the request and let the cooldown elapse from the trip. In AUTO, bring the relevant bend or grip down to its OFF threshold. In MANUAL, send OFF and wait before sending ON again. Mode switches and repeated commands leave the existing limit and trip in effect. Measure the enforcement delay caused by loop and interrupt work on the assembled glove.

Accepted VIB, mode, status and ping commands refresh the MANUAL lease. When the lease expires, firmware clears manual requests, reports expiry, and requires a fresh request to resume.

## Timing limitations and legacy use

SoftwareSerial is half-duplex. A byte takes about 1.04 ms at 9600 baud, and the longest sensor line is 20 bytes including LF. Firmware transmits one byte per loop and pauses while receiving a marked command. A collision can still occur on the first command byte. Measure actual jitter, retries and frame loss using the [bench guide](BENCH_TEST_GUIDE.md).

An older app can read the current sensor frames and send the original VIB commands. Confirmation and guided calibration require the upgraded app. With older firmware, the upgraded app displays live readings and collects valid frames for an assigned patient. **Settings → Use legacy firmware** enables timed exercises and original VIB commands. The switch is available until the app confirms protocol 3.0 for the connection. In legacy mode the app sends the original VIB bytes, leaves output unconfirmed and relies on the older firmware’s motor safeguards. It stores the readings as uncalibrated for patient reanalysis. Each connection starts with legacy mode off.
