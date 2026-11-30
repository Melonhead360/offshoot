// Tiny, anonymous usage counting for the market test.
// Writes one Firestore document per event through the REST API (no SDK needed).
// Each browser gets a random visitor id so the same person isn't counted twice.
// Nothing personal is stored here; email signups are kept separately.

import { firebaseConfig } from './config.js';

const BASE = `https://firestore.googleapis.com/v1/projects/${firebaseConfig.projectId}/databases/(default)/documents`;

export function visitorId() {
  try {
    let v = localStorage.getItem('offshoot:v1:visitor');
    if (!v) {
      v = Math.random().toString(36).slice(2, 12) + Date.now().toString(36).slice(-4);
      localStorage.setItem('offshoot:v1:visitor', v);
    }
    return v;
  } catch {
    return 'anon';
  }
}

const str = (v) => ({ stringValue: String(v ?? '').slice(0, 200) });

function refHost() {
  try {
    if (!document.referrer) return '';
    const h = new URL(document.referrer).host;
    return h === location.host ? '' : h;
  } catch {
    return '';
  }
}

// Visiting any page with ?me=1 marks this browser as the team's own, so testing
// doesn't count toward the market test numbers. ?me=0 undoes it.
(function markInternal() {
  try {
    const v = new URLSearchParams(location.search).get('me');
    if (v === '1') localStorage.setItem('offshoot:v1:internal', '1');
    if (v === '0') localStorage.removeItem('offshoot:v1:internal');
  } catch {}
})();

export function isInternal() {
  try {
    return localStorage.getItem('offshoot:v1:internal') === '1';
  } catch {
    return false;
  }
}

export function track(type, meta = '') {
  if (isInternal()) return;
  const body = {
    fields: {
      type: str(type),
      visitor: str(visitorId()),
      page: str(location.pathname.includes('/app') ? 'app' : 'landing'),
      ref: str(refHost()),
      meta: str(meta),
      at: { timestampValue: new Date().toISOString() },
    },
  };
  try {
    fetch(`${BASE}/events?key=${firebaseConfig.apiKey}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
      keepalive: true,
    }).catch(() => {});
  } catch {}
}

export async function signup(email, planning) {
  const body = {
    fields: {
      email: str(email),
      planning: str(planning),
      visitor: str(visitorId()),
      at: { timestampValue: new Date().toISOString() },
    },
  };
  const res = await fetch(`${BASE}/signups?key=${firebaseConfig.apiKey}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  if (!res.ok) throw new Error('signup failed');
}
