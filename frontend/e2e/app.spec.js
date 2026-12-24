import { expect, test } from '@playwright/test';

async function simulateGlove(page) {
  await page.addInitScript(() => {
    localStorage.setItem('smart_glove.theme_mode', JSON.stringify('dark'));
    localStorage.setItem('smart_glove.app_locale', JSON.stringify('en'));
    const encoder = new TextEncoder();
    let input, timer;
    window.gloveWrites = []; window.gloveSamples = [12, 28, 40, 56, 75, 642];
    window.glovePhase = 'IDLE'; window.gloveMode = 'AUTO'; window.gloveMask = 0; window.gloveValid = true;
    const push = text => { try { input?.enqueue(encoder.encode(text + '\n')); } catch {} };
    window.pauseGlove = () => clearInterval(timer);
    const port = {
      async open() {
        this.readable = new ReadableStream({ start(controller) { input = controller; }, cancel() { clearInterval(timer); } });
        this.writable = new WritableStream({ write(bytes) {
          const command = new TextDecoder().decode(bytes); window.gloveWrites.push(command);
          const match = /^<Q:(\d+):(.+)>$/.exec(command); if (!match) return;
          const [, id, payload] = match;
          if (payload === 'STATUS') push('ACK,' + id + ',STATUS,3.0,' + window.gloveMode + ',' + (window.gloveValid ? 1 : 0) + ',' + window.glovePhase + ',1,' + window.gloveMask);
          else if (payload.startsWith('VIB:')) {
            const [target, state] = payload.slice(4).split(','); const bits = target === 'ALL' ? 31 : 1 << (Number(target) - 1);
            window.gloveMask = state === '1' ? window.gloveMask | bits : window.gloveMask & ~bits; window.gloveMode = 'MANUAL';
            push('ACK,' + id + ',VIB,' + target + ',' + state + ',' + window.gloveMask);
          } else if (payload.startsWith('MODE:')) {
            window.gloveMode = payload.slice(5); window.gloveMask = 0; push('ACK,' + id + ',MODE,' + window.gloveMode + ',0');
          } else if (payload === 'CAL:OPEN' || payload === 'CAL:CLOSED') {
            const phase = payload.slice(4); window.glovePhase = phase; push('ACK,' + id + ',CAL,' + phase + ',STARTED');
            setTimeout(() => { window.glovePhase = phase === 'OPEN' ? 'OPEN_READY' : 'READY'; push('EVT,CAL,' + phase + ',DONE'); }, 150);
          } else if (payload === 'CAL:SAVE') { window.glovePhase = 'IDLE'; window.gloveValid = true; push('ACK,' + id + ',CAL,SAVED'); }
          else if (payload === 'CAL:RESET') { window.glovePhase = 'IDLE'; window.gloveValid = false; push('ACK,' + id + ',CAL,RESET'); }
          else if (payload === 'CAL:CANCEL') { window.glovePhase = 'IDLE'; push('ACK,' + id + ',CAL,CANCELLED'); }
        } });
        let n = 0; timer = setInterval(() => {
          n++; const samples = window.gloveSamples.map((value, i) => i === 5 ? value : Math.max(0, Math.min(90, value + Math.round(Math.sin(n / 8 + i) * 8))));
          push(samples.join(','));
        }, 100);
      },
      async close() { clearInterval(timer); },
    };
    Object.defineProperty(navigator, 'serial', { configurable: true, value: { async requestPort(options) { window.serialOptions = options; return port; } } });
  });
  const requests = [];
  await page.route('**/api/**', async route => {
    const request = route.request(), path = new URL(request.url()).pathname;
    const body = request.postDataJSON(); requests.push({ path, body, method: request.method() });
    if (path === '/api/patient-profile') return route.fulfill({ json: { profile: null } });
    if (path === '/api/patient-history') return route.fulfill({ json: { recordings: [{ id: '3632fb96-6540-4365-b69a-e4672989104a', startedAt: '2026-12-23T12:00:00.000Z', endedAt: '2026-12-23T12:01:00.000Z', readingCount: 100 }] } });
    if (path.endsWith('/analysis')) {
      const current = { id: 'visit', startedAt: '2026-12-23T12:00:00.000Z', endedAt: '2026-12-23T12:01:00.000Z', readingCount: 100, calibratedReadingCount: 100, durationMs: 60000, maxGrip: 642, averageGrip: 500, averageMovement: 42, fingerAverages: [12, 28, 40, 56, 75] };
      return route.fulfill({ json: { current, previous: { ...current, readingCount: 90, averageMovement: 35 }, exercises: [] } });
    }
    if (path === '/api/patient-export') return route.fulfill({ contentType: 'text/csv', body: 'patient_id,thumb,index,middle,ring,pinky\nPAT-TEST,12,28,40,56,75\n' });
    if (path.endsWith('/animation.svg')) return route.fulfill({ contentType: 'image/svg+xml', body: '<svg xmlns="http://www.w3.org/2000/svg"><text y="20">Test recording</text></svg>' });
    if (path === '/api/patient-mail') return route.fulfill({ json: { mailAddress: 'patient@example.test' } });
    return route.fulfill({ status: 204 });
  });
  return requests;
}
async function connect(page) {
  await page.getByRole('button', { name: 'Connect Glove', exact: true }).click();
  const dialog = page.getByRole('dialog');
  await dialog.locator('input[name=patientId]').fill('PAT-TEST');
  for (const [name, value] of Object.entries({ name: 'Test patient', phone: '9876543210', area: 'Test area', city: 'Hyderabad', state: 'Telangana', mailAddress: 'patient@example.test' })) await dialog.locator('input[name=' + name + ']').fill(value);
  await dialog.getByRole('button', { name: 'Continue to glove', exact: true }).click();
  await dialog.getByRole('button', { name: 'Choose paired glove', exact: true }).click();
  await expect(dialog).not.toBeVisible();
  await expect(page.getByText('Recording for patient PAT-TEST', { exact: false })).toBeVisible();
  await expect.poll(() => page.locator('.trends-panel path[data-finger="0"]').getAttribute('d')).toContain('M');
}

test('desktop renders hand, themes, translations and empty five-finger signals', async ({ page }) => {
  const errors = []; page.on('pageerror', error => errors.push(error.message));
  await page.goto('/');
  await expect(page.getByRole('heading', { name: 'Your recovery, in motion.' })).toBeVisible();
  await expect(page.locator('.finger-card')).toHaveCount(5);
  await expect(page.locator('.hand-canvas canvas')).toBeVisible();
  await page.waitForFunction(() => { const canvas = document.querySelector('.hand-canvas canvas'); return canvas?.width > 0; });
  await expect(page.getByText('3D view unavailable.', { exact: false })).toHaveCount(0);
  await page.screenshot({ path: 'test-results/desktop-disconnected.png', fullPage: true });
  await page.getByRole('button', { name: 'Settings', exact: true }).click();
  await page.getByRole('button', { name: 'Light', exact: true }).click();
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'light');
  await page.getByRole('combobox', { name: 'Language', exact: true }).selectOption('te');
  await expect(page.locator('html')).toHaveAttribute('lang', 'te');
  await page.locator('select').selectOption('hi'); await expect(page.locator('html')).toHaveAttribute('lang', 'hi');
  await page.locator('select').selectOption('en');
  await page.getByRole('button', { name: 'Dark', exact: true }).click();
  await page.getByRole('button', { name: 'Live', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Five fingers. One live view.' })).toBeVisible();
  expect(errors).toEqual([]);
});

test('five serial traces, timed session, haptics, calibration and existing exports', async ({ page }) => {
  const requests = await simulateGlove(page); const errors = []; page.on('pageerror', reason => errors.push(reason.message));
  await page.goto('/'); await connect(page);
  expect(await page.evaluate(() => window.serialOptions)).toEqual({ filters: [{ bluetoothServiceClassId: 0x1101 }] });
  await expect.poll(() => page.locator('.trends-panel path').evaluateAll(nodes => new Set(nodes.map(node => node.getAttribute('d'))).size)).toBe(5);
  await page.screenshot({ path: 'test-results/desktop-live.png', fullPage: true });
  await page.getByRole('button', { name: 'Index', exact: true }).click();
  await expect(page.locator('.trends-panel path')).toHaveCount(1);
  await expect(page.locator('.trends-panel path')).toHaveAttribute('data-finger', '1');
  await page.getByRole('button', { name: 'All', exact: true }).click();
  await page.getByRole('button', { name: 'Session', exact: true }).click();
  const start = page.getByRole('button', { name: 'Start exercise', exact: true }); await expect(start).toBeEnabled(); await start.click();
  await expect(page.getByRole('button', { name: 'Stop exercise', exact: true })).toBeEnabled();
  await expect.poll(() => page.locator('.session-metrics .metric').first().locator('.metric-value').innerText()).not.toBe('0');
  await page.getByRole('button', { name: 'Stop exercise', exact: true }).click();
  await expect.poll(() => requests.filter(request => request.path.includes('/exercises/')).length).toBe(1);
  expect(requests.find(request => request.path.includes('/exercises/')).body.readingCount).toBeGreaterThan(0);
  await page.getByRole('switch', { name: 'Thumb', exact: true }).click(); await expect(page.getByRole('switch', { name: 'Thumb', exact: true })).toBeChecked();
  await page.getByRole('button', { name: 'All off', exact: true }).click(); await expect(page.getByRole('switch', { name: 'Thumb', exact: true })).not.toBeChecked();
  await page.getByRole('button', { name: 'Settings', exact: true }).click();
  await page.getByRole('button', { name: 'Capture open hand', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Capture bent hand', exact: true })).toBeEnabled();
  await page.getByRole('button', { name: 'Capture bent hand', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Save calibration', exact: true })).toBeEnabled();
  await page.getByRole('button', { name: 'Save calibration', exact: true }).click();
  await expect(page.getByText('Both positions captured. Save to apply.')).toHaveCount(0);
  await page.getByRole('button', { name: 'Progress', exact: true }).click();
  await page.getByRole('button', { name: 'Load recordings', exact: true }).click();
  await page.getByRole('button', { name: 'Reanalyze', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Recording analysis', exact: true })).toBeVisible();
  await expect(page.getByRole('columnheader', { name: 'Previous recording', exact: false })).toBeVisible();
  const csv = page.waitForEvent('download'); await page.getByRole('button', { name: 'Export CSV', exact: true }).click();
  expect((await csv).suggestedFilename()).toBe('patient-PAT-TEST-hand-readings.csv');
  const svg = page.waitForEvent('download'); await page.getByRole('button', { name: 'Export hand animation', exact: true }).click();
  expect((await svg).suggestedFilename()).toContain('PAT-TEST-recording-');
  await page.getByRole('button', { name: 'Send to mail', exact: true }).click(); await expect(page.getByText('CSV and hand animation SVG report sent to patient@example.test.')).toBeVisible();
  await expect.poll(() => requests.filter(request => request.path.endsWith('/readings')).length).toBeGreaterThan(0);
  const batches = requests.filter(request => request.path.endsWith('/readings'));
  expect(batches.every(request => request.body.patientId === 'PAT-TEST' && request.body.readings.every(row => row.fingers.length === 5))).toBe(true);
  await page.getByRole('button', { name: 'Disconnect Glove', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Connect Glove', exact: true })).toBeEnabled();
  await expect.poll(() => requests.filter(request => request.path.endsWith('/end')).length).toBe(1);
  expect(errors).toEqual([]);
});

test('mobile has five fingers, no overflow and stops on signal loss', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 }); await page.emulateMedia({ reducedMotion: 'reduce' });
  await simulateGlove(page); await page.goto('/'); await connect(page);
  await expect(page.locator('.finger-card')).toHaveCount(5);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await page.screenshot({ path: 'test-results/mobile-live.png', fullPage: true });
  await page.getByRole('button', { name: 'Session', exact: true }).click(); await page.getByRole('button', { name: 'Start exercise', exact: true }).click();
  await expect.poll(() => page.locator('.session-metrics .metric').first().locator('.metric-value').innerText()).not.toBe('0');
  await page.evaluate(() => window.pauseGlove());
  await expect(page.getByRole('button', { name: 'Stop exercise', exact: true })).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Start exercise', exact: true })).toBeDisabled();
  await expect(page.getByText('Recording interrupted.', { exact: false })).toBeVisible();
  await page.getByRole('button', { name: 'Disconnect Glove', exact: true }).click();
});

test('Flutter worker retirement preserves patient storage and unrelated caches', async ({ page }) => {
  await page.goto('/');
  const saved = JSON.stringify([JSON.stringify({ id: 'earlier', startTime: '2026-12-20T12:00:00.000Z', duration: 12, readingCount: 120, maxGrip: 500, averageMovement: 30 })]);
  await page.evaluate(async value => {
    localStorage.setItem('flutter.rehab_sessions', value);
    await Promise.all(['flutter-app-cache', 'flutter-temp-cache', 'flutter-app-manifest', 'unrelated-app-cache'].map(name => caches.open(name)));
    await navigator.serviceWorker.register('/flutter_service_worker.js');
  }, saved);
  await expect.poll(() => page.evaluate(async () => (await navigator.serviceWorker.getRegistrations()).length)).toBe(0);
  const remaining = await page.evaluate(async () => ({ caches: await caches.keys(), sessions: localStorage.getItem('flutter.rehab_sessions') }));
  expect(remaining.caches).toContain('unrelated-app-cache'); expect(remaining.caches).not.toContain('flutter-app-cache');
  expect(remaining.sessions).toBe(saved);
  await page.getByRole('button', { name: 'Progress', exact: true }).click();
  await page.getByRole('button', { name: 'Earlier local sessions', exact: true }).click();
  await expect(page.getByRole('cell', { name: '120', exact: true })).toBeVisible();
});
