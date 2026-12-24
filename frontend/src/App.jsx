import { lazy, Suspense, useEffect, useState, useSyncExternalStore } from 'react';
import { Badge, Button, Icon, Message, Metric, Modal, Panel, PatientIntake, SignalChart } from './components.jsx';
import { COLORS, FINGERS, validPatientId } from './protocol.js';
import { translator, translateError } from './i18n.js';
import { clearLocalSessions, localSessions, readPreference, savePreference } from './storage.js';
import { serialAvailable } from './glove.js';
const HandView = lazy(() => import('./HandView.jsx'));
const destinations = [['today', 'home'], ['live', 'hand'], ['session', 'play'], ['progress', 'chart'], ['settings', 'settings']];
const PAGE_COPY = {
  today: ['today', 'overview', 'overviewCaption'],
  live: ['liveVisualization', 'fingerSignals', 'allFingersCaption'],
  session: ['session', 'sessionCaption', 'timedExerciseHint'],
  progress: ['progress', 'progress', 'progressIntro'],
  settings: ['settings', 'settings', 'appSubtitle'],
  setup: ['setupPageEyebrow', 'setupTitle', 'setupIntro'],
};
const time = milliseconds => `${String(Math.floor(milliseconds / 60000)).padStart(2, '0')}:${String(Math.floor(milliseconds / 1000) % 60).padStart(2, '0')}`;
const number = value => value == null ? '—' : Number.isInteger(value) ? value : Number(value).toFixed(1);

export default function App({ glove, api, recorder }) {
  const state = useSyncExternalStore(glove.subscribe, glove.getSnapshot);
  const [page, setPage] = useState('today'), [modal, setModal] = useState(null), [prepared, setPrepared] = useState(null);
  const [language, setLanguage] = useState(() => readPreference('app_locale', 'system'));
  const [theme, setTheme] = useState(() => readPreference('theme_mode', 'system'));
  const [textSize, setTextSize] = useState(() => { const value = readPreference('text_size', 'normal'); return ['normal', 'large', 'xlarge'].includes(value) ? value : 'normal'; });
  const [contrast, setContrast] = useState(() => readPreference('high_contrast', 'standard') === 'high' ? 'high' : 'standard');
  const [toast, setToast] = useState(null), [windowSeconds, setWindow] = useState(30), [selected, setSelected] = useState(null);
  const t = translator(language);
  const live = glove.live;
  const data = live ? state.data : null;
  useEffect(() => {
    const media = matchMedia('(prefers-color-scheme: dark)');
    const apply = () => { document.documentElement.dataset.theme = theme === 'system' ? media.matches ? 'dark' : 'light' : theme; };
    apply(); media.addEventListener('change', apply); return () => media.removeEventListener('change', apply);
  }, [theme]);
  useEffect(() => { document.documentElement.lang = language === 'system' ? navigator.language.split('-')[0] : language; }, [language]);
  useEffect(() => { document.documentElement.dataset.textSize = textSize; }, [textSize]);
  useEffect(() => { document.documentElement.dataset.contrast = contrast; }, [contrast]);
  useEffect(() => {
    const warn = event => {
      if (state.connected || recorder.waiting || state.saving) { event.preventDefault(); event.returnValue = ''; }
    }; window.addEventListener('beforeunload', warn); return () => window.removeEventListener('beforeunload', warn);
  }, [state.connected, state.saving, recorder]);
  useEffect(() => { if (!toast) return; const timer = setTimeout(() => setToast(null), 12000); return () => clearTimeout(timer); }, [toast]);
  const run = async action => { try { return await action(); } catch (reason) { if (reason.code !== 'superseded') setToast(translateError(reason, t)); } };
  function preference(key, value, setter) { void run(() => { savePreference(key, value); setter(value); }); }
  function openConnection() { setModal(prepared ? 'connection' : 'intake'); }
  function connect() {
    // Calling connect here preserves the browser's user activation for requestPort.
    const connecting = glove.connect();
    void run(async () => {
      await connecting;
      if (glove.state.connected && prepared) {
        await glove.assign(prepared);
        setPrepared(null); setModal(null);
      }
    });
  }
  async function savePatient(profile) {
    if (glove.state.connected) { await glove.assign(profile); setPrepared(null); setModal(null); }
    else { setPrepared(profile); setModal('connection'); }
  }
  const mustAssign = state.connected && !state.patient;
  const showIntake = mustAssign || modal === 'intake';
  const average = data ? Math.round(data.fingers.reduce((a, b) => a + b, 0) / 5) : null;
  const shared = { state, glove, t, run };
  const copy = PAGE_COPY[page] || PAGE_COPY.today;
  const pageTitle = page === 'setup' ? t('setupTitle') : t(page);
  return <div className="app-shell">
    <a className="skip-link" href="#workspace">{t('skipToContent')}</a>
    <aside className="sidebar"><a className="brand" href="#today" onClick={() => setPage('today')} aria-label={t('appTitle')}>
      <span className="brand-mark"><Icon name="hand" size={28}/></span><span>Smart Glove<span className="brand-subtitle">{t('therapyWorkspace')}</span></span></a>
      <div className="nav-label">{t('appSubtitle')}</div><nav aria-label={t('appTitle')}>{destinations.map(([key, icon]) => <button key={key} className={`nav-item ${page === key ? 'active' : ''}`} onClick={() => setPage(key)} aria-current={page === key ? 'page' : undefined}>
        <Icon name={icon}/><span>{t(key)}</span>{page === key && <span className="nav-indicator"/>}</button>)}</nav>
      <div className="sidebar-bottom"><div className={`connection-card ${state.connected ? 'is-connected' : ''}`} aria-live="polite"><span className="device-icon"><Icon name="bluetooth" size={24}/></span><div><strong>Smart Glove</strong><span><i className={state.connected ? 'online' : ''}/>{t(state.connected ? 'connected' : 'notConnected')}</span></div></div>
        <p className="sidebar-footnote">Smart Glove<br/><span>{t('therapyWorkspace')}</span></p></div>
    </aside>
    <div className="workspace-wrap"><header className="topbar"><div className="breadcrumb">{t('appTitle')}<span>/</span><strong>{pageTitle}</strong></div><div className="topbar-actions">
      <Badge live={live}>{t(live ? 'liveSignal' : 'noSignal')}</Badge>
      <Button icon="bluetooth" variant={state.connected ? 'secondary' : 'primary'} disabled={state.connecting} onClick={() => state.connected ? void run(() => glove.disconnect()) : openConnection()}>{t(state.connecting ? 'webConnecting' : state.connected ? 'disconnectGlove' : 'connectGlove')}</Button></div></header>
      <main id="workspace" tabIndex="-1"><div className="page-heading"><div><p className="eyebrow"><span className="tiny-line"/>{t(copy[0])}</p>
        <h1>{t(copy[1])}</h1>
        <p className="page-caption">{t(copy[2])}</p></div>
        <span className="date-label">{new Date().toLocaleDateString(language === 'system' ? undefined : language, { day: 'numeric', month: 'short', year: 'numeric' })}</span></div>
        {(state.patient || recorder.waiting > 0) && <div className={`recording-strip ${recorder.delayed ? 'delayed' : ''}`} role="status"><span className="status-dot"/><span>{t(state.patient ? 'patientRecordingActive' : 'patientSavingReadings', { patientId: state.patient?.patientId })}{state.patient && <> · {state.patient.name}</>}</span><span className="strip-count">{recorder.waiting} {t('queued')}</span>{recorder.delayed && <Button busy={false} onClick={() => void recorder.flush()}>{t('retrySave')}</Button>}</div>}
        {recorder.delayed && <Message danger>{t('patientSaveDelayed')}</Message>}
        <Message danger>{t(state.connectionError)}</Message>
        {page === 'today' && <SetupGuide state={state} t={t} onConnect={openConnection} onPatient={() => setModal('intake')} onSetup={() => setPage('setup')} onExercise={() => setPage('session')}/>}
        {(page === 'today' || page === 'live') && <>
          <div className="metrics-grid"><Metric label={t('averageBend')} value={average} unit="/ 90" icon="hand" footnote={t('movementScale')}/>
            <Metric label={t('liveGrip')} value={data?.grip} unit="/ 1023" icon="pulse" footnote={t('gripHint')}/>
            <Metric label={t('elapsedTime')} value={time(state.sessionElapsed)} icon="clock" footnote={t(state.session ? 'sessionInProgress' : 'timedExercise')}/>
            <Metric label={t('readings')} value={recorder.active?.sequence ?? 0} icon="signal" footnote={t('currentVisit')}/></div>
          <div className="live-grid"><Panel className="hand-panel" title={t('liveHand')} eyebrow={t('movement')} action={<span className="small-tag">{t('leftHand')}</span>}>
            <Suspense fallback={<div className="hand-loading">{t('liveHand')}…</div>}><HandView data={data} selected={selected} onSelect={setSelected} t={t}/></Suspense>
            <div className="hand-footer"><Icon name="pulse" size={18}/><span>{t(data ? 'tapFinger' : 'noDeviceData')}</span></div>
          </Panel><Panel className="trends-panel" title={t('fingerReadings')} eyebrow={t('liveTrends')} action={<WindowPicker value={windowSeconds} onChange={setWindow} t={t}/>}>
            <p className="muted chart-caption">{t('graphCaption')}</p>
            <div className="finger-legend"><button className={selected === null ? 'selected' : ''} onClick={() => setSelected(null)} aria-pressed={selected === null}>{t('all')}</button>
              {FINGERS.map((finger, i) => <button style={{ '--finger': COLORS[i] }} key={finger} className={selected === i ? 'selected' : ''} onClick={() => setSelected(selected === i ? null : i)} aria-pressed={selected === i}><i/>{t(finger)}</button>)}</div>
            <SignalChart history={state.history} fingers={selected === null ? [0, 1, 2, 3, 4] : [selected]} windowSeconds={windowSeconds} now={state.now} t={t}/>
            <div className="chart-footnote"><span className={live ? 'live-text' : ''}><span className="status-dot"/>{t(live ? 'liveStream' : state.history.length ? 'signalPaused' : 'signalWaiting')}</span><span>{t('liveBendScale')}</span></div>
          </Panel></div>
          <div className="finger-grid">{FINGERS.map((finger, i) => <button className={`finger-card ${selected === i ? 'selected' : ''}`} style={{ '--finger': COLORS[i] }} key={finger} onClick={() => setSelected(selected === i ? null : i)} aria-pressed={selected === i} aria-label={`${t(finger)}: ${data?.fingers[i] ?? '—'} / 90`}>
            <div className="finger-card-top"><span><i/>{t(finger)}</span><span className="sensor-number">0{i + 1}</span></div><div className="finger-number">{data?.fingers[i] ?? '—'}<span>/ 90</span></div>
            <SignalChart history={state.history} fingers={[i]} windowSeconds={windowSeconds} now={state.now} mini t={t} label={t('fingerBend', { finger: t(finger) })}/>
          </button>)}</div>
          {page === 'today' && <section className="session-callout"><div className="callout-icon"><Icon name="play" size={30}/></div><div><h2>{t(state.session ? 'sessionInProgress' : 'startASession')}</h2><p>{t('timedExerciseHint')}</p></div><Button icon="arrow" variant="primary" onClick={() => setPage('session')}>{t(state.session ? 'viewSession' : 'startSession')}</Button></section>}
          <details className="controls-disclosure"><summary><Icon name="settings"/>{t('vibrationControls')}</summary><Haptics {...shared}/></details>
        </>}
        {page === 'session' && <><Session {...shared} data={data} onSettings={() => setPage('settings')} onConnect={openConnection} onSetup={() => setPage('setup')}/><div className="two-columns"><Haptics {...shared}/><Panel title={t('grip')} eyebrow={t('liveTrends')}><SignalChart history={state.history} fingers={['grip']} max={1023} windowSeconds={windowSeconds} now={state.now} t={t} label={t('gripHint')}/></Panel></div></>}
        {page === 'progress' && <Progress {...shared} api={api} language={language} windowSeconds={windowSeconds} setWindow={setWindow}/>}
        {page === 'settings' && <div className="settings-grid"><div className="settings-stack">
          <Panel title={t('appearance')} eyebrow={t('settings')} description={t('appearanceHint')}>
            <div className="setting-row"><span className="setting-label">{t('appearance')}</span><div className="segmented" aria-label={t('appearance')}>{['system', 'light', 'dark'].map(value => <button key={value} className={theme === value ? 'active' : ''} aria-pressed={theme === value} onClick={() => preference('theme_mode', value, setTheme)}>{t(`${value}Theme`)}</button>)}</div></div>
            <div className="setting-row"><span className="setting-label">{t('textSize')}</span><div className="segmented" aria-label={t('textSize')}>{[['normal', 'normalText'], ['large', 'largeText'], ['xlarge', 'extraLargeText']].map(([value, label]) => <button key={value} className={textSize === value ? 'active' : ''} aria-pressed={textSize === value} onClick={() => preference('text_size', value, setTextSize)}>{t(label)}</button>)}</div></div>
            <div className="setting-row"><span className="setting-label">{t('highContrast')}</span><div className="segmented" aria-label={t('highContrast')}>{[['standard', 'contrastOff'], ['high', 'contrastOn']].map(([value, label]) => <button key={value} className={contrast === value ? 'active' : ''} aria-pressed={contrast === value} onClick={() => preference('high_contrast', value, setContrast)}>{t(label)}</button>)}</div></div>
          </Panel>
          <Panel title={t('language')}><label className="field"><span>{t('language')}</span><select value={language} onChange={event => preference('app_locale', event.target.value, setLanguage)}><option value="system">{t('deviceLanguage')}</option><option value="en">English</option><option value="te">తెలుగు</option><option value="hi">हिन्दी</option></select></label></Panel>
          <Panel title={t('connection')} description={t('connectionHint')}><p className="muted">{t(state.connected ? 'connectedDevice' : 'webPairGloveHint')}</p><div className="button-row"><Button icon="bluetooth" onClick={() => state.connected ? void run(() => glove.disconnect()) : openConnection()}>{t(state.connected ? 'disconnectGlove' : 'connectGlove')}</Button></div>
            <details className="advanced-settings"><summary>{t('advancedSettings')}</summary><p className="field-help">{t('advancedSettingsHint')}</p>{state.connected && !state.supportsProtocol && <label className="checkbox-row"><input type="checkbox" checked={state.legacy} disabled={state.commandPending || !!state.session} onChange={event => void run(() => glove.setLegacy(event.target.checked))}/><span>{t('legacyFirmware')}<small>{t('legacyFirmwareHint')}</small></span></label>}</details></Panel>
          <Panel title={t('dataPrivacy')} description={t('dataPrivacyHint')}><p className="muted">{t('patientRecordingStorage')}</p><p className="muted">{t('patientSavingReadings')}</p></Panel>
        </div><div className="settings-stack"><Calibration {...shared}/><Haptics {...shared}/></div></div>}
        {page === 'setup' && <Setup {...shared} onBack={() => setPage('today')} onConnect={openConnection}/>}
        <footer className="workspace-footer"><span>Smart Glove <span className="footer-dot">·</span> {t('therapyWorkspace')}</span><span><span className="status-dot"/>{t(state.connected ? 'connected' : 'notConnected')}</span></footer>
      </main>
    </div>
    {showIntake && <Modal title={t('assignPatient')} onClose={mustAssign ? undefined : () => setModal(null)} closeLabel={t('close')}><PatientIntake api={api} initial={prepared} connected={state.connected} assigning={state.assigning} onSubmit={savePatient} onDisconnect={() => void run(async () => { await glove.disconnect(); setModal(null); })} t={t}/></Modal>}
    {!showIntake && modal === 'connection' && <Modal title={t('connectGlove')} onClose={() => setModal(null)} closeLabel={t('close')}><div className="connection-illustration"><Icon name="bluetooth" size={50}/><span className="connection-ring"/></div>
      <h3 className="connection-title">{t('connectCaption')}</h3>
      <ol className="connection-steps"><li><span>1</span><p>{t('connectStep1')}</p></li><li><span>2</span><p>{t('connectStep2')}</p></li><li><span>3</span><p>{t('connectStep3')}</p></li></ol>
      {prepared && <div className="prepared-patient"><Icon name="user"/><div><strong>{prepared.name}</strong><span>{prepared.patientId} · {t('patientReady')}</span></div></div>}
      {!serialAvailable() && <Message danger>{t('webSerialUnavailable')}</Message>}{state.connecting && <p className="muted connecting-hint">{t('connectingHint')}</p>}<Message danger>{t(state.connectionError)}</Message>
      <div className="modal-actions"><Button disabled={state.connecting} onClick={() => setModal('intake')}>{t('editPatientDetails')}</Button><Button variant="primary" icon="bluetooth" busy={state.connecting} disabled={!serialAvailable() || state.connecting} onClick={connect}>{t(state.connecting ? 'webConnecting' : 'chooseGlove')}</Button></div>
    </Modal>}
    {toast && <div className="toast" role="status"><span>{t(toast)}</span><button className="icon-button" aria-label={t('close')} onClick={() => setToast(null)}><Icon name="close" size={18}/></button></div>}
  </div>;
}

function SetupGuide({ state, t, onConnect, onPatient, onSetup, onExercise }) {
  const setupComplete = state.legacy || (!!state.firmware?.valid && state.phase === 'IDLE');
  const steps = [
    { key: 'stepConnect', hint: 'stepConnectHint', done: state.connected, action: onConnect, label: 'connectNow', icon: 'bluetooth', disabled: state.connecting },
    { key: 'stepPatient', hint: 'stepPatientHint', done: !!state.patient, action: onPatient, label: 'enterPatientDetails', icon: 'user', disabled: !state.connected || state.assigning },
    { key: 'stepSetup', hint: 'stepSetupHint', done: setupComplete, action: onSetup, label: 'openSetup', icon: 'hand', disabled: !state.connected || !state.patient },
    { key: 'stepExercise', hint: 'stepExerciseHint', done: !!state.session, action: onExercise, label: 'openExercise', icon: 'play', disabled: !state.connected || !state.patient || !setupComplete },
  ];
  const nextIndex = steps.findIndex(step => !step.done);
  return <Panel className="guide-panel" title={t('gettingStarted')} description={t('gettingStartedHint')}>
    <ol className="guide-steps">{steps.map((step, i) => {
      const status = step.done ? 'done' : i === nextIndex ? 'current' : 'upcoming';
      return <li key={step.key} className={`guide-step ${status}`} aria-current={i === nextIndex ? 'step' : undefined}>
        <span className="guide-number">{step.done ? <Icon name="check" size={22}/> : i + 1}</span>
        <div className="guide-copy"><strong>{t(step.key)}</strong><p>{t(step.hint)}</p></div>
        <span className="guide-status">{t(step.done ? 'stepDone' : i === nextIndex ? 'stepCurrent' : 'stepNext')}</span>
        {i === nextIndex && <Button variant="primary" icon={step.icon} disabled={step.disabled} onClick={step.action}>{t(step.label)}</Button>}
      </li>;
    })}</ol>
  </Panel>;
}

function Setup({ state, glove, t, run, onBack, onConnect }) {
  const setupSteps = [
    ['setupStepOpenTitle', 'setupStepOpenHint', 'hand'],
    ['setupStepBendTitle', 'setupStepBendHint', 'hand'],
    ['setupStepSaveTitle', 'setupStepSaveHint', 'check'],
  ];
  return <div className="setup-page">
    <Panel className="setup-intro-panel" title={t('setupTitle')} eyebrow={t('setupPageEyebrow')} description={t('setupIntro')}>
      {!state.connected && <Message>{t('setupNotConnected')}</Message>}
      {state.legacy && <Message>{t('setupLegacy')}</Message>}
      <div className="setup-steps">{setupSteps.map(([title, hint, icon], i) => <div className="setup-step-card" key={title}>
        <span className="setup-step-number">0{i + 1}</span><span className="setup-step-icon"><Icon name={icon} size={28}/></span>
        <h3>{t(title)}</h3><p>{t(hint)}</p>
      </div>)}</div>
      <p className="muted">{t('setupCalibrationHint')}</p>
      <div className="button-row"><Button icon="arrow" onClick={onBack}>{t('backToHome')}</Button>{!state.connected && <Button variant="primary" icon="bluetooth" onClick={onConnect}>{t('connectNow')}</Button>}</div>
    </Panel>
    <Calibration state={state} glove={glove} t={t} run={run} showSteps={false}/>
  </div>;
}

function WindowPicker({ value, onChange, t }) {
  return <div className="segmented compact" aria-label={t('liveTrends')}>{[30, 60, 300].map(seconds => <button key={seconds} className={value === seconds ? 'active' : ''} aria-pressed={value === seconds} onClick={() => onChange(seconds)}>{seconds === 30 ? '30s' : seconds === 60 ? t('oneMinute') : t('fiveMinutes')}</button>)}</div>;
}
function Haptics({ state, glove, t, run }) {
  const enabled = state.connected && !state.commandPending && state.phase === 'IDLE' && (!!state.firmware || state.legacy);
  const mask = state.legacy ? state.requestedMask : state.mask;
  return <Panel title={t('vibrationControls')} eyebrow={t('vibration')} action={<span className="small-tag">{t(state.mode === 'AUTO' ? 'automatic' : state.mode === 'MANUAL' ? 'manual' : 'unknown')}</span>}>
    <p className="muted">{t(state.legacy ? 'legacyUnconfirmed' : 'motorManualHint')}</p>
    <div className="button-row">{!state.legacy && <><Button disabled={!enabled} onClick={() => void run(() => glove.send('MODE:AUTO'))}>{t('automatic')}</Button><Button disabled={!enabled} onClick={() => void run(() => glove.send('MODE:MANUAL'))}>{t('manual')}</Button></>}
      <Button disabled={!enabled} onClick={() => void run(() => glove.send('VIB:ALL,1'))}>{t('allOn')}</Button>
      <Button variant="stop-button" icon="stop" disabled={!state.connected} onClick={() => void run(() => glove.send('VIB:ALL,0'))}>{t('allOff')}</Button></div>
    <div className="motor-list">{FINGERS.map((finger, i) => <div className="motor-row" key={finger}><span className="motor-label"><i style={{ background: COLORS[i] }}/>{t(finger)}</span><span className="motor-status">{t(state.mask === null ? 'unconfirmed' : state.mask & (1 << i) ? 'on' : 'off')}{state.commandPending && <small>{t('requestedState', { state: t(state.requestedMask & (1 << i) ? 'on' : 'off') })}</small>}</span>
      {!!(state.rearmMask & (1 << i)) && <Button disabled={!enabled} onClick={() => void run(() => glove.send(`VIB:${i + 1},0`))}>{t('releaseMotor', { finger: t(finger) })}</Button>}
      <button role="switch" aria-label={t(finger)} aria-checked={!!((mask ?? 0) & (1 << i))} className="switch" disabled={!enabled} onClick={() => void run(() => glove.send(`VIB:${i + 1},${(mask ?? 0) & (1 << i) ? 0 : 1}`))}><span/></button></div>)}</div>
    {state.commandPending && <div className="progress-line"/>}<Message>{t(state.commandMessage)}</Message><Message danger>{t(state.safetyMessage)}</Message>
  </Panel>;
}
function Calibration({ state, glove, t, run, showSteps = true }) {
  const active = ['OPEN', 'CLOSED', 'SAVING'].includes(state.phase);
  const enabled = state.connected && !!state.firmware && !state.commandPending && !state.session;
  const hint = { OPEN: 'holdOpen', CLOSED: 'holdBent', OPEN_READY: 'openCaptured', READY: 'positionsCaptured', SAVING: 'savingCalibration', FAILED: 'captureFailed', IDLE: state.firmware?.valid ? 'calibratedHint' : 'captureOpenHint' }[state.phase];
  const steps = [['captureOpen', 'setupStepOpenHint'], ['captureBent', 'setupStepBendHint'], ['saveCalibration', 'setupStepSaveHint']];
  const saved = !!state.firmware?.valid && state.phase === 'IDLE';
  return <Panel className="calibration-panel" title={t('gloveCalibration')} eyebrow={t('captureLabel')} action={<Icon name="hand" size={24}/>} description={t('calibrationIntro')}>
    {showSteps && <div className="calibration-steps">{steps.map(([key, detail], i) => {
      const complete = saved || (i === 0 && ['OPEN_READY', 'CLOSED', 'READY', 'SAVING'].includes(state.phase)) || (i === 1 && ['READY', 'SAVING'].includes(state.phase));
      const current = (i === 0 && state.phase === 'OPEN') || (i === 1 && ['OPEN_READY', 'CLOSED'].includes(state.phase)) || (i === 2 && ['READY', 'SAVING'].includes(state.phase));
      return <div key={key} className={`${complete ? 'complete' : ''} ${current ? 'current' : ''}`}><span>{complete ? <Icon name="check" size={18}/> : `0${i + 1}`}</span><p>{t(key)}</p><small>{t(detail)}</small></div>;
    })}</div>}
    <p className="muted calibration-status">{state.firmware ? t('firmwareStatus', { version: state.firmware.version, status: t(state.firmware.saved ? 'calibrationSaved' : 'calibrationNotSaved') }) : t(state.legacy ? 'calibrationNeedsUpgrade' : 'connectToCalibrate')}</p>
    <Message>{t(hint)}</Message>{state.session && <Message>{t('stopBeforeCalibration')}</Message>}{(active || state.commandPending) && <div className="progress-line"/>}
    <div className="button-row"><Button disabled={!enabled || active} onClick={() => void run(() => glove.send('CAL:OPEN'))}>{t('captureOpen')}</Button><Button disabled={!enabled || state.phase !== 'OPEN_READY'} onClick={() => void run(() => glove.send('CAL:CLOSED'))}>{t('captureBent')}</Button><Button variant="primary" disabled={!enabled || state.phase !== 'READY'} onClick={() => void run(() => glove.send('CAL:SAVE'))}>{t('saveCalibration')}</Button></div>
    <div className="button-row"><Button variant="text-button" disabled={!enabled || ['IDLE', 'SAVING'].includes(state.phase)} onClick={() => void run(() => glove.send('CAL:CANCEL'))}>{t('cancelCalibration')}</Button><Button variant="text-button" disabled={!enabled || active} onClick={() => void run(() => glove.send('CAL:RESET'))}>{t('resetCalibration')}</Button><Button variant="text-button" disabled={!state.connected || state.commandPending || state.legacy} onClick={() => void run(() => glove.send('STATUS'))}>{t('refreshStatus')}</Button></div>
    <Message danger>{t(state.calibrationError)}</Message><Message>{t(state.commandMessage)}</Message>
  </Panel>;
}
function Session({ state, glove, t, run, data, onSettings, onConnect, onSetup }) {
  const setupComplete = state.legacy || (!!state.firmware?.valid && state.phase === 'IDLE');
  const readiness = [
    { label: t(state.connected ? 'readyConnected' : 'notReadyConnected'), ok: state.connected },
    { label: t(state.patient ? 'readyPatient' : 'notReadyPatient'), ok: !!state.patient },
    { label: t(setupComplete ? 'readySetup' : 'notReadySetup'), ok: setupComplete },
    { label: t(data ? 'readyReadings' : 'waitingReadings'), ok: !!data },
  ];
  return <Panel className="session-panel" title={t('timedExercise')} action={<Badge live={!!state.session}>{t(state.session ? 'recording' : 'session')}</Badge>}>
    <div className="session-clock"><span>{t('elapsedTime')}</span><strong>{time(state.sessionElapsed)}</strong><p>{t(state.session ? 'sessionInProgress' : 'sessionHelp')}</p></div>
    <div className="readiness-panel"><h3>{t('readinessTitle')}</h3><ul className="readiness-list">{readiness.map(item => <li key={item.label} className={item.ok ? 'ready' : ''}><span className="readiness-icon"><Icon name={item.ok ? 'check' : 'pulse'} size={18}/></span>{item.label}</li>)}</ul>
      {!state.session && <p className="muted readiness-hint">{glove.canStart ? t('exerciseReadyHint') : !state.connected ? t('connectToBegin') : !setupComplete ? t('setupRequiredHint') : t('waitingForReadings')}</p>}</div>
    <div className="session-metrics"><Metric label={t('readings')} value={state.session?.count ?? 0} icon="signal"/><Metric label={t('maxGrip')} value={state.session?.count ? state.session.maxGrip : null} unit="/ 1023" icon="pulse"/><Metric label={t('averageMovement')} value={state.session?.count ? Math.floor(state.session.total / (state.session.count * 5)) : null} unit="/ 90" icon="hand"/></div>
    <div className="session-actions"><Button variant={state.session ? 'stop-button' : 'primary'} icon={state.session ? 'stop' : 'play'} disabled={state.saving || (!state.session && !glove.canStart)} onClick={() => state.session ? void run(() => glove.stopSession()) : glove.startSession()}>{t(state.saving ? 'saving' : state.session ? 'stopExercise' : 'startExercise')}</Button>
      {!state.connected && <Button icon="bluetooth" onClick={onConnect}>{t('connectNow')}</Button>}
      {state.connected && !setupComplete && !state.session && <Button icon="hand" onClick={onSetup}>{t('openSetup')}</Button>}
      {state.connected && !glove.canStart && !state.session && setupComplete && <Button onClick={onSettings}>{t('openSettings')}</Button>}</div>
    {!data && state.connected && <Message>{t('noSignal')}</Message>}<Message>{t(state.sessionMessage)}</Message>
  </Panel>;
}

function Progress({ state, api, t, run, language, windowSeconds, setWindow }) {
  const [tab, setTab] = useState('history');
  return <><div className="progress-tabs segmented" aria-label={t('progress')}>{[['history', 'patientHistory'], ['trends', 'liveTrends'], ['local', 'localSessionHistory']].map(([value, label]) => <button key={value} className={tab === value ? 'active' : ''} aria-pressed={tab === value} onClick={() => setTab(value)}>{t(label)}</button>)}</div>
    {tab === 'history' && <PatientHistory key={state.patient?.patientId ?? 'none'} state={state} api={api} t={t} language={language}/>}
    {tab === 'local' && <LocalHistory t={t} run={run} language={language}/>}
    {tab === 'trends' && <><div className="trends-toolbar"><WindowPicker value={windowSeconds} onChange={setWindow} t={t}/></div><div className="settings-stack">{[['fingerReadings', [0, 1, 2, 3, 4], 90], ['grip', ['grip'], 1023], ['averageBend', ['average'], 90]].map(([label, fingers, max]) => <Panel key={label} title={t(label)}><SignalChart history={state.history} fingers={fingers} max={max} windowSeconds={windowSeconds} now={state.now} t={t}/></Panel>)}</div></>}
  </>;
}
function PatientHistory({ state, api, t, language }) {
  const activeId = state.patient?.patientId;
  const [query, setQuery] = useState(activeId || ''), [loaded, setLoaded] = useState(null), [records, setRecords] = useState([]);
  const [busy, setBusy] = useState(false), [message, setMessage] = useState(null), [analysis, setAnalysis] = useState(null);
  const date = value => new Date(value).toLocaleString(language === 'system' ? undefined : language);
  async function action(task) {
    setBusy(true); setMessage(null);
    try { await task(); }
    catch (reason) {
      const mapped = { mail_not_configured: 'patientMailNotConfigured', mail_address_missing: 'patientMailMissingAddress' }[reason.code];
      setMessage(mapped || translateError(reason, t));
    }
    finally { setBusy(false); }
  }
  function load(event) {
    event?.preventDefault(); if (!validPatientId(query)) { setMessage('patientIdFormat'); return; }
    void action(async () => { setAnalysis(null); setLoaded(null); setRecords([]); const rows = await api.history(query); setRecords(rows); setLoaded(query); });
  }
  async function download(task, filename) {
    const blob = await task(), url = URL.createObjectURL(blob);
    const a = document.createElement('a'); a.href = url; a.download = filename; document.body.append(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(url), 10000);
  }
  return <><Panel title={t('patientHistory')} eyebrow={t('progress')} description={t('historyHelp')}>
    <form onSubmit={load} className="history-search"><label className="field"><span>{t('patientId')}</span><input value={query} maxLength="64" pattern="[A-Za-z0-9_.-]{1,64}" required disabled={!!activeId || busy} onChange={event => { setQuery(event.target.value); setLoaded(null); setRecords([]); setAnalysis(null); setMessage(null); }}/></label><Button type="submit" icon="chart" busy={busy} disabled={busy}>{t('loadPatientHistory')}</Button></form>
    <div className="button-row"><Button icon="download" disabled={busy || !loaded || !records.length} onClick={() => void action(async () => { await download(() => api.csv(loaded), `patient-${loaded}-hand-readings.csv`); setMessage('patientExportReady'); })}>{t('exportFile')}</Button>
      <Button icon="mail" disabled={busy || !loaded || !records.length} onClick={() => void action(async () => { const response = await api.mail(loaded); setMessage({ key: 'patientMailSent', mailAddress: response.mailAddress }); })}>{t('sendToMail')}</Button></div>
    <p className="field-help action-help">{t('exportHint')} {t('mailHint')}</p>
    {loaded && records.length > 0 && <p className="visits-count">{t('visitsFound', { count: records.length })}</p>}
    {busy && <div className="progress-line"/>}<Message>{t(message)}</Message>{loaded && !records.length && <p className="empty-state">{t('noPatientRecordings')}</p>}</Panel>
    {analysis && <Analysis value={analysis} t={t} date={date}/>}
    <div className="recordings-list">{records.map(record => <Panel key={record.id} title={date(record.startedAt)} action={<span className="small-tag">{record.readingCount} {t('readings')}</span>}>
      <p className="muted recording-id">{record.id}</p>{!record.endedAt && <Badge>{t('openRecording')}</Badge>}
      <div className="button-row"><Button icon="chart" disabled={busy} onClick={() => void action(async () => setAnalysis(await api.analysis(record.id, loaded)))}>{t('reanalyze')}</Button>
        <Button icon="download" disabled={busy} onClick={() => void action(async () => { await download(() => api.svg(record.id, loaded), `patient-${loaded}-recording-${record.id}-hand-animation.svg`); setMessage('animationExportReady'); })}>{t('exportHandAnimation')}</Button></div>
    </Panel>)}</div>
  </>;
}
function Analysis({ value, t, date }) {
  const { current, previous, exercises } = value;
  const rows = [
    ['readings', row => row.readingCount], ['calibratedReadings', row => row.calibratedReadingCount],
    ['elapsedTime', row => time(row.durationMs)], ['peakGripAdc', row => row.maxGrip],
    ['averageGripAdc', row => row.averageGrip], ['averageMovement', row => row.averageMovement],
    ...FINGERS.map((finger, i) => [finger, row => row.fingerAverages?.[i]]),
  ];
  const difference = previous == null ? null : Number(current.averageMovement ?? 0) - Number(previous.averageMovement ?? 0);
  const summary = difference === null ? t('analysisSummaryFirst') : difference > 0 ? t('analysisSummaryHigher', { difference: number(Math.abs(difference)) }) : difference < 0 ? t('analysisSummaryLower', { difference: number(Math.abs(difference)) }) : t('analysisSummarySame');
  return <Panel title={t('reanalysisTitle')}>
    <div className="analysis-summary"><div><span className="analysis-summary-label">{t('analysisSummaryTitle')}</span><strong>{number(current.averageMovement)}<span>/ 90</span></strong></div><p>{summary}</p></div>
    <p className="muted">{t('analysisCalibrationHint')}</p><div className="table-scroll"><table><thead><tr><th scope="col">{t('movement')}</th><th scope="col">{t('currentRecording')}<small>{date(current.startedAt)}</small></th>{previous && <th scope="col">{t('previousRecording')}<small>{date(previous.startedAt)}</small></th>}</tr></thead>
    <tbody>{rows.map(([label, read]) => <tr key={label}><th scope="row">{t(label)}</th><td>{typeof read(current) === 'string' ? read(current) : number(read(current))}</td>{previous && <td>{typeof read(previous) === 'string' ? read(previous) : number(read(previous))}</td>}</tr>)}</tbody></table></div>
    {!!exercises?.length && <><h3>{t('timedExercise')}</h3>{exercises.map(exercise => <div className="exercise-row" key={exercise.id}><span>{date(exercise.startTime)}</span><span>{time(exercise.duration * 1000)} · {exercise.readingCount} {t('readings')} · {t('maxGrip')}: {exercise.maxGrip} / 1023</span></div>)}</>}
  </Panel>;
}
function LocalHistory({ t, run, language }) {
  const [sessions, setSessions] = useState(localSessions), [confirming, setConfirming] = useState(false);
  return <Panel title={t('localSessionHistory')} description={t('localHistoryHelp')} action={<Button disabled={!sessions.length} onClick={() => setConfirming(true)}>{t('clearHistory')}</Button>}>
    {sessions.length > 0 && <p className="visits-count">{t('completedSessions', { count: sessions.length })}</p>}
    {!sessions.length ? <p className="empty-state">{t('noSessions')}</p> : <div className="table-scroll"><table><thead><tr>{['session', 'elapsedTime', 'maxGrip', 'averageMovement', 'readings'].map(key => <th key={key} scope="col">{t(key)}</th>)}</tr></thead><tbody>{sessions.map(row => <tr key={row.id}><td>{new Date(row.startTime).toLocaleString(language === 'system' ? undefined : language)}</td><td>{time(row.duration * 1000)}</td><td>{row.maxGrip}</td><td>{row.averageMovement}</td><td>{row.readingCount}</td></tr>)}</tbody></table></div>}
    {confirming && <Modal title={t('clearHistoryDialogTitle')} onClose={() => setConfirming(false)} closeLabel={t('close')}>
      <p className="muted modal-intro">{t('clearHistoryConfirm')}</p>
      <div className="modal-actions"><Button onClick={() => setConfirming(false)}>{t('keepHistory')}</Button><Button variant="stop-button" onClick={() => { setConfirming(false); void run(() => { clearLocalSessions(); setSessions([]); }); }}>{t('clearHistory')}</Button></div>
    </Modal>}
  </Panel>;
}
