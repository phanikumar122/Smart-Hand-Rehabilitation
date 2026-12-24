export const FINGERS = ['thumb', 'indexFinger', 'middleFinger', 'ringFinger', 'pinky'];
export const COLORS = ['#b8dba0', '#75c9bd', '#91b8f0', '#c5a3db', '#e6b484'];
export const PHASES = ['IDLE', 'OPEN', 'CLOSED', 'OPEN_READY', 'READY', 'SAVING', 'FAILED'];
export const validPatientId = id => typeof id === 'string' && id === id.trim() && /^[A-Za-z0-9_.-]{1,64}$/.test(id);
export const validCommand = payload => typeof payload === 'string' && payload === payload.trim() && /^(VIB:(ALL|[1-5]),[01]|MODE:(AUTO|MANUAL)|CAL:(OPEN|CLOSED|SAVE|RESET|STATUS|CANCEL)|STATUS)$/.test(payload);
export const motorMask = text => /^\d{1,2}$/.test(text ?? '') && Number(text) <= 31 ? Number(text) : null;

export function parseSensor(line, timestamp = Date.now()) {
  const fields = line.split(',').map(value => value.trim());
  if (fields.length !== 6 || fields.some((field, i) => !/^\d+$/.test(field) || Number(field) > (i === 5 ? 1023 : 90))) return null;
  return { fingers: fields.slice(0, 5).map(Number), grip: Number(fields[5]), timestamp };
}

export function parseStatus(fields) {
  if (fields.length !== 6 || !/^\d+\.\d+(?:\.\d+)?$/.test(fields[0]) ||
      !['AUTO', 'MANUAL'].includes(fields[1]) || !['0', '1'].includes(fields[2]) ||
      !PHASES.includes(fields[3]) || !['0', '1'].includes(fields[4]) || motorMask(fields[5]) === null) return null;
  return { version: fields[0], mode: fields[1], valid: fields[2] === '1', phase: fields[3], saved: fields[4] === '1', motorMask: Number(fields[5]) };
}

// A damaged line is discarded through LF, including across serial chunks.
export class LineDecoder {
  buffer = '';
  discard = false;
  constructor(onLine) { this.onLine = onLine; }
  reset(discardPartial = false) { this.discard = discardPartial && this.buffer.length > 0; this.buffer = ''; }
  push(bytes) {
    for (const byte of bytes) {
      if (byte === 10) {
        const line = this.discard ? '' : this.buffer;
        this.buffer = ''; this.discard = false;
        if (line) this.onLine(line.replace(/\r$/, ''));
      } else if (!this.discard) {
        if (byte > 127 || (byte < 32 && byte !== 13 && byte !== 9) || this.buffer.length >= 2048) {
          this.buffer = ''; this.discard = true;
        } else this.buffer += String.fromCharCode(byte);
      }
    }
  }
}

// Gaps in telemetry remain gaps in the chart; the client invents no readings.
export function chartPaths(history, finger, now, windowMs, width, height, max = 90) {
  const start = now - windowMs;
  const samples = history.filter(sample => sample.timestamp >= start && sample.timestamp <= now);
  const stride = Math.max(1, Math.ceil(samples.length / 600));
  let path = '', previous = null;
  samples.forEach((sample, index) => {
    if (index % stride && index !== samples.length - 1) return;
    const value = finger === 'grip' ? sample.grip : finger === 'average' ? sample.fingers.reduce((a, b) => a + b, 0) / 5 : sample.fingers[finger];
    const x = (sample.timestamp - start) / windowMs * width;
    const y = height - value / max * height;
    path += `${previous === null || sample.timestamp - previous > 1500 ? 'M' : 'L'}${x.toFixed(2)},${y.toFixed(2)}`;
    previous = sample.timestamp;
  });
  return path;
}
