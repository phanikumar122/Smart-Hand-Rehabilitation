import React from 'react';
import { createRoot } from 'react-dom/client';
import App from './App.jsx';
import { PatientApi, PatientRecorder } from './api.js';
import { GloveController } from './glove.js';
import './styles.css';
// Existing Flutter installations may still have a registered offline worker.
// The replacement worker retires itself without touching saved patient data.
if ('serviceWorker' in navigator) {
  void navigator.serviceWorker.getRegistrations().then(registrations => Promise.all(
    registrations.filter(registration => /\/flutter_service_worker\.js(?:\?|$)/.test(registration.active?.scriptURL || '')).map(registration => registration.update()),
  )).catch(() => { /* A worker update must never block a rehabilitation session. */ });
}
const api = new PatientApi(import.meta.env.VITE_SMART_GLOVE_API_URL || '');
let glove;
const recorder = new PatientRecorder(api, () => glove?.update());
glove = new GloveController(recorder);
class AppBoundary extends React.Component {
  state = { failed: false };
  static getDerivedStateFromError() { return { failed: true }; }
  render() {
    if (this.state.failed) return <main className="fatal-error"><h1>The view could not load.</h1><p>Keep this page open while readings finish saving. You can safely disconnect before reloading.</p><button onClick={() => void glove.disconnect().then(() => location.reload())}>Disconnect and reload</button></main>;
    return this.props.children;
  }
}
createRoot(document.getElementById('root')).render(<React.StrictMode><AppBoundary><App glove={glove} api={api} recorder={recorder}/></AppBoundary></React.StrictMode>);
