export function readPreference(key, fallback) {
  try {
    const value = localStorage.getItem(`smart_glove.${key}`) ?? localStorage.getItem(`flutter.${key}`);
    if (value == null) return fallback;
    try { return JSON.parse(value); } catch { return value; }
  } catch { return fallback; }
}
export function savePreference(key, value) {
  localStorage.setItem(`smart_glove.${key}`, JSON.stringify(value));
}
export function localSessions() {
  const rows = readPreference('rehab_sessions', []);
  if (!Array.isArray(rows)) return [];
  return rows.flatMap(row => {
    try {
      const value = typeof row === 'string' ? JSON.parse(row) : row;
      return value.readingCount > 0 && value.duration >= 0 && value.maxGrip >= 0 && value.maxGrip <= 1023 &&
        value.averageMovement >= 0 && value.averageMovement <= 90 && Number.isFinite(Date.parse(value.startTime)) ? [value] : [];
    } catch { return []; }
  });
}
export function clearLocalSessions() {
  localStorage.removeItem('smart_glove.rehab_sessions');
  localStorage.removeItem('flutter.rehab_sessions');
}
