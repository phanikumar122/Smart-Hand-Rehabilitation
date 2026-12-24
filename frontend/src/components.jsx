import { useEffect, useId, useRef, useState } from 'react';
import { chartPaths, COLORS, FINGERS, validPatientId } from './protocol.js';
import { translateError } from './i18n.js';

export function Icon({ name, size = 20, ...props }) {
  const paths = {
    home: <><path d="m3 10 9-7 9 7v10a1 1 0 0 1-1 1h-5v-7H9v7H4a1 1 0 0 1-1-1Z" /></>,
    hand: <><path d="M8 13V5a1.5 1.5 0 0 1 3 0v6-8a1.5 1.5 0 0 1 3 0v8-6a1.5 1.5 0 0 1 3 0v7-4a1.5 1.5 0 0 1 3 0v7c0 4-2.5 7-6.5 7H12c-3 0-4-1.5-5.5-3.5L3 14a1.8 1.8 0 0 1 2.6-2.4L8 14" /></>,
    play: <><circle cx="12" cy="12" r="9"/><path d="m10 8 6 4-6 4Z"/></>,
    chart: <><path d="M3 3v18h18M6 15l4-5 4 3 6-8"/><path d="M16 5h4v4"/></>,
    settings: <><path d="M4 7h9m4 0h3M4 17h3m4 0h9"/><circle cx="15" cy="7" r="2"/><circle cx="9" cy="17" r="2"/></>,
    bluetooth: <path d="m7 7 10 10-5 5V2l5 5L7 17"/>,
    arrow: <path d="M4 12h16m-6-6 6 6-6 6"/>,
    close: <path d="m6 6 12 12M6 18 18 6"/>,
    pulse: <path d="M2 12h5l3-8 4 16 3-8h5"/>,
    clock: <><circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/></>,
    check: <path d="m5 12 4 4L19 6"/>,
    download: <><path d="M12 3v12m-5-5 5 5 5-5M4 16v5h16v-5"/></>,
    user: <><circle cx="12" cy="7" r="4"/><path d="M4 21v-3a8 8 0 0 1 16 0v3"/></>,
    stop: <rect x="6" y="6" width="12" height="12" rx="2"/>,
    signal: <><path d="M4 20v-3m5 3v-7m5 7V9m5 11V4"/></>,
    moon: <path d="M21 13a9 9 0 1 1-10-10 7 7 0 0 0 10 10Z"/>,
    mail: <><rect x="3" y="5" width="18" height="14" rx="2"/><path d="m3 6 9 7 9-7"/></>,
  };
  return <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" {...props}>{paths[name] || paths.pulse}</svg>;
}
export function Button({ children, icon, className = '', variant = 'secondary', busy = false, ...props }) {
  return <button className={`button ${variant} ${className}`} aria-busy={busy || undefined} {...props}>
    {busy ? <span className="button-spinner" aria-hidden="true"/> : icon && <Icon name={icon}/>}<span>{children}</span>
  </button>;
}
export function Badge({ live, children }) { return <span className={`badge ${live ? 'live' : ''}`}><span className="status-dot"/>{children}</span>; }
export function Message({ children, danger = false }) { return children ? <div className={`message ${danger ? 'danger' : ''}`} role={danger ? 'alert' : 'status'}>{children}</div> : null; }
export function Panel({ title, eyebrow, description, action, children, className = '' }) {
  return <section className={`panel ${className}`}>
    <div className="panel-heading"><div>{eyebrow && <p className="eyebrow">{eyebrow}</p>}<h2>{title}</h2></div>{action}</div>
    {description && <p className="panel-description">{description}</p>}
    {children}
  </section>;
}
export function Metric({ label, value, unit, icon, footnote }) {
  return <div className="metric"><div className="metric-label">{label}<Icon name={icon}/></div><div className="metric-value">{value ?? '—'}<span>{unit}</span></div>{footnote && <p>{footnote}</p>}</div>;
}
export function Modal({ title, onClose, closeLabel = 'Close', children }) {
  const ref = useRef(null), titleId = useId();
  useEffect(() => { const dialog = ref.current; dialog.showModal(); return () => dialog.close(); }, []);
  return <dialog ref={ref} aria-labelledby={titleId} onCancel={event => { event.preventDefault(); onClose?.(); }}>
    <div className="modal-heading"><h2 id={titleId}>{title}</h2>{onClose && <button className="icon-button" onClick={onClose} aria-label={closeLabel}><Icon name="close"/></button>}</div>{children}
  </dialog>;
}

export function SignalChart({ history, fingers = [0, 1, 2, 3, 4], windowSeconds = 30, mini = false, max = 90, now, t, label }) {
  const paths = useRef([]), latest = useRef(null);
  latest.current = { history, fingers, windowSeconds, now };
  const height = mini ? 52 : 188, width = mini ? 300 : 900;
  const labelId = useId();
  const latestSample = history?.at(-1) ?? null;
  useEffect(() => {
    let frame, previous = 0; const reduced = matchMedia('(prefers-reduced-motion: reduce)');
    const draw = time => {
      if (time - previous >= (reduced.matches ? 200 : 32)) {
        previous = time; const props = latest.current;
        const clock = props.history.length && Date.now() - props.history.at(-1).timestamp < 1500 ? Date.now() : props.now;
        props.fingers.forEach((finger, i) => paths.current[i]?.setAttribute('d', chartPaths(props.history, finger, clock, props.windowSeconds * 1000, width, height, max)));
      }
      frame = requestAnimationFrame(draw);
    }; frame = requestAnimationFrame(draw); return () => cancelAnimationFrame(frame);
  }, [height, width, max]);
  const valueFor = finger => {
    if (!latestSample) return '—';
    if (finger === 'grip') return latestSample.grip;
    if (finger === 'average') return Math.round(latestSample.fingers.reduce((a, b) => a + b, 0) / 5);
    return latestSample.fingers[finger];
  };
  const nameFor = finger => typeof finger === 'number' ? t(FINGERS[finger]) : finger === 'average' ? t('averageBend') : t(finger);
  return <div className={`signal-chart ${mini ? 'mini-chart' : ''}`} role="img" aria-label={label || t('graphCaption')}>
    {!mini && <div className="chart-scale">{[max, max * 2 / 3, max / 3, 0].map(value => <span key={value}>{Math.round(value)}</span>)}</div>}
    <div className="chart-content"><svg viewBox={`0 0 ${width} ${height}`} preserveAspectRatio="none" aria-labelledby={labelId}>
      <title id={labelId}>{label || t('graphCaption')}</title>
      {!mini && [0, 1, 2, 3].map(i => <line key={i} x1="0" x2={width} y1={i * height / 3} y2={i * height / 3} className="grid-line" vectorEffect="non-scaling-stroke"/>)}
      {fingers.map((finger, i) => <path key={finger} data-finger={finger} ref={node => { paths.current[i] = node; }}
        d={chartPaths(history, finger, now, windowSeconds * 1000, width, height, max)} fill="none" stroke={COLORS[finger] || COLORS[1]} strokeWidth={mini ? 1.8 : 2.2} vectorEffect="non-scaling-stroke" strokeLinecap="round" strokeLinejoin="round"/>)}
    </svg>{!mini && <div className="chart-times"><span>−{windowSeconds}s</span><span>−{Math.round(windowSeconds * 2 / 3)}s</span><span>−{Math.round(windowSeconds / 3)}s</span><span>0s</span></div>}
      {!mini && latestSample && <div className="chart-current-values" aria-hidden="true">{fingers.map(finger => <span key={finger} style={{ '--finger': COLORS[finger] || COLORS[1] }}><i/>{nameFor(finger)}<strong>{valueFor(finger)}</strong></span>)}</div>}
    </div>
    {!mini && !history.length && <div className="chart-empty"><Icon name="pulse" size={30}/><span>{t('noReadings')}</span></div>}
  </div>;
}

const required = ['name', 'phone', 'area', 'city', 'state', 'mailAddress'];
const contactFields = ['name', 'phone', 'area', 'city', 'state'];
const optional = ['familyMemberName', 'familyMemberPhone', 'physiotherapistName', 'physiotherapistPhone', 'previousDoctorName'];
const labels = { name: 'patientName', phone: 'patientPhone', area: 'patientArea', city: 'patientCity', state: 'patientState' };
const emptyProfile = () => Object.fromEntries(['patientId', ...required, ...optional].map(key => [key, '']));
export function PatientIntake({ api, initial, connected, assigning, onSubmit, onDisconnect, t }) {
  const [profile, setProfile] = useState(() => ({ ...emptyProfile(), ...initial }));
  const [busy, setBusy] = useState(false), [message, setMessage] = useState(null);
  async function lookup() {
    if (!validPatientId(profile.patientId)) { setMessage('patientIdFormat'); return; }
    setBusy(true); setMessage(null);
    try {
      const found = await api.lookup(profile.patientId);
      setProfile({ ...emptyProfile(), ...(found || {}), patientId: profile.patientId });
      if (!found) setMessage('patientProfileNotFound');
    } catch (reason) { setMessage(translateError(reason, t)); }
    finally { setBusy(false); }
  }
  async function submit(event) {
    event.preventDefault(); setBusy(true); setMessage(null);
    const clean = Object.fromEntries(Object.entries(profile).map(([key, value]) => [key, typeof value === 'string' ? value.trim() || null : value]));
    if ((clean.familyMemberPhone && !clean.familyMemberName) || (clean.physiotherapistPhone && !clean.physiotherapistName)) { setMessage('patientContactNeedsName'); setBusy(false); return; }
    try { await onSubmit(clean); }
    catch (reason) { setMessage(reason.code === 'profile_conflict' || reason.code === 'intake_conflict' ? 'patientProfileConflict' : reason.status === 403 ? 'patientStartAccessDenied' : reason.code ? translateError(reason, t) : 'patientStartFailed'); }
    finally { setBusy(false); }
  }
  function field(key, { hint, placeholder, describedBy } = {}) {
    const phone = key.toLowerCase().includes('phone'), mail = key === 'mailAddress';
    return <label className="field" key={key}><span>{t(labels[key] || key)}{required.includes(key) && <span className="required-mark"> *</span>}</span>
      <input name={key} value={profile[key] ?? ''} required={required.includes(key)} disabled={busy || assigning}
        maxLength={mail ? 254 : phone ? 32 : 120} type={mail ? 'email' : phone ? 'tel' : 'text'}
        placeholder={placeholder} aria-describedby={describedBy}
        pattern={phone ? '[+0-9 ().-]{7,32}' : undefined}
        onChange={event => {
          const value = event.target.value;
          const digits = value.replace(/[^0-9]/g, '').length;
          event.target.setCustomValidity(phone && value && (digits < 7 || digits > 15) ? t('patientInvalidPhone') : '');
          setProfile({ ...profile, [key]: value });
        }} autoComplete="off"/>{hint && <small className="field-help" id={describedBy}>{hint}</small>}</label>;
  }
  return <form onSubmit={submit} className="intake-form"><p className="muted modal-intro">{t(connected ? 'assignPatientHint' : 'patientBeforeConnectionHint')}</p>
    <p className="required-note">{t('patientRequiredNote')}</p>
    <section className="form-section">
      <h3>{t('patientIdentitySection')}</h3>
      <p className="field-help">{t('loadSavedHint')}</p>
      <div className="patient-id-row"><label className="field"><span>{t('patientId')} *</span>
        <input name="patientId" value={profile.patientId} pattern="[A-Za-z0-9_.-]{1,64}" maxLength="64" required disabled={busy || assigning}
          aria-describedby="patient-id-help"
          onChange={event => { setProfile({ ...emptyProfile(), patientId: event.target.value }); setMessage(null); }}/></label>
        <Button type="button" busy={busy} disabled={busy || assigning} onClick={lookup}>{t('loadPatientDetails')}</Button></div>
      <p className="field-help" id="patient-id-help">{t('patientIdHelp')}</p>
    </section>
    <section className="form-section">
      <h3>{t('patientContactSection')}</h3>
      <div className="form-grid">{contactFields.map(key => field(key))}</div>
    </section>
    <section className="form-section">
      <h3>{t('patientReportSection')}</h3>
      <div className="form-grid single-field">{field('mailAddress', { hint: t('patientReportHelp'), placeholder: 'name@example.com', describedBy: 'patient-report-help' })}</div>
    </section>
    <details className="care-details"><summary>{t('patientCareTeam')}</summary><p className="field-help">{t('patientCareTeamHelp')}</p><div className="form-grid">{optional.map(key => field(key))}</div></details>
    <Message>{t(message)}</Message><div className="modal-actions sticky-actions">
      {connected && <Button type="button" onClick={onDisconnect} disabled={busy}>{t('disconnectGlove')}</Button>}
      <Button type="submit" icon="arrow" variant="primary" busy={busy || assigning} disabled={busy || assigning}>{t(busy || assigning ? 'saving' : connected ? 'beginPatientRecording' : 'continueToGlove')}</Button>
    </div>
  </form>;
}
