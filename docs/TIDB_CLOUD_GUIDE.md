# Set up TiDB Cloud for Smart Glove

TiDB Cloud stores the patient records. A Windows PC runs the Smart Glove API and serves the website. The website and Android app reach the same API over private HTTPS. The database credentials stay on the PC.

## 1. Prepare the Windows PC

Install Node.js 22.9 or later, Flutter, and the MySQL 8 command-line client. For a transfer from local MySQL, make sure `mysqldump` is also available. Follow the Android SDK setup if you plan to build an APK. [Development tools](SETUP_GUIDE.md#install-the-development-tools) · [MySQL on Windows](https://docs.oracle.com/cd/E17952_01/mysql-8.0-en/windows-installation.html)

**PowerShell.** Open a window on the PC that will run the API. Go to the project folder. If you cloned it elsewhere, use that path.

```powershell
Set-Location 'C:\Users\ryoku\Documents\projects\Smart-Hand-Rehabilitation'
Test-Path -LiteralPath 'database/schema.sql'
node --version
npm --version
flutter --version
mysql --version
```

`Test-Path` should print `True` and each program should print its version. If a command is missing, add the program's installation directory to `PATH` and reopen PowerShell. Keep this window for the database commands in steps 3 and 4, which reuse its variables.

## 2. Create the TiDB Cloud instance

1. **TiDB Cloud console.** Sign in and open **My TiDB → Create Resource**. Choose **Starter**, select **MySQL Compatible**, and name the instance `smart-glove` or use a name of your choice. Pick a cloud region close to the API PC and create the instance. If you already have a MySQL-compatible Starter instance, open it from **My TiDB**. [TiDB Cloud console](https://tidbcloud.com/) · [Create a Starter instance](https://docs.pingcap.com/tidbcloud/create-tidb-cluster-serverless/)
2. Open the instance and click **Connect**. Set **Connection Type** to **Public**. Select **main** if the **Branch** menu is shown. Choose the MySQL command-line instructions and Windows if there is an OS selector. If this is the first connection, click **Generate Password** and save the root password securely. The console shows it once. [Connect via a public endpoint](https://docs.pingcap.com/tidbcloud/connect-via-standard-connection-serverless/)
3. Copy the **host**, **port**, and **full root username** from the connection command. Use the host as shown, without a scheme or path. The port is usually `4000`. The root username ends in `.root`. The text before that suffix is your instance's username prefix.
4. **On the API PC**, open **Settings → Networking** in the instance. Under **Authorized Networks**, click **Add Current IP** and confirm the rule. On a new instance dedicated to Smart Glove, remove the default `Allow_all_public_connections` rule after confirming the PC's IP is listed. Update the rule if the PC's public IP changes. [Configure the firewall](https://docs.pingcap.com/tidbcloud/configure-serverless-firewall-rules-for-public-endpoints/)

**Check.** You have the connection details and root password, and the Windows PC's public IP is listed in **Authorized Networks**.

## 3. Initialize the schema and create the API user

**PowerShell.** Replace the host and root username placeholders below with the values from **Connect**, and change the port if needed. The commands download the CA certificate recommended by TiDB and connect with TLS hostname verification. Enter your TiDB root password when prompted. [TiDB TLS on Windows](https://docs.pingcap.com/tidbcloud/secure-connections-to-serverless-clusters/)

```powershell
$tidbHost = 'YOUR_TIDB_HOST'
$tidbPort = 4000
$tidbAdmin = 'YOUR_PREFIX.root'

New-Item -ItemType Directory -Path 'database/.local' -Force | Out-Null
Invoke-WebRequest -UseBasicParsing -Uri 'https://letsencrypt.org/certs/isrgrootx1.pem' -OutFile 'database/.local/isrgrootx1.pem'
$tidbCa = (Resolve-Path -LiteralPath 'database/.local/isrgrootx1.pem').Path
$tidbOptions = @(
    "--host=$tidbHost"
    "--port=$tidbPort"
    '--default-character-set=utf8mb4'
    '--ssl-mode=VERIFY_IDENTITY'
    "--ssl-ca=$tidbCa"
)
mysql @tidbOptions "--user=$tidbAdmin" --password
```

**At the `mysql>` prompt.** Run the project's schema script. It creates the `smart_glove` database and selects it. [Database schema](../database/schema.sql)

```sql
SOURCE database/schema.sql;
SHOW TABLES;
```

**Check.** The output lists `patients`, `patient_profiles`, `patient_recordings`, `recording_intakes`, `glove_readings`, and `exercise_sessions`.

**At the same `mysql>` prompt.** Replace `YOUR_PREFIX` on all three lines with the prefix from step 2. If your root username is `abc123.root`, the application account is `abc123.smart_glove_app`. Generate a separate, long password for this account and replace `YOUR_API_PASSWORD`. Letters, digits, and symbols such as `!`, `-`, and `_` can be pasted into both the quoted SQL and the quoted configuration in step 5. If the account already exists, keep its current password and run the `GRANT` and `SHOW GRANTS` statements. [TiDB Cloud username prefixes](https://docs.pingcap.com/tidbcloud/select-cluster-tier/#user-name-prefix)

```sql
CREATE USER 'YOUR_PREFIX.smart_glove_app'@'%' IDENTIFIED BY 'YOUR_API_PASSWORD';
GRANT SELECT, INSERT, UPDATE ON smart_glove.* TO 'YOUR_PREFIX.smart_glove_app'@'%';
SHOW GRANTS FOR 'YOUR_PREFIX.smart_glove_app'@'%';
```

**Check.** The grants include `SELECT`, `INSERT`, and `UPDATE` on `smart_glove.*`. Type `exit` to return to PowerShell. Then test the account using its own password.

```powershell
$tidbAppUser = 'YOUR_PREFIX.smart_glove_app'
mysql @tidbOptions "--user=$tidbAppUser" --password --database=smart_glove --execute='SELECT COUNT(*) AS patient_count FROM patients;'
```

A new database should return a `patient_count` of `0`. An existing database returns its current patient count.

## 4. Move existing MySQL records (optional)

If you are starting with an empty TiDB database and have no records to move, continue to step 5. Run the transfer before creating any recordings in TiDB. Finish and save all active captures, then stop the local Smart Glove API with **Ctrl+C** in its PowerShell window. Keep the local MySQL server running so you can export from it.

1. **PowerShell.** Check that the TiDB target is empty. Connect as the TiDB root user from the PowerShell window used in step 3.

   ```powershell
   mysql @tidbOptions "--user=$tidbAdmin" --password --database=smart_glove
   ```

   **At the `mysql>` prompt**, run this query. All six counts must be `0` on TiDB before importing. Type `exit` when you have checked them.

   ```sql
   SELECT 'patients' AS table_name, COUNT(*) AS row_count FROM patients
   UNION ALL SELECT 'patient_profiles', COUNT(*) FROM patient_profiles
   UNION ALL SELECT 'patient_recordings', COUNT(*) FROM patient_recordings
   UNION ALL SELECT 'recording_intakes', COUNT(*) FROM recording_intakes
   UNION ALL SELECT 'glove_readings', COUNT(*) FROM glove_readings
   UNION ALL SELECT 'exercise_sessions', COUNT(*) FROM exercise_sessions
   ORDER BY table_name;
   ```

2. **PowerShell.** Connect to the local source. This project's standalone Windows MySQL uses `3307`. Set the actual port and admin username for your local installation.

   ```powershell
   $localMySqlPort = 3307
   $localMySqlUser = 'root'
   mysql --host=127.0.0.1 "--port=$localMySqlPort" "--user=$localMySqlUser" --password --default-character-set=utf8mb4 --database=smart_glove
   ```

   **At the `mysql>` prompt**, run the same count query, save the six source counts, and type `exit`. If a table is missing from an older local installation, apply the current schema as the local MySQL administrator, then repeat the count. [Local schema setup](SETUP_GUIDE.md#set-up-mysql)

3. **PowerShell.** Export the data to a uniquely named file in the Git-ignored `database/exports` folder. Enter the local MySQL password. Check that the command succeeds and prints a file with a nonzero length.

   ```powershell
   New-Item -ItemType Directory -Path 'database/exports' -Force | Out-Null
   $tidbTransferFile = 'database/exports/tidb-transfer-{0}.sql' -f [guid]::NewGuid().ToString('N')

   mysqldump --host=127.0.0.1 "--port=$localMySqlPort" "--user=$localMySqlUser" --password `
       --default-character-set=utf8mb4 --single-transaction --no-create-info --hex-blob `
       --skip-triggers --skip-add-locks --skip-disable-keys --no-tablespaces --set-gtid-purged=OFF `
       "--result-file=$tidbTransferFile" smart_glove patients patient_profiles patient_recordings recording_intakes glove_readings exercise_sessions

   if ($LASTEXITCODE -ne 0) { throw 'MySQL export failed. Check the error before importing.' }
   Get-Item -LiteralPath $tidbTransferFile | Select-Object Name, Length
   ```

4. **In the same PowerShell window**, import the file. Enter the TiDB root password this time. Check the terminal for SQL errors before continuing.

   ```powershell
   mysql @tidbOptions "--user=$tidbAdmin" --password --database=smart_glove "--execute=SOURCE $tidbTransferFile"
   if ($LASTEXITCODE -ne 0) { throw 'TiDB import failed. Check the error before proceeding.' }
   ```

5. Reconnect to TiDB using the command from item 1 and rerun the count query. **Check** that each TiDB count matches its local MySQL count. If an import stopped partway through, keep the dump and resolve the reported error before retrying with an empty, initialized target. The dump contains patient details, so keep it in restricted storage. After the website is running, open a migrated patient's history and check that **Export file** includes the expected readings.

## 5. Start the API and check the website on the PC

**PowerShell.** From the project folder, create the TiDB configuration if it is missing. Open it in Notepad. Git ignores this file.

```powershell
if (-not (Test-Path -LiteralPath 'server/.env.tidb')) {
    Copy-Item -LiteralPath 'server/.env.example' -Destination 'server/.env.tidb'
}
notepad 'server/.env.tidb'
```

**Notepad.** Set these lines with the host and port from step 2 and the application account from step 3. Save the file. Leave `MYSQL_TLS_CA` empty to use Node's trusted roots. If you need to specify the CA file, paste the absolute PEM path printed by `$tidbCa` in PowerShell.

```dotenv
MYSQL_HOST=YOUR_TIDB_HOST
MYSQL_PORT=4000
MYSQL_USER=YOUR_PREFIX.smart_glove_app
MYSQL_PASSWORD="YOUR_API_PASSWORD"
MYSQL_DATABASE=smart_glove
MYSQL_TLS_CA=
PORT=8420
```

On a first setup, leave both `TAILSCALE_ORIGIN` and `TAILSCALE_OPERATORS` empty for the local check. If the API already serves this website through Tailscale, keep both settings and use the HTTPS health check in step 6.

**PowerShell.** Finish any active captures and stop any older API process listening on port `8420`. Then build the website and start the API with the TiDB configuration. Keep this window open after it prints `Smart Glove is listening on http://127.0.0.1:8420`.

```powershell
flutter pub get --enforce-lockfile
flutter build web --no-web-resources-cdn
npm --prefix server ci
npm --prefix server run start:tidb
```

**Check.** On a first setup, run this in a second PowerShell window. The result should be `{"ok":true}`, which confirms that the API account can read all six tables. Then open the website in Chrome or Edge and confirm the Smart Glove screen loads. [Local website](http://127.0.0.1:8420/)

```powershell
Invoke-RestMethod -Uri 'http://127.0.0.1:8420/api/health' | ConvertTo-Json -Compress
```

## 6. Give the browser and phone private HTTPS access

1. Install Tailscale on the **API PC**, the **phone**, and the **computer running the browser**. Sign the devices into the same Tailscale network, called a tailnet. The phone and browser computer must sign in as users whose login addresses you will approve below. [Install Tailscale](https://tailscale.com/download)
2. **Tailscale admin console.** Open **DNS**, enable **MagicDNS**, then click **Enable HTTPS** under **HTTPS Certificates**. In **Machines**, copy the API PC's full DNS name ending in `.ts.net`. [Enable HTTPS certificates](https://tailscale.com/docs/how-to/set-up-https-certificates)
3. **On the API PC**, reopen `server/.env.tidb` in Notepad. Set both lines below and save the file. Use `https://` plus the PC's full DNS name. Copy the approved operators' login addresses from **Users** in the Tailscale admin console and separate them with commas. Each approved operator can open records by patient ID.

   ```dotenv
   TAILSCALE_ORIGIN=https://glove-host.example-tailnet.ts.net
   TAILSCALE_OPERATORS=operator@example.com
   ```

4. In the API's PowerShell window press **Ctrl+C**, then start it again with `npm --prefix server run start:tidb`. In a second PowerShell window on the API PC, run the commands below. If Tailscale displays a browser link to enable Serve, open the link, complete the setup, and rerun the commands. [Tailscale Serve](https://tailscale.com/docs/features/tailscale-serve)

   ```powershell
   tailscale serve --bg http://127.0.0.1:8420
   tailscale serve status
   ```

5. **Check from an approved device.** Copy the HTTPS URL shown by `tailscale serve status` and confirm it matches `TAILSCALE_ORIGIN`. In the browser on the computer and then on the phone, open that URL with `/api/health` appended. Both should show `{"ok":true}`. Open the base HTTPS URL on desktop Chrome or Edge to use the website.

Keep the API PC awake and connected to Tailscale while using either client. After restarting the PC, start the Node API again with `npm --prefix server run start:tidb`. [Serve after a reboot](https://tailscale.com/docs/reference/tailscale-cli/serve#effects-of-rebooting-and-restarting)

## 7. Build and install the Android app

**PowerShell on the Flutter computer.** From the repository root, replace the example below with the same HTTPS URL that passed the health check. The Android build uses this address to reach the API.

```powershell
$smartGloveSite = 'https://glove-host.example-tailnet.ts.net'
flutter build apk --debug "--dart-define=SMART_GLOVE_API_URL=$smartGloveSite"
Test-Path -LiteralPath 'build/app/outputs/flutter-apk/app-debug.apk'
```

**Check.** `Test-Path` prints `True` and the Flutter command reports a successful build. Connect the phone by USB with USB debugging enabled. Run `adb devices` and confirm the phone has status `device`. Then install the APK.

```powershell
adb install -r 'build/app/outputs/flutter-apk/app-debug.apk'
```

ADB should print `Success`. You can also copy the APK to the phone and install it from Files. Keep Tailscale connected on the phone while using **Smart Glove App**. [Debug APK and USB setup](SETUP_GUIDE.md#run-on-android)

## 8. Verify recording, reanalysis, and CSV export

1. **Desktop Chrome or Edge.** Open the private website. Pair the glove in Windows Bluetooth settings and use **Choose a glove**. After connecting, enter a fresh ID such as `TIDB-DEMO-01`. Use `Demo Patient` for the name, `0000000000` for the phone number, and fictional values for area, city, and state. Select **Save and start recording**, move the glove for a few seconds, then choose **Disconnect Glove** in **Settings**. Keep the page open while it saves. [Pair the glove](SETUP_GUIDE.md#pair-and-connect-the-glove)
2. **Android.** Open **Patient history**, enter the same ID with matching capitalization, and choose **Load recordings**. Check that the web recording and its sample count appear. Pair the glove with the phone, connect, and enter the same ID. Choose **Load saved details** to verify the shared patient profile, then start and finish a second recording. [Assign a patient](SETUP_GUIDE.md#assign-the-patient-and-start-recording)
3. **Desktop Chrome or Edge.** Open **Progress → Patient history** and load the ID again. Both recordings should appear. Select **Reanalyze** on the newer one and check the result. Choose **Export file** and open `patient-TIDB-DEMO-01-hand-readings.csv`. Its `patient_id` column should contain the demo ID and its `recording_id` column should include both visits. Open **Patient history** on Android again and verify that **Export file** saves the same two visits. [Reanalysis and export](SETUP_GUIDE.md#reanalyze-a-patient)

## Troubleshooting

| Symptom | What to check |
| --- | --- |
| MySQL connection times out | In the step 3 PowerShell window, run `Test-NetConnection -ComputerName $tidbHost -Port $tidbPort`. If `TcpTestSucceeded` is `False`, verify the host, port, network connection, and TiDB Cloud **Authorized Networks** rule. A successful TCP test still requires a successful MySQL login. |
| TLS or certificate error | Use the dashboard hostname and the downloaded ISRG Root X1 PEM file. In `mysql`, keep `--ssl-mode=VERIFY_IDENTITY`. For the Node API, set `MYSQL_TLS_CA` to the absolute PEM path if Node reports a trust error, then restart the API. |
| MySQL access denied or health returns `database_unavailable` | Check the API terminal for the error code. Verify the full prefixed API username, its password, the six tables, and the grants in step 3. Restart the API after editing `server/.env.tidb`. |
| API reports `EADDRINUSE` | Run `Get-NetTCPConnection -LocalPort 8420 -State Listen` to find the existing listener. If it is the older Smart Glove API, finish its active captures, stop it with **Ctrl+C**, then start the TiDB API. |
| Private URL returns `403` | Open the exact HTTPS URL from `tailscale serve status`. Check that the requesting device is signed in under a login listed in `TAILSCALE_OPERATORS`. Tailscale-tagged client devices lack the user identity header this API requires. In private mode, the loopback URL also returns `403`. [Tailscale identity headers](https://tailscale.com/docs/features/tailscale-serve#identity-headers) |
| Private URL fails to load | Check that both devices are connected to Tailscale, the tailnet's access rules permit the connection, `tailscale serve status` lists the route to `127.0.0.1:8420`, and Node is still running. |
| Android connects to the glove but shows no patient intake | Rebuild and reinstall the APK from step 7 with `SMART_GLOVE_API_URL` set. Check the private health URL in the phone's browser first. |

## Backups and exports

Use **Patient history → Export file** to download one patient's hand readings as CSV. [CSV columns](SETUP_GUIDE.md#export-a-patients-hand-readings)

To keep per-recording SQL snapshots, set `SQL_EXPORT_DIRECTORY` in `server/.env.tidb` to an absolute path on the API PC, such as `C:/SmartGlove/private-snapshots`. Use a directory the API can write and only authorized users can read. Restart the API and finish a demo recording with readings. Check the folder for a file named after the recording ID. These snapshots contain the patient ID, recording details, and glove readings. Use a full database export to preserve patient profiles and exercise history as well.

## Return to local MySQL

Finish active cloud recordings. If step 6 is enabled, remove the Smart Glove Serve route from the API PC and verify its proxy is gone.

```powershell
tailscale serve --bg http://127.0.0.1:8420 off
tailscale serve status
```

Stop the TiDB API with **Ctrl+C**. Start local MySQL and run `npm --prefix server start` from the repository root using the local `server/.env` configuration. Records created in TiDB stay there until you migrate them. [Local MySQL setup](SETUP_GUIDE.md#set-up-mysql)
