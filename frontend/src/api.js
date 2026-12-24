export class ApiError extends Error {
  constructor(status, code) { super(code || `HTTP ${status}`); this.status = status; this.code = code; }
}

export class PatientApi {
  constructor(base = '') { this.base = base.replace(/\/$/, ''); }
  async request(path, body, { method = 'POST', mime, timeout = 20000 } = {}) {
    let response;
    try {
      response = await fetch(`${this.base}/api/${path}`, {
        method, headers: { 'Content-Type': 'application/json', ...(mime ? { Accept: mime } : {}) },
        body: JSON.stringify(body), signal: AbortSignal.timeout(timeout),
      });
    } catch { throw new ApiError(0, 'patientStartConnectionFailed'); }
    if (!response.ok) {
      let code;
      try { code = (await response.json()).error; } catch { /* Proxy may return HTML. */ }
      throw new ApiError(response.status, code === 'database_unavailable' ? 'patientDatabaseUnavailable'
        : [502, 504].includes(response.status) ? 'patientStartConnectionFailed' : code);
    }
    if (mime) {
      if (response.headers.get('content-type')?.split(';')[0] !== mime) throw new ApiError(response.status, 'patientExportFailed');
      return response.blob();
    }
    if (response.status === 204) return null;
    const text = await response.text();
    return text ? JSON.parse(text) : null;
  }
  async lookup(patientId) { return (await this.request('patient-profile', { patientId })).profile; }
  async open(recording, profile) {
    const { patientId, ...details } = profile;
    const send = () => this.request(`recordings/${recording.id}`, { patientId, profile: details }, { method: 'PUT', timeout: 30000 });
    try { return await send(); } catch (error) { if (error.status !== 0 && ![502, 504].includes(error.status)) throw error; return send(); }
  }
  append(recording, readings) { return this.request(`recordings/${recording.id}/readings`, { patientId: recording.patientId, readings }); }
  end(recording) { return this.request(`recordings/${recording.id}/end`, { patientId: recording.patientId }, { method: 'PUT' }); }
  exercise(recording, session) {
    return this.request(`recordings/${recording.id}/exercises/${session.id}`, {
      patientId: recording.patientId, startedAt: session.startTime, durationSeconds: session.duration,
      maxGrip: session.maxGrip, averageMovement: session.averageMovement, readingCount: session.readingCount,
    }, { method: 'PUT' });
  }
  async history(patientId) { return (await this.request('patient-history', { patientId })).recordings; }
  analysis(recording, patientId) { return this.request(`recordings/${recording}/analysis`, { patientId }); }
  csv(patientId) { return this.request('patient-export', { patientId }, { mime: 'text/csv', timeout: 60000 }); }
  svg(recording, patientId) { return this.request(`recordings/${recording}/animation.svg`, { patientId }, { mime: 'image/svg+xml', timeout: 60000 }); }
  mail(patientId) { return this.request('patient-mail', { patientId }, { timeout: 60000 }); }
}

export class PatientRecorder {
  batches = []; active = null; delayed = false; writing = null;
  constructor(api, notify = () => {}) { this.api = api; this.notify = notify; }
  get waiting() { return this.batches.reduce((count, batch) => count + batch.readings.length, 0); }
  activate(ref) {
    this.active = { ref, readings: [], sequence: 0, ended: false };
    this.batches.push(this.active); this.ensureTimer(); this.notify();
  }
  add(sample, calibrated) {
    if (!this.active) return true;
    if (this.waiting >= 10000) return false;
    this.active.readings.push({ sequence: ++this.active.sequence, capturedAt: new Date(sample.timestamp).toISOString(), fingers: [...sample.fingers], grip: sample.grip, calibrated });
    return this.waiting < 10000;
  }
  sealDraft(ref) { this.batches.push({ ref, readings: [], ended: true }); this.ensureTimer(); void this.flush(); }
  end() { if (this.active) this.active.ended = true; this.active = null; void this.flush(); }
  ensureTimer() { this.timer ??= setInterval(() => void this.flush(), 1000); }
  flush() {
    if (this.writing) return this.writing;
    this.writing = Promise.resolve().then(async () => {
      try {
        while (this.batches.length) {
          const batch = this.batches[0];
          if (batch.readings.length) {
            const readings = batch.readings.slice(0, 100);
            await this.api.append(batch.ref, readings); batch.readings.splice(0, readings.length);
          } else if (batch.ended) { await this.api.end(batch.ref); this.batches.shift(); }
          else break;
        }
        this.delayed = false;
      } catch { this.delayed = true; }
      finally {
        this.writing = null;
        if (!this.batches.length) { clearInterval(this.timer); this.timer = null; }
        this.notify();
      }
    });
    return this.writing;
  }
}
