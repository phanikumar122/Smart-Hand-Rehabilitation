/*
 * Smart Glove - legacy CSV / VIB protocol, Classic Nano (ATmega328P).
 * First upload: motor power disconnected, SMART_GLOVE_MOTORS_ENABLED = 0.
 * See FIRST_UPLOAD.md. This is not the SG3 acknowledged-command firmware.
 */
#include <Arduino.h>
#include <Wire.h>
#include <Adafruit_GFX.h>
#include <Adafruit_SSD1306.h>
#include <SoftwareSerial.h>
#include <stdio.h>
#include <string.h>
#include "haptic_guard.h"

// Leave disabled until the physical driver pins and motor supply are verified.
// This controls activation, not vibration intensity.
#ifndef SMART_GLOVE_MOTORS_ENABLED
#define SMART_GLOVE_MOTORS_ENABLED 0
#endif

// Pin order: thumb, index, middle, ring, pinky.
// Preserve the supplied sketch's motor pins; they differ from HARDWARE_GUIDE.md.
// Verify the actual wiring before enabling outputs.
const uint8_t flexPins[5] = {A6, A3, A2, A1, A0};
const uint8_t forcePin = A7;
const uint8_t vibPins[5] = {6, 7, 8, 9, 10};
SoftwareSerial btSerial(2, 3);
Adafruit_SSD1306 display(128, 64, &Wire, -1);

const int FLEX_ON = 40, FLEX_OFF = 15;
const int FORCE_ON_DELTA = 80, FORCE_OFF_DELTA = 40;
const uint8_t CALIBRATION_SAMPLES = 64, MAX_CALIBRATION_SPREAD = 25;
const uint32_t SAMPLE_INTERVAL = 20, SEND_INTERVAL = 100;
const uint32_t DISPLAY_INTERVAL = 200, MANUAL_LEASE_MS = 3000;
const char* const fingerName[5] = {"Thumb", "Index", "Middle", "Ring", "Pinky"};

int flexBase[5] = {};
int forceBase = 0;
int filtered[6] = {};
uint16_t filterAccumulator[6] = {};
bool bent[5] = {};
bool vibState[5] = {};
MotorState motorState[5];
bool forceActive = false, calibrationValid = false, oledActive = false;
bool manualMode = false;
uint8_t manualMask = 0;
uint32_t lastSample = 0, lastSendTime = 0, lastDisplayTime = 0;
uint32_t lastManualCommand = 0;

char receivedChars[32];
uint8_t receiveLength = 0;
bool receiving = false, receiveOverflow = false;
uint32_t lastReceive = 0;

void initializeMotorPins() {
  for (uint8_t i = 0; i < 5; ++i) {
    digitalWrite(vibPins[i], LOW);
    pinMode(vibPins[i], OUTPUT);
  }
}

int readSensor(uint8_t pin) {
  // Allow the ADC multiplexer to settle after switching analog channels.
  analogRead(pin);
  return analogRead(pin);
}

void captureBaseline() {
  uint32_t sums[6] = {};
  int low[6] = {1023, 1023, 1023, 1023, 1023, 1023};
  int high[6] = {};
  for (uint8_t sample = 0; sample < CALIBRATION_SAMPLES; ++sample) {
    for (uint8_t i = 0; i < 6; ++i) {
      int value = readSensor(i < 5 ? flexPins[i] : forcePin);
      sums[i] += value;
      if (value < low[i]) low[i] = value;
      if (value > high[i]) high[i] = value;
    }
    delay(5);
  }
  calibrationValid = true;
  for (uint8_t i = 0; i < 6; ++i) {
    int baseline = sums[i] / CALIBRATION_SAMPLES;
    filtered[i] = baseline;
    filterAccumulator[i] = baseline * 4;
    if (i < 5) flexBase[i] = baseline;
    else forceBase = baseline;
    if (high[i] - low[i] > MAX_CALIBRATION_SPREAD ||
        (i < 5 && (baseline <= 2 || baseline >= 1021))) {
      calibrationValid = false;
    }
  }
  Serial.print(F("Calibration "));
  Serial.println(calibrationValid ? F("OK") : F("FAILED: reset with hand flat"));
  Serial.print(F("Unloaded force baseline: "));
  Serial.println(forceBase);
}

void sampleSensors() {
  for (uint8_t i = 0; i < 6; ++i) {
    int raw = readSensor(i < 5 ? flexPins[i] : forcePin);
    filterAccumulator[i] =
        filterAccumulator[i] - (filterAccumulator[i] + 2) / 4 + raw;
    filtered[i] = (filterAccumulator[i] + 2) / 4;
  }
  int forceDelta = filtered[5] - forceBase;
  if (forceDelta >= FORCE_ON_DELTA) forceActive = true;
  else if (forceDelta <= FORCE_OFF_DELTA) forceActive = false;
  for (uint8_t i = 0; i < 5; ++i) {
    int delta = abs(filtered[i] - flexBase[i]);
    if (delta >= FLEX_ON) bent[i] = true;
    else if (delta <= FLEX_OFF) bent[i] = false;
  }
}

void applyMotorOutputs(uint32_t now) {
  if (manualMode && uint32_t(now - lastManualCommand) >= MANUAL_LEASE_MS)
    manualMask = 0;
  for (uint8_t i = 0; i < 5; ++i) {
    bool request = manualMode ? (manualMask & (1 << i)) != 0
                              : forceActive || bent[i];
    request = SMART_GLOVE_MOTORS_ENABLED && calibrationValid && request;
    bool wasTripped = motorState[i].tripped;
    motorState[i] = stepMotor(motorState[i], request, now);
    vibState[i] = motorState[i].on;
    // Always apply the guarded result, including command OFF and timeout.
    digitalWrite(vibPins[i], vibState[i] ? HIGH : LOW);
    if (!wasTripped && motorState[i].tripped) {
      Serial.print(F("Motor timeout: "));
      Serial.println(i + 1);
    }
  }
}

void handleVibrationCommand(const char* cmd) {
  // Explicit mode changes prevent automatic sensing from undoing VIB:ALL,0.
  if (strcmp(cmd, "MODE:AUTO") == 0 || strcmp(cmd, "MODE:MANUAL") == 0) {
    manualMode = strcmp(cmd, "MODE:MANUAL") == 0;
    manualMask = 0;
    lastManualCommand = millis();
    return;
  }
  if (strncmp(cmd, "VIB:", 4) != 0) return;
  const char* target = cmd + 4;
  const char* comma = strchr(target, ',');
  if (!comma || (comma[1] != '0' && comma[1] != '1') ||
      comma[2] != '\0') return;
  uint8_t mask;
  if (comma - target == 3 && strncmp(target, "ALL", 3) == 0) mask = 31;
  else if (comma - target == 1 && target[0] >= '1' && target[0] <= '5')
    mask = uint8_t(1 << (target[0] - '1'));
  else return;
  if (!manualMode) manualMask = 0;
  manualMode = true;
  lastManualCommand = millis();
  if (comma[1] == '1') manualMask |= mask;
  else manualMask &= uint8_t(~mask);
}

void receiveBluetoothCommands() {
  uint32_t now = millis();
  if (receiving && uint32_t(now - lastReceive) >= 250) receiving = false;
  // Bound serial work so noisy input cannot indefinitely defer motor checks.
  for (uint8_t count = 0; count < 16 && btSerial.available(); ++count) {
    char value = char(btSerial.read());
    lastReceive = millis();
    if (value == '<') {
      receiving = true;
      receiveOverflow = false;
      receiveLength = 0;
    } else if (receiving && value == '>') {
      receiving = false;
      if (!receiveOverflow) {
        receivedChars[receiveLength] = '\0';
        handleVibrationCommand(receivedChars);
        applyMotorOutputs(millis());
      }
    } else if (receiving) {
      if (value < 32 || value > 126 ||
          receiveLength >= sizeof(receivedChars) - 1) receiveOverflow = true;
      else if (!receiveOverflow) receivedChars[receiveLength++] = value;
    }
  }
}

int fingerAngle(uint8_t finger) {
  // Legacy estimate, not calibrated anatomical degrees.
  int delta = abs(filtered[finger] - flexBase[finger]);
  return constrain(map(delta, 0, 150, 0, 90), 0, 90);
}

void sendSensors() {
  char csv[32];
  snprintf(csv, sizeof(csv), "%d,%d,%d,%d,%d,%d",
           fingerAngle(0), fingerAngle(1), fingerAngle(2), fingerAngle(3),
           fingerAngle(4), filtered[5]);
  btSerial.println(csv);
  Serial.print(F("USB Debug: "));
  Serial.print(csv);
  Serial.print(F(" forceDelta="));
  Serial.println(filtered[5] - forceBase);
}

void updateOLED() {
  if (!oledActive) return;
  display.clearDisplay();
  display.setCursor(0, 0);
  if (!calibrationValid) display.println(F("CAL FAILED: RESET"));
  else if (!SMART_GLOVE_MOTORS_ENABLED) display.println(F("TEST: MOTORS OFF"));
  else display.println(manualMode ? F("MANUAL") : F("AUTO"));
  for (uint8_t i = 0; i < 5; ++i) {
    display.print(fingerName[i]);
    display.print(bent[i] ? F(": BENT ") : F(": FLAT "));
    display.println(vibState[i] ? F("V") :
                    motorState[i].tripped ? F("TIMEOUT") : F("-"));
  }
  display.print(F("F:"));
  display.print(filtered[5]);
  display.print(F(" D:"));
  display.print(filtered[5] - forceBase);
  display.display();
}

void setup() {
  initializeMotorPins();
  Serial.begin(115200);
  btSerial.begin(9600);
  Wire.begin();
  // Bound I2C stalls when the installed AVR Wire library supports timeouts.
#ifdef WIRE_HAS_TIMEOUT
  Wire.setWireTimeout(25000, true);
#endif
  oledActive = display.begin(SSD1306_SWITCHCAPVCC, 0x3C);
  if (oledActive) {
    display.clearDisplay();
    display.setTextSize(1);
    display.setTextColor(SSD1306_WHITE);
    display.setCursor(0, 0);
    display.println(F("Keep hand FLAT"));
    display.println(F("Release grip sensor"));
    display.println(F("Calibrating in 3s"));
    display.display();
  }
  delay(3000);
  captureBaseline();
  // Ignore commands queued during calibration.
  while (btSerial.available()) btSerial.read();
  lastSample = lastSendTime = lastDisplayTime = millis();
  Serial.println(SMART_GLOVE_MOTORS_ENABLED
      ? F("BENCH MODE: outputs enabled; max pulse 1000 ms")
      : F("DIAGNOSTIC MODE: motor outputs disabled"));
}

void loop() {
  receiveBluetoothCommands();
  applyMotorOutputs(millis());
  uint32_t now = millis();
  if (uint32_t(now - lastSample) >= SAMPLE_INTERVAL) {
    lastSample = now;
    sampleSensors();
    applyMotorOutputs(millis());
  }
  now = millis();
  if (uint32_t(now - lastSendTime) >= SEND_INTERVAL) {
    lastSendTime = now;
    sendSensors();
    applyMotorOutputs(millis());
  }
  now = millis();
  if (uint32_t(now - lastDisplayTime) >= DISPLAY_INTERVAL) {
    lastDisplayTime = now;
    updateOLED();
    applyMotorOutputs(millis());
  }
}
