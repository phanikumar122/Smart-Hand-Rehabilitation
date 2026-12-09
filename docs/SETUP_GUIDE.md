# Smart Glove App setup guide

Use this guide to run the app on Android or in a desktop browser, upload the firmware, and pair the glove.

## Install the development tools

- Install Git and Flutter 3.50.1 with Dart 3.14.0, the versions used by the Validation workflow. Add `flutter/bin` to your `PATH`.
- For Android, install Android Studio, Android SDK Platform Tools and JDK 17. Add the Android platform-tools directory to your `PATH`. Use a physical phone running Android API 24 or newer.
- For the web connection, use desktop Chrome 117 or later, or desktop Edge with Web Serial support.
- For patient recording, install Node.js 22.9 or later and MySQL 8.0.16 or later on the workstation that runs the API.
- For the firmware, install Arduino IDE or Arduino CLI. Use a Classic Nano with an ATmega328P and exposed A6/A7 inputs.

Check Flutter and, for Android builds, accept the SDK licenses.

```bash
flutter doctor -v
flutter doctor --android-licenses
```

## Prepare the project

```bash
git clone https://github.com/phanikumar122/Smart-Hand-Rehabilitation.git
cd Smart-Hand-Rehabilitation
flutter pub get --enforce-lockfile
```

Run the commands below from the repository root.

## Set up MySQL

Start MySQL and open the MySQL client as an administrator from the repository root. Apply the schema and create the API user. Replace the example password with your own.

```sql
SOURCE database/schema.sql;
CREATE USER 'smart_glove_app'@'127.0.0.1' IDENTIFIED BY 'YOUR_DATABASE_PASSWORD';
GRANT SELECT, INSERT, UPDATE ON smart_glove.* TO 'smart_glove_app'@'127.0.0.1';
```

On an existing installation, rerun `SOURCE database/schema.sql;` with the administrator account before restarting the API. This adds the intake tables to the database alongside existing recordings.

Copy `server/.env.example` to `server/.env`. Set `MYSQL_PASSWORD` and the port of your MySQL instance. For a TLS connection, set `MYSQL_TLS_CA` to the CA certificate file for that instance.

```bash
npm --prefix server ci
npm --prefix server start
```

The API listens on the workstation at `http://127.0.0.1:8420`. Open `/api/health` on that address to verify the schema and connection. MySQL credentials are read by the API.

The initialized Windows instance in `database/.local/data` uses port 3307. To restart that instance, run this in a separate terminal from the repository root.

```powershell
$gloveDataDir = (Resolve-Path 'database/.local/data').Path
mysqld --no-defaults "--datadir=$gloveDataDir" --port=3307 --bind-address=127.0.0.1 --mysqlx=OFF --console
```

## Run on Android

1. On the phone, open **Settings → About phone** and tap **Build number** seven times.
2. In **Developer options**, turn on **USB debugging**.
3. Connect a USB data cable. Select **File transfer** if prompted, then unlock the phone and accept the debugging request.
4. With the API running, list targets, forward the API port over USB, and start the app. Replace `ABC123` with the phone’s device ID. Keep USB connected while recording.

```bash
flutter devices
adb -s ABC123 reverse tcp:8420 tcp:8420
flutter run -d ABC123
```

During `flutter run`, enter `r` to hot reload, `R` to restart, or `q` to quit.

### Build and install a debug APK

```bash
flutter build apk --debug
adb install -r build/app/outputs/flutter-apk/app-debug.apk
```

To install manually, copy `build/app/outputs/flutter-apk/app-debug.apk` to the phone’s Downloads folder, open it in Files, allow installation from that source if prompted, then open **Smart Glove App**.

## Run in a browser

Build the web app. The running API serves `build/web` at `http://127.0.0.1:8420/`.

```bash
flutter build web --no-web-resources-cdn
```

For Flutter hot reload, start the app at the development origin in `server/.env` and point it to the same running API.

```bash
flutter run -d chrome --web-hostname localhost --web-port 8421 --dart-define=SMART_GLOVE_API_URL=http://127.0.0.1:8420
```

Web Serial requires HTTPS or a loopback address for development. [Chrome’s Web Serial documentation](https://developer.chrome.com/blog/serial-over-bluetooth)

## Upload the glove firmware

Open the complete `arduino/smart_glove` sketch folder. It contains `smart_glove.ino`, `glove_core.h` and `text_oled.h`. Use Arduino AVR core **1.8.6**. The sketch uses the core’s EEPROM, SoftwareSerial and Wire libraries. Follow the wiring and first power-on checks in the [hardware guide](HARDWARE_GUIDE.md).

In Arduino IDE, choose **Arduino Nano**, select the processor option that matches the installed bootloader, and choose the actual board port. Disable motor power for the first upload and electrical check.

With Arduino CLI, compile for the standard ATmega328P bootloader. Replace `COM5` in the upload command with the port listed for your Nano.

```powershell
arduino-cli core update-index
arduino-cli core install arduino:avr@1.8.6
arduino-cli board list
arduino-cli compile --fqbn arduino:avr:nano:cpu=atmega328 --warnings all arduino/smart_glove
arduino-cli upload --fqbn arduino:avr:nano:cpu=atmega328 --port COM5 arduino/smart_glove
```

For a board with the old bootloader, select **ATmega328P (Old Bootloader)** in Arduino IDE or use `arduino:avr:nano:cpu=atmega328old` in both CLI commands. If you upload from WSL, attach the USB device to WSL and use the serial device reported there. Windows Arduino IDE or CLI can use the Windows COM port directly.

## Pair and connect the glove

Power on the glove and release any active connection from the other client before switching between Android and the browser. Pair the HC-05 or HC-06 in the operating system’s Bluetooth settings. If asked for a PIN, enter the module’s configured PIN. Common factory defaults are `1234` and `0000`.

### Android

Open **Smart Glove App** and grant Bluetooth or Nearby devices permission. Select the paired device, or use **Scan** or **Refresh paired devices**, then tap **Connect**. Scanning on Android 11 and earlier can require Location permission and Location services.

### Desktop browser

Open **Today** or the connection section in **Settings**. Click **Choose a glove**, select the paired module in Chrome or Edge’s serial picker, and click **Connect**. Repeat **Choose a glove** to reconnect after a dropped link.

#### No compatible devices found on Windows

1. Close the browser’s picker. In **Settings → Bluetooth & devices → Add device → Bluetooth**, look for the powered HC-05, HC-06, or the name configured on your module.
2. If it stays missing on Windows 11, go to **Bluetooth & devices → Devices → Bluetooth devices discovery**, select **Advanced**, and search again.
3. Once Windows lists the glove as paired, reopen **Choose a glove**. If the picker remains empty, check whether the module exposes the standard Bluetooth Classic Serial Port Profile (`0x1101`). The app filters the picker to that profile.

### Assign the patient and start recording

1. After connecting, enter the patient ID, full name, phone number, area, city and state. Add the helping family member’s name and phone, the physiotherapist’s name and phone, and the name of the previous supervising doctor when available. Changing the patient ID clears the details on the form. Use the exact ID and capitalization on repeat visits. Select **Load saved details** to review or update that patient’s profile.
2. Select **Save and start recording**. MySQL saves the profile in `patient_profiles` and opens the recording in the same transaction. Complete first-use calibration to include movement averages in reanalysis. [First-use calibration](CALIBRATION_GUIDE.md#first-use)
3. Use **Disconnect Glove** in Settings to finish, or disconnect the module. Capture stops when the link ends. Keep the app open while it saves any readings already received. To change patients, reconnect and complete intake for the next ID.

For older firmware, the conditions for **Use legacy firmware** are in the [protocol guide](PROTOCOL.md#timing-limitations-and-legacy-use).

### Reanalyze a patient

Open **Progress → Patient history**, or use **Patient history** on the Android connection screen. When a patient is connected, the list opens for that ID. When disconnected, enter the ID and select **Load recordings**. Select **Reanalyze** on a recording to recompute its results and compare it with the patient’s previous completed recording. Reconnecting under the same ID starts a separate recording.

The **Session** tab can time an exercise within a patient recording. Starting or stopping that timer leaves the automatic patient capture running until disconnect. Previously saved local exercise summaries are available under **Settings → Earlier local sessions**.

### Export a patient’s hand readings

In **Patient history**, load the patient ID and select **Export file**. The patient’s CSV includes all readings saved at the time of export, ordered by recording and sample sequence. It contains the patient and recording IDs, UTC timestamps, five finger values, grip in ADC counts, and a calibration flag. Names and contact details stay in MySQL.

The browser downloads the CSV. On Android, choose where to save the file.

### SQL files

`database/schema.sql` initializes the tables. When a recording with readings finishes, the API writes a restorable snapshot at `database/exports/<recording-id>.sql` containing the patient ID, recording and captured glove rows. Snapshots are stored locally and ignored by Git.

Apply a snapshot to a newly initialized database with the MySQL client and its `SOURCE` command. Patient names and contact details are stored in MySQL. For a full backup including profiles and timed exercise summaries, run `mysqldump` with the project database and `--single-transaction --no-tablespaces --result-file=database/exports/smart_glove.sql`.

## Development checks

```bash
dart format --output=none --set-exit-if-changed lib test
dart analyze --fatal-infos lib test
flutter test --no-pub
```

Run `npm --prefix server test` for the API tests. To include the MySQL integration test, create an isolated `smart_glove_test` schema using the table definitions in `database/schema.sql` and configure its credentials in `server/.env.test`.

For host firmware tests, install Python 3 and a GNU-compatible C++ compiler.

```bash
python3 arduino/tests/run_tests.py
```

On Windows with Python and g++ installed in the Ubuntu WSL distribution, run from the repository root.

```powershell
wsl -d Ubuntu -- python3 arduino/tests/run_tests.py
```

On pushes and pull requests, the Validation workflow runs these checks, verifies generated localizations, builds the debug APK and web site, compiles both Nano bootloader variants, and checks firmware UART acknowledgements in an AVR simulator. For physical acceptance, use the [bench and soak procedure](BENCH_TEST_GUIDE.md).

## Prepare an Android release

1. Choose a permanent application ID and set the version in `pubspec.yaml`.
2. Create a private upload keystore outside the repository. Use the existing key when updating an app that already uses it.
3. Add the signing configuration to the ignored `android/key.properties` file.

   ```properties
   storeFile=C:/private-signing/smart-glove-upload.jks
   storePassword=YOUR_KEYSTORE_PASSWORD
   keyAlias=YOUR_UPLOAD_KEY_ALIAS
   keyPassword=YOUR_KEY_PASSWORD
   ```

   Supply your actual private credentials. Resolve `storeFile` from the `android` directory or use an absolute path. Keep signing files, credentials and local SDK paths outside version control.

4. Build the signed bundle. Release builds require a complete signing configuration.

   ```bash
   flutter build appbundle --release
   ```

## Android troubleshooting

| Symptom | What to check |
|---|---|
| Phone missing from `adb devices` | Try a USB data cable and another port, then restart ADB with `adb kill-server` and `adb start-server`. On Windows, install the manufacturer’s USB driver if needed. |
| ADB lists the phone as `unauthorized` | Unlock the phone and accept the debugging prompt. |
| Gradle or SDK path error | Check `flutter doctor -v`. Flutter generates the ignored `android/local.properties` using the SDK paths on the current machine. |
| APK installation blocked | Check the phone meets the minimum API level and that Files can install the APK. An in-place update requires the same signing key as the installed app. Uninstalling the app clears its saved sessions. |
| Bluetooth permission denied | Enable Nearby devices under **Settings → Apps → Smart Glove App → Permissions**, then reopen the app. |
