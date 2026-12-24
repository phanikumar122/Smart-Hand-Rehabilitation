import { LineDecoder, parseSensor, parseStatus, motorMask, validCommand } from './protocol.js';

const error = code => Object.assign(new Error(code), { code });
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
export const serialAvailable = () => globalThis.isSecureContext && !!globalThis.navigator?.serial;

// One controller owns the port, command transaction and recording lifecycle.
// React rendering never opens, closes or recreates the Bluetooth connection.
export class GloveController {
  listeners = new Set(); generation = 0; nextId = 1; pending = null; port = null;
  reader = null; writer = null; writeInFlight = null; draft = null; sensorWindow = null;
  state = { connected: false, connecting: false, assigning: false, data: null, history: [],
    lastPacket: null, firmware: null, phase: 'IDLE', mode: null, mask: null, requestedMask: 0,
    rearmMask: 0, legacy: false, supportsProtocol: false, measurementReady: false,
    commandPending: false, commandMessage: null, safetyMessage: null, calibrationError: null,
    connectionError: null, patient: null, session: null, saving: false, sessionMessage: null,
    sessionElapsed: 0, now: Date.now() };
  constructor(recorder, { clock = Date.now } = {}) {
    this.recorder = recorder; this.clock = clock;
    this.decoder = new LineDecoder(line => this.processLine(line));
  }
  subscribe = listener => { this.listeners.add(listener); return () => this.listeners.delete(listener); };
  getSnapshot = () => this.state;
  update(patch = {}) { this.state = { ...this.state, ...patch }; this.listeners.forEach(listener => listener()); }
  get live() { const age = this.clock() - (this.state.lastPacket ?? -Infinity); return this.state.connected && !!this.state.data && age >= 0 && age < 1500; }
  get validContext() { return this.state.legacy || (this.state.firmware?.valid && this.state.phase === 'IDLE'); }
  get canStart() { return this.live && !!this.state.patient && this.state.measurementReady && !this.state.session && !this.state.saving && !this.pending?.payload.startsWith('CAL:') && this.validContext; }

  async connect() {
    if (this.state.connected || this.state.connecting) return;
    if (!serialAvailable()) throw error('webSerialUnavailable');
    const generation = ++this.generation;
    this.update({ connecting: true, connectionError: null });
    let port;
    try {
      // Must run before any await, directly from the user's click. Classic SPP, not BLE.
      port = await navigator.serial.requestPort({ filters: [{ bluetoothServiceClassId: 0x1101 }] });
      await port.open({ baudRate: 9600 });
      if (!port.readable || !port.writable) throw error('connectionNotReady');
      if (generation !== this.generation) { await port.close(); return; }
      this.port = port; this.reader = port.readable.getReader(); this.writer = port.writable.getWriter();
      this.decoder.reset();
      this.update({ connected: true, connecting: false, history: [], data: null, lastPacket: null,
        legacy: false, supportsProtocol: false, firmware: null, mask: null, requestedMask: 0, rearmMask: 0,
        phase: 'IDLE', mode: null, commandMessage: null, calibrationError: null, safetyMessage: null,
        sessionMessage: null, sessionElapsed: 0, measurementReady: false });
      void this.read(generation, this.reader);
      this.watchdog = setInterval(() => this.tick(), 250);
      this.statusTimer = setInterval(() => {
        if (!this.pending && !this.state.legacy && this.state.connected) {
          void this.send('STATUS', true).catch(reason => {
            if (generation !== this.generation || reason.code === 'superseded') return;
            this.update({ firmware: null, mask: null, mode: null, safetyMessage: 'deviceStatusUnavailable' });
            this.invalidate();
          });
        }
      }, 1000);
      try { await this.send('STATUS', true); }
      catch (reason) { if (generation === this.generation && reason.code !== 'superseded') this.update({ commandMessage: 'firmwareUnavailable' }); }
    } catch (reason) {
      if (this.port === port) await this.disconnect();
      else if (port?.readable) { try { await port.close(); } catch { /* Port may already be gone. */ } }
      if (reason.name !== 'NotFoundError' && generation <= this.generation) { this.update({ connectionError: reason.code || reason.message }); throw reason; }
    } finally { if (generation === this.generation) this.update({ connecting: false }); }
  }
  async read(generation, reader) {
    let reason;
    try {
      while (generation === this.generation) {
        const { value, done } = await reader.read();
        if (done) break;
        if (generation === this.generation) this.decoder.push(value);
      }
    } catch (failure) { reason = failure; }
    finally {
      if (generation === this.generation && this.state.connected) {
        this.update({ connectionError: reason?.message || 'connectionClosed' });
        void this.disconnect();
      }
    }
  }
  async disconnect() {
    ++this.generation; clearInterval(this.watchdog); clearInterval(this.statusTimer);
    this.fail(error('disconnectedBeforeAck')); this.wakeSensor();
    const sessionEnd = this.stopSession(true);
    const reader = this.reader, writer = this.writer, port = this.port;
    this.port = this.reader = this.writer = null;
    this.recorder.end();
    if (this.draft) { this.recorder.sealDraft(this.draft.ref); this.draft = null; }
    this.decoder.reset();
    this.update({ connected: false, connecting: false, assigning: false, patient: null, data: null, lastPacket: null,
      history: [], firmware: null, phase: 'IDLE', mode: null, mask: null, requestedMask: 0, rearmMask: 0,
      legacy: false, supportsProtocol: false, measurementReady: false, commandPending: false });
    try {
      await reader?.cancel(); reader?.releaseLock();
      // Abort also unblocks a stalled writer before closing the port.
      await writer?.abort(); writer?.releaseLock();
      await port?.close();
    } catch { /* A physically disconnected port can already be closed. */ }
    await sessionEnd; await this.recorder.flush();
  }
  async assign(profile) {
    if (!this.state.connected || this.state.patient || this.state.assigning) return false;
    if (this.recorder.waiting >= 10000) throw error('patientSaveDelayed');
    const generation = this.generation;
    const signature = JSON.stringify(profile);
    if (this.draft && this.draft.signature !== signature) { this.recorder.sealDraft(this.draft.ref); this.draft = null; }
    this.draft ??= { ref: { id: crypto.randomUUID(), patientId: profile.patientId }, signature };
    const draft = this.draft;
    this.update({ assigning: true });
    try {
      await this.recorder.api.open(draft.ref, profile);
      if (generation !== this.generation) return false;
      this.decoder.reset(true); this.draft = null; this.recorder.activate(draft.ref);
      this.update({ patient: profile }); return true;
    } finally { if (generation === this.generation) this.update({ assigning: false }); }
  }
  tick() {
    if (!this.live) { this.update({ data: null }); this.invalidate(); }
    const now = this.clock();
    this.update({ now, history: this.state.history.filter(sample => sample.timestamp >= now - 300000).slice(-3000),
      sessionElapsed: this.state.session ? Math.max(0, now - this.state.session.started) : this.state.sessionElapsed });
  }
  invalidate() { this.update({ measurementReady: false }); if (this.state.session) void this.stopSession(true); }
  wakeSensor() { if (this.sensorWindow) { this.sensorWindow(); this.sensorWindow = null; } }
  processLine(line) {
    if (!this.state.connected) return;
    if (/^(ACK|ERR|EVT),/.test(line)) return this.response(line.trim());
    const sample = parseSensor(line, this.clock());
    if (!sample) return;
    this.wakeSensor();
    if (!this.state.patient) return;
    if (this.state.lastPacket !== null && sample.timestamp - this.state.lastPacket >= 1500) this.invalidate();
    const ready = !!this.validContext;
    const session = this.state.session;
    if (session && ready) {
      session.count++; session.maxGrip = Math.max(session.maxGrip, sample.grip);
      session.total += sample.fingers.reduce((a, b) => a + b, 0); session.last = sample.timestamp;
    }
    this.update({ data: sample, lastPacket: sample.timestamp, measurementReady: ready, now: this.clock(),
      history: [...this.state.history.filter(row => row.timestamp >= sample.timestamp - 300000), sample].slice(-3000) });
    if (!this.recorder.add(sample, !this.state.legacy && ready && !this.pending?.payload.startsWith('CAL:'))) {
      this.update({ connectionError: 'patientSaveDelayed' }); void this.disconnect();
    }
  }
  startSession() {
    if (!this.canStart) return false;
    this.update({ session: { started: this.clock(), count: 0, total: 0, maxGrip: 0, last: null, ref: this.recorder.active.ref }, sessionElapsed: 0, sessionMessage: null });
    return true;
  }
  async stopSession(interrupted = !this.live) {
    const session = this.state.session;
    if (!session) return false;
    const elapsed = Math.max(0, (interrupted ? session.last ?? session.started : this.clock()) - session.started);
    this.update({ session: null, sessionElapsed: elapsed });
    if (!session.count) { this.update({ sessionMessage: 'sessionDiscarded' }); return false; }
    const summary = { id: String(this.clock() * 1000), startTime: new Date(session.started).toISOString(),
      duration: Math.floor(elapsed / 1000), maxGrip: session.maxGrip, averageMovement: Math.floor(session.total / (session.count * 5)), readingCount: session.count };
    this.update({ saving: true });
    try {
      await this.recorder.api.exercise(session.ref, summary);
      this.update({ sessionMessage: { key: interrupted ? 'sessionInterrupted' : 'sessionSaved', count: session.count } });
      return true;
    } catch { this.update({ sessionMessage: 'sessionSaveFailed' }); return false; }
    finally { this.update({ saving: false }); }
  }
  setLegacy(enabled) {
    if (!this.state.connected) throw error('connectFirst');
    if (enabled && this.state.supportsProtocol) throw error('legacyNotNeeded');
    if (this.pending || this.state.session) throw error('waitAfterSession');
    this.update({ legacy: enabled, firmware: null, mask: null, mode: null, phase: 'IDLE', measurementReady: false, commandMessage: enabled ? 'legacyModeHint' : 'readingDeviceStatus' });
    return enabled ? Promise.resolve() : this.send('STATUS', true);
  }
  send(payload, quiet = false) {
    if (!validCommand(payload)) return Promise.reject(error('commandRejected'));
    if (!this.state.connected || !this.writer) return Promise.reject(error('gloveDisconnected'));
    if (payload.startsWith('CAL:') && this.state.session) return Promise.reject(error('stopBeforeCalibration'));
    const urgent = payload === 'VIB:ALL,0';
    if (this.state.legacy) return this.sendLegacy(payload, urgent);
    if (this.pending) {
      if (!urgent) return Promise.reject(error('waitForCommand'));
      if (this.pending.payload === payload) return this.pending.promise;
      if (this.pending.payload.startsWith('CAL:')) { this.update({ firmware: null }); this.invalidate(); }
      this.fail(error('superseded')); this.wakeSensor(); this.update({ mask: null });
    }
    let resolve, reject;
    const promise = new Promise((yes, no) => { resolve = yes; reject = no; });
    const pending = { id: this.nextId, payload, quiet, urgent, attempts: 0, generation: this.generation, promise, resolve, reject };
    this.nextId = this.nextId === 65535 ? 1 : this.nextId + 1;
    this.pending = pending;
    const patch = { commandPending: true };
    if (!quiet) {
      patch.commandMessage = 'sending';
      if (payload.startsWith('CAL:')) patch.calibrationError = null;
      if (payload.startsWith('MODE:')) patch.requestedMask = 0;
      if (payload.startsWith('VIB:')) patch.requestedMask = this.requestMask(payload);
    }
    this.update(patch); void this.writePending(pending); return promise;
  }
  requestMask(payload) {
    const [target, enabled] = payload.slice(4).split(',');
    const mask = target === 'ALL' ? 31 : 1 << (Number(target) - 1);
    return enabled === '1' ? this.state.requestedMask | mask : this.state.requestedMask & ~mask;
  }
  async sendLegacy(payload, urgent) {
    if (!payload.startsWith('VIB:')) throw error('upgradeRequired');
    if (this.legacyPending && !urgent) throw error('waitForCommand');
    const revision = this.legacyRevision = (this.legacyRevision || 0) + 1;
    const previous = this.writeInFlight;
    this.legacyPending = true; this.update({ commandPending: true });
    try {
      if (previous) { try { await previous; } catch { /* OFF still gets its own attempt. */ } }
      if (revision !== this.legacyRevision) throw error('superseded');
      await this.write(`<${payload}>`, this.generation);
      if (revision !== this.legacyRevision) throw error('superseded');
      this.update({ requestedMask: this.requestMask(payload), commandMessage: 'legacyCommandSent' });
    } finally {
      if (revision === this.legacyRevision) { this.legacyPending = false; this.update({ commandPending: false }); }
    }
  }
  async writePending(pending) {
    try {
      if (pending.attempts) await sleep(25 + pending.attempts * 13);
      if (this.pending !== pending || pending.generation !== this.generation) return;
      if (pending.urgent && !pending.attempts) { try { await this.writeInFlight; } catch { /* Attempt stop if link survived. */ } }
      else if (this.state.lastPacket !== null && this.clock() - this.state.lastPacket > 30) {
        await new Promise(resolve => {
          const timer = setTimeout(() => { if (this.sensorWindow === wake) this.sensorWindow = null; resolve(); }, 130);
          const wake = () => { clearTimeout(timer); resolve(); }; this.sensorWindow = wake;
        });
      }
      if (this.pending !== pending || pending.generation !== this.generation) return;
      pending.attempts++;
      await this.write(`<Q:${pending.id}:${pending.payload}>`, pending.generation);
      if (this.pending !== pending) return;
      pending.timer = setTimeout(() => {
        if (this.pending !== pending) return;
        if (pending.attempts < 3) void this.writePending(pending);
        else { this.update({ mask: null }); this.fail(error('commandTimedOut')); }
      }, 850);
    } catch (reason) { if (this.pending === pending) { this.update({ mask: null }); this.fail(reason); } }
  }
  async write(command, generation) {
    const writer = this.writer;
    if (!writer || generation !== this.generation) throw error('connectionChanged');
    let timeout;
    const write = Promise.race([writer.write(new TextEncoder().encode(command)), new Promise((_, reject) => { timeout = setTimeout(() => reject(error('writeTimeout')), 1000); })]);
    this.writeInFlight = write;
    try { await write; if (generation !== this.generation) throw error('connectionChanged'); }
    catch (reason) {
      if (reason.code === 'writeTimeout' && generation === this.generation) { this.update({ connectionError: 'commandTimedOut' }); void this.disconnect(); }
      throw reason;
    } finally { clearTimeout(timeout); if (this.writeInFlight === write) this.writeInFlight = null; }
  }
  fail(reason) {
    const pending = this.pending; if (!pending) return;
    clearTimeout(pending.timer); this.pending = null;
    const patch = { commandPending: false };
    if (!pending.quiet && reason.code !== 'superseded') {
      patch.commandMessage = reason.code || reason.message;
      if (pending.payload.startsWith('CAL:')) { patch.calibrationError = patch.commandMessage; patch.firmware = null; this.invalidate(); }
    }
    this.update(patch); pending.reject(reason);
  }
  response(line) {
    const fields = line.split(',');
    if (fields[0] === 'EVT') return this.event(fields);
    if (!['ACK', 'ERR'].includes(fields[0]) || fields.length < 4 || !/^\d{1,5}$/.test(fields[1]) || Number(fields[1]) > 65535) return;
    const id = Number(fields[1]), pending = this.pending;
    const matches = pending && pending.id === id;
    if ((!matches && id !== 0) || (matches && !pending.attempts)) return;
    if (fields[0] === 'ERR') {
      if (fields.length !== 4) return;
      if (!id && fields[2] === 'LINK' && ['RX_OVERFLOW', 'TX_OVERFLOW'].includes(fields[3])) this.update({ mask: null, safetyMessage: 'communicationOverflow' });
      if (matches) {
        if (fields[2] === 'VIB' && fields[3] === 'REARM_REQUIRED' && /^VIB:[1-5],1$/.test(pending.payload)) this.update({ rearmMask: this.state.rearmMask | (1 << (Number(pending.payload[4]) - 1)) });
        this.fail(error(`${fields[2]}: ${fields[3]}`));
      }
      return;
    }
    let valid = false;
    if (fields[2] === 'STATUS' && (id === 0 || ['STATUS', 'CAL:STATUS'].includes(pending?.payload))) {
      const status = parseStatus(fields.slice(3)); if (!status) return;
      const invalid = this.state.legacy || !status.valid || status.phase !== 'IDLE';
      this.update({ firmware: status, supportsProtocol: true, legacy: false, mode: status.mode, phase: status.phase, mask: status.motorMask, rearmMask: this.state.rearmMask & ~status.motorMask });
      if (invalid) this.invalidate(); valid = true;
    } else if (matches && fields[2] === 'VIB' && fields.length === 6 && pending.payload === `VIB:${fields[3]},${fields[4]}` && motorMask(fields[5]) !== null) {
      this.update({ mask: Number(fields[5]), mode: 'MANUAL', rearmMask: fields[4] === '0' ? this.state.rearmMask & (fields[3] === 'ALL' ? 0 : ~(1 << (Number(fields[3]) - 1))) : this.state.rearmMask }); valid = true;
    } else if (matches && fields[2] === 'MODE' && fields.length === 5 && pending.payload === `MODE:${fields[3]}` && motorMask(fields[4]) !== null) {
      this.update({ mode: fields[3], mask: Number(fields[4]) }); valid = true;
    } else if (matches && fields[2] === 'CAL') {
      if (fields.length === 5 && fields[4] === 'STARTED' && pending.payload === `CAL:${fields[3]}` && ['OPEN', 'CLOSED'].includes(fields[3])) {
        if (!pending.captureFinished) this.update({ phase: fields[3] }); valid = true;
      } else if (fields.length === 4 && ({ SAVED: 'CAL:SAVE', RESET: 'CAL:RESET', CANCELLED: 'CAL:CANCEL' })[fields[3]] === pending.payload) {
        this.update({ phase: 'IDLE', ...(fields[3] === 'CANCELLED' ? {} : { firmware: null }) }); valid = true;
      }
      if (valid) { this.invalidate(); this.update({ mask: 0 }); }
    }
    if (valid && matches) {
      clearTimeout(pending.timer); this.pending = null;
      this.update({ commandPending: false, ...(!pending.quiet ? { commandMessage: 'confirmed' } : {}) }); pending.resolve();
    }
  }
  event(fields) {
    if (fields.length === 5 && fields[1] === 'VIB' && /^[1-5]$/.test(fields[2]) && fields[3] === 'TIMEOUT' && motorMask(fields[4]) !== null) {
      this.update({ mask: Number(fields[4]), rearmMask: this.state.rearmMask | (1 << (Number(fields[2]) - 1)), safetyMessage: { key: 'fingerTimedOut', fingerIndex: Number(fields[2]) - 1 } });
    } else if (fields.length === 3 && fields[1] === 'OUTPUT' && motorMask(fields[2]) !== null) this.update({ mask: Number(fields[2]) });
    else if (fields.length === 4 && fields[1] === 'LINK' && fields[2] === 'LEASE_EXPIRED' && fields[3] === '0') this.update({ mask: 0, safetyMessage: 'manualExpired' });
    else if (fields.length === 4 && fields[1] === 'CAL' && ['OPEN', 'CLOSED'].includes(fields[2])) {
      if (!['DONE', 'UNSTABLE', ...(fields[2] === 'CLOSED' ? ['INVALID_SPAN'] : [])].includes(fields[3])) return;
      if (this.pending?.payload === `CAL:${fields[2]}`) this.pending.captureFinished = true;
      this.update({ phase: fields[3] === 'DONE' ? (fields[2] === 'OPEN' ? 'OPEN_READY' : 'READY') : fields[3] === 'INVALID_SPAN' ? 'OPEN_READY' : 'FAILED',
        calibrationError: fields[3] === 'DONE' ? null : fields[3] === 'UNSTABLE' ? 'unstableReadings' : 'invalidSpan', mask: 0 });
      this.invalidate();
    }
  }
}
