import 'leaflet/dist/leaflet.css';
import './styles.css';
import {
  $, $$, esc, toast, openModal, confirmModal, debounce, initials, fmtDuration, fmtDistance,
  dayLabel, timeAgo, compressImage, copyText,
} from './util.js';
import {
  createTrip, getTripStub, joinTrip, savedTrip, saveTrip, forgetTrip, recentTrips, lastName,
  watchTrip, updateSpace, touchMember, addStop, updateStop, deleteStop, updateBranch,
  reorderStops, branchOff, deleteBranch, deleteField, BRANCH_COLORS,
} from './db.js';
import {
  searchPlaces, lookupPlaceInfo, getRoute, MODES, modeById, defaultModeFor,
  googlePlaceUrl, googleDirectionsUrl,
} from './geo.js';
import { ensureMap, drawMap, refreshSize, forceFit } from './mapview.js';
import { seedSample } from './sample.js';
import { track } from './track.js';

const app = $('#app');
const wideQuery = window.matchMedia('(min-width: 1100px)');

const S = {
  tripId: null,
  key: null,
  me: null,
  password: '',
  space: null,
  branches: [],
  stops: [],
  branchId: null,
  tab: 'plan',
  compareA: null,
  compareB: null,
  overlayId: '',
  loaded: { space: false, branches: false, stops: false },
  unsub: null,
};

// ===========================================================================
// Brand mark

const MARK = `<svg class="mark" viewBox="0 0 32 32" aria-hidden="true"><path d="M5 25 H27" stroke="currentColor" stroke-width="3.2" stroke-linecap="round" fill="none"/><path d="M10 25 C14 25 14 11 19 11 H27" stroke="var(--branch-2)" stroke-width="3.2" stroke-linecap="round" fill="none"/><circle cx="5" cy="25" r="3.4" fill="currentColor"/><circle cx="27" cy="25" r="3.4" fill="currentColor"/><circle cx="27" cy="11" r="3.4" fill="var(--branch-2)"/></svg>`;

// ===========================================================================
// Routing between screens

function tripUrl(tripId) {
  const u = new URL(location.href);
  u.search = '';
  u.hash = '';
  u.searchParams.set('t', tripId);
  return u.toString();
}

function goHome() {
  if (S.unsub) S.unsub();
  S.unsub = null;
  history.pushState({}, '', location.pathname);
  boot();
}

window.addEventListener('popstate', boot);

async function boot() {
  if (S.unsub) {
    S.unsub();
    S.unsub = null;
  }
  S.key = null;
  const tripId = new URLSearchParams(location.search).get('t');
  document.body.className = '';
  if (!tripId) return renderHome();
  const saved = savedTrip(tripId);
  if (saved?.key) return openTrip(tripId, saved);
  app.innerHTML = `<div class="center-screen"><p class="loading">Opening trip</p></div>`;
  try {
    const stub = await getTripStub(tripId);
    if (!stub) return renderMissing();
    renderJoin(stub);
  } catch (e) {
    renderError(e);
  }
}

function renderMissing() {
  app.innerHTML = `<div class="center-screen"><div class="panel narrow">
    <a class="brand" href="${location.pathname}">${MARK}<span>Offshoot</span></a>
    <h1 class="h-screen">This trip link doesn't work</h1>
    <p class="muted">The trip may have been deleted, or the link was copied incompletely. Ask whoever sent it for a fresh link.</p>
    <button class="btn btn-primary" data-act="home">Start your own trip</button></div></div>`;
  app.querySelector('[data-act=home]').onclick = goHome;
}

function renderError(e) {
  console.error(e);
  app.innerHTML = `<div class="center-screen"><div class="panel narrow">
    <h1 class="h-screen">Offshoot couldn't reach the trip</h1>
    <p class="muted">${esc(e?.message || 'Check your connection and reload the page.')}</p>
    <button class="btn btn-primary" onclick="location.reload()">Reload</button></div></div>`;
}

// ===========================================================================
// Home: start a trip

function renderHome() {
  document.title = 'Offshoot: plan trips together';
  const recents = recentTrips();
  app.innerHTML = `
  <div class="home">
    <header class="home-top"><a class="brand" href="../">${MARK}<span>Offshoot</span></a></header>
    <section class="home-hero">
      <div class="hero-copy">
        <h1 class="h-hero">Plan the trip together. Try every version of it.</h1>
        <p class="lede">Offshoot is one shared plan for your whole group. Anyone can add stops from the map, and when someone has a different idea, they branch off instead of deleting yours. Compare the versions side by side, then lock in the one you want.</p>
      </div>
      ${heroDiagram()}
    </section>
    <section class="home-grid">
      <form class="panel" id="createForm" autocomplete="off">
        <h2 class="h-panel">Start a trip</h2>
        <label class="field"><span>Trip name</span><input name="tripName" required maxlength="80" placeholder="Spring break in Miami"></label>
        <label class="field"><span>Your name</span><input name="personName" required maxlength="40" value="${esc(lastName())}" placeholder="What your friends call you"></label>
        <label class="field"><span>Password <em>optional</em></span><input name="password" type="password" maxlength="60" placeholder="So only your group can edit"></label>
        <label class="field"><span>First day <em>optional</em></span><input name="startDate" type="date"></label>
        <button class="btn btn-primary btn-block" type="submit">Create trip</button>
        <p class="fine">You'll get a link to send to your group chat. Nobody needs an account or an app.</p>
      </form>
      <div class="home-side">
        <div class="panel panel-soft">
          <h2 class="h-panel">See it with a real plan</h2>
          <p class="muted">Open a sample NYC weekend with three branches already made: the main plan, a Brooklyn day, and a version where everyone drives up.</p>
          <button class="btn btn-ghost btn-block" id="sampleBtn">Open the sample trip</button>
        </div>
        ${
          recents.length
            ? `<div class="panel panel-soft"><h2 class="h-panel">Your trips</h2><ul class="recent">${recents
                .map((r) => `<li><a href="?t=${esc(r.tripId)}" data-trip="${esc(r.tripId)}">${esc(r.name || 'Untitled trip')}</a></li>`)
                .join('')}</ul></div>`
            : ''
        }
      </div>
    </section>
  </div>`;

  $('#createForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    const f = new FormData(e.target);
    const btn = e.target.querySelector('button[type=submit]');
    btn.disabled = true;
    btn.textContent = 'Creating trip';
    try {
      const password = String(f.get('password') || '');
      const r = await createTrip({
        tripName: String(f.get('tripName')).trim(),
        personName: String(f.get('personName')).trim(),
        password,
        startDate: String(f.get('startDate') || ''),
      });
      const saved = savedTrip(r.tripId);
      saveTrip(r.tripId, { ...saved, password });
      track('trip_created', password ? 'password' : 'open');
      history.pushState({}, '', tripUrl(r.tripId));
      openTrip(r.tripId, savedTrip(r.tripId), { justCreated: true });
    } catch (err) {
      console.error(err);
      toast('The trip could not be created. Check your connection and try again.', 'err');
      btn.disabled = false;
      btn.textContent = 'Create trip';
    }
  });

  $('#sampleBtn').addEventListener('click', async (e) => {
    const name = lastName();
    const m = openModal(`
      <h2 class="modal-title">Open the sample trip</h2>
      <p class="modal-body">This makes your own copy of the sample, so you can edit and branch it however you want.</p>
      <form id="sampleForm">
        <label class="field"><span>Your name</span><input name="n" required maxlength="40" value="${esc(name)}"></label>
        <div class="modal-actions"><button type="button" class="btn btn-quiet" data-close>Cancel</button><button class="btn btn-primary">Open sample</button></div>
      </form>`);
    m.el.querySelector('#sampleForm').addEventListener('submit', async (ev) => {
      ev.preventDefault();
      const btn = ev.target.querySelector('.btn-primary');
      btn.disabled = true;
      btn.textContent = 'Building the sample';
      try {
        const personName = new FormData(ev.target).get('n').trim();
        const next = new Date();
        next.setDate(next.getDate() + ((5 - next.getDay() + 7) % 7 || 7));
        const startDate = next.toISOString().slice(0, 10);
        const r = await createTrip({ tripName: 'NYC weekend (sample)', personName, password: '', startDate });
        await seedSample(r.key, r.me);
        track('sample_opened', r.tripId);
        m.close();
        history.pushState({}, '', tripUrl(r.tripId));
        openTrip(r.tripId, savedTrip(r.tripId));
      } catch (err) {
        console.error(err);
        toast('The sample could not be created. Try again.', 'err');
        btn.disabled = false;
        btn.textContent = 'Open sample';
      }
    });
  });

  $$('[data-trip]').forEach((a) =>
    a.addEventListener('click', (e) => {
      e.preventDefault();
      history.pushState({}, '', tripUrl(a.dataset.trip));
      boot();
    })
  );

  track('app_home');
  if (new URLSearchParams(location.search).get('sample')) {
    history.replaceState({}, '', location.pathname);
    $('#sampleBtn').click();
  }
}

function heroDiagram() {
  // A small metro-style drawing of a plan splitting into versions.
  return `<figure class="hero-art" aria-hidden="true">
    <svg viewBox="0 0 420 260">
      <path d="M20 200 H400" class="ln" style="stroke:var(--branch-1)"/>
      <path d="M120 200 C160 200 160 120 200 120 H400" class="ln" style="stroke:var(--branch-2)"/>
      <path d="M250 120 C285 120 285 50 320 50 H400" class="ln" style="stroke:var(--branch-3)"/>
      <path d="M220 200 C250 200 250 245 280 245 H400" class="ln ln-thin" style="stroke:var(--branch-4)"/>
      <g class="st"><circle cx="20" cy="200" r="9"/><circle cx="120" cy="200" r="9"/><circle cx="220" cy="200" r="9"/><circle cx="330" cy="200" r="9"/><circle cx="400" cy="200" r="11"/></g>
      <g class="st" style="--c:var(--branch-2)"><circle cx="200" cy="120" r="9"/><circle cx="250" cy="120" r="9"/><circle cx="400" cy="120" r="11"/></g>
      <g class="st" style="--c:var(--branch-3)"><circle cx="400" cy="50" r="11"/></g>
      <g class="st" style="--c:var(--branch-4)"><circle cx="400" cy="245" r="9"/></g>
      <text x="380" y="184" text-anchor="end">Main plan</text>
      <text x="380" y="104" text-anchor="end">Beach instead</text>
      <text x="380" y="34" text-anchor="end">Cheaper hotel</text>
    </svg>
  </figure>`;
}

// ===========================================================================
// Join an existing trip

function renderJoin(stub) {
  document.title = `Join ${stub.name} on Offshoot`;
  app.innerHTML = `<div class="center-screen"><form class="panel narrow" id="joinForm" autocomplete="off">
    <a class="brand" href="${location.pathname}">${MARK}<span>Offshoot</span></a>
    <p class="muted">You've been invited to plan</p>
    <h1 class="h-screen">${esc(stub.name)}</h1>
    <label class="field"><span>Your name</span><input name="personName" required maxlength="40" value="${esc(lastName())}" placeholder="What your friends call you"></label>
    ${
      stub.hasPassword
        ? `<label class="field"><span>Trip password</span><input name="password" type="password" required maxlength="60" placeholder="Ask whoever sent the link"></label>`
        : ''
    }
    <p class="form-error" id="joinErr" hidden></p>
    <button class="btn btn-primary btn-block" type="submit">Join the trip</button>
  </form></div>`;
  $('#joinForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    const f = new FormData(e.target);
    const btn = e.target.querySelector('button');
    btn.disabled = true;
    btn.textContent = 'Joining';
    const password = String(f.get('password') || '');
    try {
      const r = await joinTrip(stub, { personName: String(f.get('personName')).trim(), password });
      if (!r) {
        const err = $('#joinErr');
        err.hidden = false;
        err.textContent = "That password doesn't match this trip. Check with whoever sent you the link.";
        btn.disabled = false;
        btn.textContent = 'Join the trip';
        return;
      }
      saveTrip(stub.id, { ...savedTrip(stub.id), password });
      track('trip_joined', stub.id);
      openTrip(stub.id, savedTrip(stub.id));
    } catch (err) {
      renderError(err);
    }
  });
}

// ===========================================================================
// Trip workspace

function openTrip(tripId, saved, opts = {}) {
  if (S.unsub) S.unsub();
  Object.assign(S, {
    tripId,
    key: saved.key,
    me: saved.me,
    password: saved.password || '',
    space: null,
    branches: [],
    stops: [],
    loaded: { space: false, branches: false, stops: false },
    tab: 'plan',
    overlayId: '',
    compareA: null,
    compareB: null,
  });
  S.branchId = localStorage.getItem(`offshoot:v1:branch:${tripId}`) || null;
  renderShell();
  touchMember(S.key, S.me);
  S.unsub = watchTrip(S.key, {
    onSpace: (sp) => {
      if (!sp) {
        forgetTrip(tripId);
        S.unsub && S.unsub();
        return renderMissing();
      }
      S.space = sp;
      S.loaded.space = true;
      saveTrip(tripId, { ...savedTrip(tripId), tripName: sp.name });
      update();
    },
    onBranches: (bs) => {
      S.branches = bs.sort((a, b) => (a.order ?? 0) - (b.order ?? 0) || (a.createdAt?.toMillis?.() || 0) - (b.createdAt?.toMillis?.() || 0));
      S.loaded.branches = true;
      update();
    },
    onStops: (ss) => {
      S.stops = ss;
      S.loaded.stops = true;
      update();
    },
    onError: (e) => {
      console.error(e);
      toast('Lost connection to the trip. Changes will sync when it comes back.', 'err');
    },
  });
  if (opts.justCreated) setTimeout(() => openShare(true), 600);
}

const ready = () => S.loaded.space && S.loaded.branches && S.loaded.stops;
const branch = (id) => S.branches.find((b) => b.id === id);
const currentBranch = () => branch(S.branchId) || branch(S.space?.finalBranchId) || branch('main') || S.branches[0];

function stopsOf(branchId) {
  return S.stops
    .filter((s) => s.branchId === branchId)
    .sort((a, b) => (a.day ?? 0) - (b.day ?? 0) || (a.order ?? 0) - (b.order ?? 0));
}

function sequence(branchId) {
  return stopsOf(branchId).map((s) => ({ ...s, dayIndex: s.day ?? 0 }));
}

function setBranch(id) {
  S.branchId = id;
  try {
    localStorage.setItem(`offshoot:v1:branch:${S.tripId}`, id);
  } catch {}
  update();
}

function renderShell() {
  document.body.className = 'in-trip';
  app.innerHTML = `
  <header class="top">
    <a class="brand brand-sm" href="${location.pathname}" data-act="home" title="All trips">${MARK}<span>Offshoot</span></a>
    <button class="trip-title" data-act="settings" title="Trip settings"><span id="tripName">Loading</span></button>
    <div class="people" id="people"></div>
    <button class="btn btn-primary btn-sm" data-act="share">Invite</button>
  </header>
  <nav class="tabs" role="tablist">
    <button role="tab" data-tab="plan">Plan</button>
    <button role="tab" data-tab="map" class="tab-map">Map</button>
    <button role="tab" data-tab="branches">Branches <span class="count" id="branchCount"></span></button>
    <button role="tab" data-tab="compare">Compare</button>
  </nav>
  <main class="work" id="work" data-tab="plan">
    <section class="pane pane-plan" id="planPane"><p class="loading">Loading the plan</p></section>
    <section class="pane pane-map" id="mapPane">
      <div class="map-tools" id="mapTools"></div>
      <div id="map"></div>
    </section>
    <section class="pane pane-branches" id="branchesPane"></section>
    <section class="pane pane-compare" id="comparePane"></section>
  </main>`;
  ensureMap($('#map'));
  if (!S.bound) {
    S.bound = true;
    app.addEventListener('click', onClick);
    app.addEventListener('change', onChange);
  }
}

function setTab(tab) {
  if (tab === 'map' && wideQuery.matches) tab = 'plan';
  if (tab !== S.tab && (tab === 'map' || tab === 'plan')) forceFit();
  S.tab = tab;
  update();
  window.scrollTo({ top: 0 });
}

wideQuery.addEventListener('change', () => {
  if (S.tab === 'map' && wideQuery.matches) S.tab = 'plan';
  if (S.key) update();
});

// Re-render everything that depends on data. Cheap enough at this scale.
const update = () => {
  if (!S.key || !$('#work')) return;
  if (!ready()) return;
  const cur = currentBranch();
  if (!cur) return;
  if (S.branchId !== cur.id) S.branchId = cur.id;
  $('#tripName').textContent = S.space.name;
  document.title = `${S.space.name} on Offshoot`;
  $('#branchCount').textContent = S.branches.length > 1 ? S.branches.length : '';
  renderPeople();
  $('#work').dataset.tab = S.tab;
  $$('.tabs [data-tab]').forEach((b) => b.setAttribute('aria-selected', String(b.dataset.tab === S.tab)));
  document.documentElement.style.setProperty('--cur', cur.color);
  if (S.tab === 'plan' || S.tab === 'map') {
    renderPlan();
    scheduleMap();
  }
  if (S.tab === 'branches') renderBranches();
  if (S.tab === 'compare') renderCompare();
  enrichVisible();
};

function renderPeople() {
  const members = Object.entries(S.space.members || {}).map(([id, m]) => ({ id, ...m }));
  members.sort((a, b) => (a.joinedAt || 0) - (b.joinedAt || 0));
  const shown = members.slice(0, 5);
  $('#people').innerHTML =
    shown
      .map(
        (m) =>
          `<span class="avatar${m.id === S.me.id ? ' me' : ''}" style="--c:${esc(m.color)}" title="${esc(m.name)}${m.id === S.me.id ? ' (you)' : ''}">${esc(initials(m.name))}</span>`
      )
      .join('') + (members.length > 5 ? `<span class="avatar more">+${members.length - 5}</span>` : '');
}

// ===========================================================================
// Plan

function finalBanner(cur) {
  const fid = S.space.finalBranchId;
  if (!fid) return '';
  const fb = branch(fid);
  if (!fb) return '';
  if (fid === cur.id)
    return `<div class="banner banner-final"><strong>This is the final plan.</strong> Locked in by ${esc(S.space.finalBy || 'the group')}. <button class="link" data-act="unfinal">Reopen planning</button></div>`;
  return `<div class="banner">The group picked <button class="link" data-act="switch" data-id="${esc(fid)}">${esc(fb.name)}</button> as the final plan.</div>`;
}

function branchSwitcher(cur) {
  return `<div class="switcher">
    <button class="branch-pill" data-act="pickBranch" aria-haspopup="dialog" style="--c:${esc(cur.color)}">
      <span class="dot"></span><span class="bp-name">${esc(cur.name)}</span><span class="caret" aria-hidden="true"></span>
    </button>
    <button class="btn btn-ghost btn-sm" data-act="branchOff">Branch off</button>
  </div>`;
}

function renderPlan() {
  const cur = currentBranch();
  const stops = stopsOf(cur.id);
  const days = Math.max(cur.dayCount || 1, ...stops.map((s) => (s.day ?? 0) + 1));
  const parent = cur.parentId ? branch(cur.parentId) : null;
  let html = `<div class="plan-head">${branchSwitcher(cur)}
    ${cur.note ? `<p class="branch-note">${esc(cur.note)}</p>` : ''}
    ${parent ? `<p class="branch-origin">Branched from <button class="link" data-act="switch" data-id="${esc(parent.id)}">${esc(parent.name)}</button> by ${esc(cur.createdBy || 'someone')}. <button class="link" data-act="compareWith" data-a="${esc(parent.id)}" data-b="${esc(cur.id)}">See what's different</button></p>` : ''}
    ${finalBanner(cur)}
  </div>`;
  let prev = null;
  for (let d = 0; d < days; d++) {
    const dayStops = stops.filter((s) => (s.day ?? 0) === d);
    html += `<section class="day" data-day="${d}">
      <header class="day-head"><h2>${esc(dayLabel(d, S.space.startDate))}</h2>
      ${days > 1 ? `<button class="icon-btn" data-act="removeDay" data-day="${d}" title="Remove this day" aria-label="Remove ${esc(dayLabel(d))}">${ICON.x}</button>` : ''}</header>`;
    if (!dayStops.length) {
      html += `<p class="day-empty">Nothing planned for this day yet.</p>`;
    }
    dayStops.forEach((s, i) => {
      if (prev) html += legHtml(prev, s, i === 0);
      html += stopHtml(s, i, dayStops.length);
      prev = s;
    });
    html += `<button class="add-stop" data-act="addStop" data-day="${d}"><span aria-hidden="true">+</span> Add a stop to ${esc(dayLabel(d))}</button></section>`;
  }
  html += `<button class="btn btn-ghost add-day" data-act="addDay">Add another day</button>`;
  $('#planPane').innerHTML = html;
  fillLegs();
  renderMapTools();
}

const ICON = {
  up: '<svg viewBox="0 0 20 20" aria-hidden="true"><path d="M10 4l-6 6h4v6h4v-6h4z" fill="currentColor"/></svg>',
  down: '<svg viewBox="0 0 20 20" aria-hidden="true"><path d="M10 16l6-6h-4V4H8v6H4z" fill="currentColor"/></svg>',
  x: '<svg viewBox="0 0 20 20" aria-hidden="true"><path d="M5 5l10 10M15 5L5 15" stroke="currentColor" stroke-width="2" stroke-linecap="round"/></svg>',
  branch: '<svg viewBox="0 0 20 20" aria-hidden="true"><path d="M5 3v14M5 9c0 3 10 0 10 5" stroke="currentColor" stroke-width="2" fill="none" stroke-linecap="round"/><circle cx="15" cy="15" r="2.2" fill="currentColor"/><circle cx="5" cy="3.5" r="2" fill="currentColor"/></svg>',
  pin: '<svg viewBox="0 0 20 20" aria-hidden="true"><path d="M10 18s6-5.6 6-10A6 6 0 0 0 4 8c0 4.4 6 10 6 10z" fill="none" stroke="currentColor" stroke-width="1.8"/><circle cx="10" cy="8" r="2.2" fill="currentColor"/></svg>',
};

function byline(s) {
  if (s.updatedBy && s.updatedBy !== s.createdBy) return `Edited by ${esc(s.updatedBy)} ${esc(timeAgo(s.updatedAt))}`;
  return `Added by ${esc(s.createdBy || 'someone')}`;
}

function photoHtml(s) {
  const src = s.photoData || s.photoUrl;
  if (src) return `<img src="${esc(src)}" alt="" loading="lazy">`;
  const letter = (s.name || '?').replace(/^the\s+/i, '').charAt(0).toUpperCase();
  return `<span class="ph-letter" aria-hidden="true">${esc(letter)}</span>${!s.infoChecked ? '<span class="ph-wait">Finding a photo</span>' : ''}`;
}

function stopHtml(s, i, n) {
  const meta = [s.category, s.locality].filter(Boolean).join(', ');
  return `<article class="stop" data-id="${esc(s.id)}">
    <button class="stop-photo" data-act="edit" data-id="${esc(s.id)}" aria-label="Edit ${esc(s.name)}">${photoHtml(s)}</button>
    <div class="stop-body">
      <div class="stop-top">
        <h3>${esc(s.name)}</h3>
        ${s.time ? `<span class="stop-time">${esc(s.time)}</span>` : ''}
      </div>
      ${meta ? `<p class="stop-meta">${esc(meta)}</p>` : ''}
      ${s.description ? `<p class="stop-desc">${esc(s.description)}</p>` : ''}
      ${s.note ? `<p class="stop-note">${esc(s.note)}</p>` : ''}
      <div class="stop-foot">
        <span class="byline">${byline(s)}</span>
        <div class="stop-actions">
          <button class="icon-btn" data-act="up" data-id="${esc(s.id)}" ${i === 0 ? 'disabled' : ''} title="Move up" aria-label="Move ${esc(s.name)} up">${ICON.up}</button>
          <button class="icon-btn" data-act="down" data-id="${esc(s.id)}" ${i === n - 1 ? 'disabled' : ''} title="Move down" aria-label="Move ${esc(s.name)} down">${ICON.down}</button>
          <a class="icon-btn" href="${googlePlaceUrl(s)}" target="_blank" rel="noopener" title="Open in Google Maps" aria-label="Open ${esc(s.name)} in Google Maps">${ICON.pin}</a>
          <button class="chip-btn" data-act="alt" data-id="${esc(s.id)}" title="Try a different place here in a new branch">${ICON.branch}<span>Try another</span></button>
          <button class="chip-btn" data-act="edit" data-id="${esc(s.id)}">Edit</button>
        </div>
      </div>
    </div>
  </article>`;
}

function legHtml(a, b, crossesDay) {
  const modeId = a.next?.mode || defaultModeFor(a, b);
  const mode = modeById(modeId);
  return `<div class="leg${crossesDay ? ' leg-cross' : ''}" data-from="${esc(a.id)}" data-to="${esc(b.id)}">
    <span class="leg-rail" aria-hidden="true"></span>
    <div class="leg-body">
      ${crossesDay ? `<span class="leg-from">From ${esc(a.name)}</span>` : ''}
      <button class="leg-mode" data-act="leg" data-from="${esc(a.id)}" data-to="${esc(b.id)}" data-mode="${esc(modeId)}">${esc(mode.label)}</button>
      <span class="leg-info" data-info>${mode.road ? 'Checking the route' : ''}</span>
      <a class="leg-link" href="${googleDirectionsUrl(a, b, modeId)}" target="_blank" rel="noopener">${mode.id === 'transit' ? 'Train and bus times' : 'Directions'}</a>
    </div>
  </div>`;
}

// Fill in route times after render (routes are cached, so this is quick on re-renders).
function fillLegs() {
  $$('#planPane .leg').forEach(async (el) => {
    const a = S.stops.find((s) => s.id === el.dataset.from);
    const b = S.stops.find((s) => s.id === el.dataset.to);
    if (!a || !b) return;
    const modeId = a.next?.mode || defaultModeFor(a, b);
    const mode = modeById(modeId);
    const info = el.querySelector('[data-info]');
    if (!mode.road) {
      const r = await getRoute(a, b, modeId);
      info.textContent = `${fmtDistance(r.routes[0].distance)} as the crow flies`;
      return;
    }
    const r = await getRoute(a, b, modeId);
    if (!el.isConnected) return;
    if (r.failed) {
      info.textContent = 'Route unavailable right now';
      return;
    }
    const idx = Math.min(a.next?.route || 0, r.routes.length - 1);
    const route = r.routes[idx];
    const parts = [fmtDuration(route.duration), fmtDistance(route.distance)];
    let txt = parts.filter(Boolean).join(', ');
    if (route.via && route.distance > 3000) txt += ` via ${route.via}`;
    if (r.routes.length > 1) txt += ` (route ${idx + 1} of ${r.routes.length})`;
    info.textContent = txt;
  });
}

// ---------------------------------------------------------------------------
// Map

const scheduleMap = debounce(() => {
  const showing = S.tab === 'map' || (S.tab === 'plan' && wideQuery.matches);
  if (!showing || !ready()) return;
  refreshSize();
  const cur = currentBranch();
  const seq = sequence(cur.id);
  const ov = S.overlayId && branch(S.overlayId) && S.overlayId !== cur.id ? branch(S.overlayId) : null;
  drawMap({
    seq,
    color: cur.color,
    overlaySeq: ov ? sequence(ov.id) : null,
    overlayColor: ov?.color,
    fitKey: `${cur.id}|${seq.length}|${ov?.id || ''}`,
  });
  const empty = !seq.length;
  $('#mapPane').classList.toggle('map-empty', empty);
}, 120);

function renderMapTools() {
  const cur = currentBranch();
  const others = S.branches.filter((b) => b.id !== cur.id);
  $('#mapTools').innerHTML = `
    <span class="map-legend"><span class="dot" style="--c:${esc(cur.color)}"></span>${esc(cur.name)}</span>
    ${S.overlayId && branch(S.overlayId) && S.overlayId !== cur.id ? `<span class="map-legend map-legend-ghost"><span class="dot" style="--c:${esc(branch(S.overlayId).color)}"></span>${esc(branch(S.overlayId).name)}</span>` : ''}
    ${
      others.length
        ? `<label class="map-overlay">Compare with
            <select data-act="overlay">
              <option value="">Nothing</option>
              ${others.map((b) => `<option value="${esc(b.id)}" ${S.overlayId === b.id ? 'selected' : ''}>${esc(b.name)}</option>`).join('')}
            </select></label>`
        : ''
    }
    <p class="map-hint">Add stops in the plan to see them here.</p>`;
}

// ---------------------------------------------------------------------------
// Click and change handling

async function onClick(e) {
  const tabBtn = e.target.closest('.tabs [data-tab]');
  if (tabBtn) return setTab(tabBtn.dataset.tab);
  const el = e.target.closest('[data-act]');
  if (!el || el.tagName === 'SELECT') return;
  const act = el.dataset.act;
  const id = el.dataset.id;
  switch (act) {
    case 'home':
      e.preventDefault();
      return goHome();
    case 'share':
      return openShare(false);
    case 'settings':
      return openSettings();
    case 'pickBranch':
      return openBranchPicker();
    case 'switch':
      setBranch(id);
      if (S.tab !== 'plan') setTab('plan');
      return;
    case 'branchOff':
      return openBranchOff();
    case 'addStop':
      return openAddStop(+el.dataset.day);
    case 'addDay':
      return addDay();
    case 'removeDay':
      return removeDay(+el.dataset.day);
    case 'edit':
      return openEditStop(id);
    case 'up':
    case 'down':
      return moveStop(id, act === 'up' ? -1 : 1);
    case 'alt':
      return openAlternative(id);
    case 'leg':
      return openLeg(el.dataset.from, el.dataset.to);
    case 'unfinal':
      await updateSpace(S.key, { finalBranchId: null, finalBy: null });
      return toast('Planning is open again');
    case 'vote':
      return toggleVote(id);
    case 'final':
      return makeFinal(id);
    case 'renameBranch':
      return openRenameBranch(id);
    case 'deleteBranch':
      return removeBranch(id);
    case 'compareWith':
      S.compareA = el.dataset.a;
      S.compareB = el.dataset.b;
      return setTab('compare');
  }
}

function onChange(e) {
  const el = e.target;
  if (el.dataset.act === 'overlay') {
    S.overlayId = el.value;
    renderMapTools();
    scheduleMap();
  }
  if (el.dataset.act === 'cmpA') {
    S.compareA = el.value;
    renderCompare();
  }
  if (el.dataset.act === 'cmpB') {
    S.compareB = el.value;
    renderCompare();
  }
}

// ---------------------------------------------------------------------------
// Days

async function addDay() {
  const cur = currentBranch();
  const stops = stopsOf(cur.id);
  const days = Math.max(cur.dayCount || 1, ...stops.map((s) => (s.day ?? 0) + 1));
  await updateBranch(S.key, cur.id, { dayCount: days + 1 });
}

async function removeDay(d) {
  const cur = currentBranch();
  const stops = stopsOf(cur.id);
  const onDay = stops.filter((s) => (s.day ?? 0) === d);
  if (onDay.length) {
    const ok = await confirmModal({
      title: `Remove ${dayLabel(d)}?`,
      body: `This also removes the ${onDay.length} stop${onDay.length === 1 ? '' : 's'} on it from ${cur.name}. Other branches aren't affected.`,
      confirm: 'Remove day',
      danger: true,
    });
    if (!ok) return;
  }
  for (const s of onDay) await deleteStop(S.key, s.id);
  const later = stops.filter((s) => (s.day ?? 0) > d).map((s) => ({ id: s.id, day: (s.day ?? 0) - 1 }));
  if (later.length) await reorderStops(S.key, later);
  const days = Math.max(cur.dayCount || 1, ...stops.map((s) => (s.day ?? 0) + 1));
  await updateBranch(S.key, cur.id, { dayCount: Math.max(1, days - 1) });
}

async function moveStop(id, dir) {
  const s = S.stops.find((x) => x.id === id);
  if (!s) return;
  const sameDay = stopsOf(s.branchId).filter((x) => (x.day ?? 0) === (s.day ?? 0));
  const i = sameDay.findIndex((x) => x.id === id);
  const j = i + dir;
  if (j < 0 || j >= sameDay.length) return;
  [sameDay[i], sameDay[j]] = [sameDay[j], sameDay[i]];
  await reorderStops(
    S.key,
    sameDay.map((x, k) => ({ id: x.id, order: k, updatedBy: S.me.name }))
  );
}

// ---------------------------------------------------------------------------
// Place search modal (used for adding, replacing and alternatives)

function searchUi({ title, subtitle = '', actionLabel = 'Add', near, onPick, extraTop = '' }) {
  const m = openModal(
    `<h2 class="modal-title">${esc(title)}</h2>
     ${subtitle ? `<p class="modal-body">${subtitle}</p>` : ''}
     ${extraTop}
     <label class="field search-field"><span class="sr-only">Search for a place</span>
       <input type="search" id="placeQ" placeholder="Search a place, restaurant, hotel or city" autocomplete="off" autofocus></label>
     <ul class="results" id="placeResults" aria-live="polite"></ul>
     <p class="fine">Place data from OpenStreetMap. Photos and descriptions come from Wikipedia when a place has a page.</p>
     <div class="modal-actions"><button class="btn btn-quiet" data-close>Cancel</button></div>`,
    { wide: true }
  );
  const q = m.el.querySelector('#placeQ');
  const list = m.el.querySelector('#placeResults');
  let results = [];
  let seq = 0;
  const run = debounce(async () => {
    const mine = ++seq;
    const text = q.value.trim();
    if (text.length < 2) {
      list.innerHTML = '';
      return;
    }
    list.innerHTML = `<li class="res-msg">Searching</li>`;
    try {
      results = await searchPlaces(text, near);
      if (mine !== seq) return;
      list.innerHTML = results.length
        ? results
            .map(
              (r, i) => `<li><button class="res" data-i="${i}">
                <span class="res-name">${esc(r.name)}</span>
                <span class="res-sub">${esc([r.category, r.locality || r.address].filter(Boolean).join(', '))}</span>
                <span class="res-act">${esc(actionLabel)}</span></button></li>`
            )
            .join('')
        : `<li class="res-msg">No places match "${esc(text)}". Try adding the city, like "pizza Hoboken".</li>`;
    } catch (err) {
      if (mine !== seq) return;
      list.innerHTML = `<li class="res-msg">${esc(err.message || 'Search failed. Try again.')}</li>`;
    }
  }, 300);
  q.addEventListener('input', run);
  list.addEventListener('click', async (e) => {
    const b = e.target.closest('.res');
    if (!b) return;
    const place = results[+b.dataset.i];
    b.disabled = true;
    b.querySelector('.res-act').textContent = 'Adding';
    try {
      await onPick(place, m);
    } catch (err) {
      console.error(err);
      toast('That change could not be saved. Try again.', 'err');
      b.disabled = false;
    }
  });
  return m;
}

function nearFor(branchId, day) {
  const seq = stopsOf(branchId);
  const onDay = seq.filter((s) => (s.day ?? 0) === day);
  const ref = onDay[onDay.length - 1] || seq[seq.length - 1];
  if (ref) return { lat: ref.lat, lon: ref.lon };
  return null;
}

const placeFields = (p) => ({
  name: p.name,
  lat: p.lat,
  lon: p.lon,
  address: p.address || '',
  locality: p.locality || '',
  category: p.category || '',
  osmValue: p.osmValue || '',
  osmId: p.osmId || '',
  photoUrl: '',
  photoData: '',
  description: '',
  wikiTitle: '',
  infoChecked: false,
});

function openAddStop(day) {
  const cur = currentBranch();
  searchUi({
    title: `Add a stop to ${dayLabel(day, S.space.startDate)}`,
    subtitle: `Adding to <strong>${esc(cur.name)}</strong>.`,
    near: nearFor(cur.id, day),
    onPick: async (place, m) => {
      const onDay = stopsOf(cur.id).filter((s) => (s.day ?? 0) === day);
      const order = onDay.length ? Math.max(...onDay.map((s) => s.order ?? 0)) + 1 : 0;
      await addStop(S.key, {
        ...placeFields(place),
        branchId: cur.id,
        day,
        order,
        time: '',
        note: '',
        createdBy: S.me.name,
        updatedBy: S.me.name,
      });
      m.close();
      track('stop_added', S.tripId);
      toast(`Added ${place.name}`);
    },
  });
}

// ---------------------------------------------------------------------------
// Photo and description lookup for stops that don't have one yet

const enriching = new Set();
const infoCache = new Map();
let enrichQueue = Promise.resolve();

function enrichVisible() {
  const cur = currentBranch();
  if (!cur) return;
  const tag = (s) => `${s.id}|${s.name}`;
  const todo = S.stops.filter((s) => !s.infoChecked && !enriching.has(tag(s)) && (s.branchId === cur.id || S.tab === 'compare'));
  for (const s of todo) {
    enriching.add(tag(s));
    enrichQueue = enrichQueue.then(async () => {
      const k = `${s.name}|${s.lat.toFixed(4)}|${s.lon.toFixed(4)}`;
      let info = infoCache.get(k);
      if (info === undefined) {
        info = await lookupPlaceInfo(s).catch(() => null);
        infoCache.set(k, info);
      }
      const latest = S.stops.find((x) => x.id === s.id);
      if (!latest || latest.infoChecked || latest.name !== s.name) return;
      const data = { infoChecked: true };
      if (info?.photoUrl && !latest.photoUrl && !latest.photoData) data.photoUrl = info.photoUrl;
      if (info?.description && !latest.description) data.description = info.description;
      if (info?.wikiTitle) data.wikiTitle = info.wikiTitle;
      try {
        // Not an edit by a person, so keep the byline as it was.
        await updateStop(S.key, s.id, data);
      } catch {}
    });
  }
}

// ---------------------------------------------------------------------------
// Edit a stop

function openEditStop(id) {
  const s = S.stops.find((x) => x.id === id);
  if (!s) return;
  const cur = branch(s.branchId);
  const days = Math.max(cur.dayCount || 1, ...stopsOf(cur.id).map((x) => (x.day ?? 0) + 1));
  const photo = s.photoData || s.photoUrl;
  const m = openModal(
    `<h2 class="modal-title">Edit stop</h2>
     <form id="editForm" class="edit-grid" autocomplete="off">
       <div class="edit-photo">
         <div class="edit-photo-box" id="photoBox">${photo ? `<img src="${esc(photo)}" alt="">` : `<span class="ph-letter">${esc((s.name || '?').charAt(0).toUpperCase())}</span>`}</div>
         <div class="photo-btns">
           <label class="btn btn-ghost btn-sm file-btn">Upload a photo<input type="file" accept="image/*" id="photoFile" hidden></label>
           <button type="button" class="btn btn-quiet btn-sm" id="photoUrlBtn">Use an image link</button>
           ${photo ? `<button type="button" class="btn btn-quiet btn-sm" id="photoRemove">Remove photo</button>` : ''}
         </div>
       </div>
       <div class="edit-fields">
         <label class="field"><span>Name</span><input name="name" required maxlength="100" value="${esc(s.name)}"></label>
         <div class="row2">
           <label class="field"><span>Day</span><select name="day">${Array.from({ length: days }, (_, d) => `<option value="${d}" ${d === (s.day ?? 0) ? 'selected' : ''}>${esc(dayLabel(d, S.space.startDate))}</option>`).join('')}</select></label>
           <label class="field"><span>Time <em>optional</em></span><input name="time" maxlength="20" value="${esc(s.time || '')}" placeholder="10:30 AM"></label>
         </div>
         <label class="field"><span>Description</span><textarea name="description" rows="3" maxlength="600" placeholder="What is this place?">${esc(s.description || '')}</textarea></label>
         <label class="field"><span>Note for the group <em>optional</em></span><textarea name="note" rows="2" maxlength="300" placeholder="Book ahead, $25 each, bring a jacket">${esc(s.note || '')}</textarea></label>
         <p class="fine">${esc([s.category, s.address].filter(Boolean).join(', '))}</p>
       </div>
       <div class="modal-actions spread">
         <div class="left-actions">
           <button type="button" class="btn btn-quiet btn-sm" id="replaceBtn">Change the place</button>
           <button type="button" class="btn btn-danger-quiet btn-sm" id="removeBtn">Remove stop</button>
         </div>
         <div><button type="button" class="btn btn-quiet" data-close>Cancel</button><button class="btn btn-primary">Save changes</button></div>
       </div>
     </form>`,
    { wide: true }
  );
  let photoData = s.photoData || '';
  let photoUrl = s.photoUrl || '';
  const box = m.el.querySelector('#photoBox');
  const showPhoto = () => {
    const src = photoData || photoUrl;
    box.innerHTML = src ? `<img src="${esc(src)}" alt="">` : `<span class="ph-letter">${esc((s.name || '?').charAt(0).toUpperCase())}</span>`;
  };
  m.el.querySelector('#photoFile').addEventListener('change', async (e) => {
    const f = e.target.files[0];
    if (!f) return;
    try {
      photoData = await compressImage(f);
      photoUrl = '';
      showPhoto();
    } catch (err) {
      toast(err.message, 'err');
    }
  });
  m.el.querySelector('#photoUrlBtn').addEventListener('click', () => {
    const wrap = document.createElement('label');
    wrap.className = 'field';
    wrap.innerHTML = `<span>Image link</span><input type="url" placeholder="https://..." id="imgUrl">`;
    m.el.querySelector('.photo-btns').after(wrap);
    const inp = wrap.querySelector('input');
    inp.focus();
    inp.addEventListener('change', () => {
      photoUrl = inp.value.trim();
      photoData = '';
      showPhoto();
    });
  });
  m.el.querySelector('#photoRemove')?.addEventListener('click', () => {
    photoData = '';
    photoUrl = '';
    showPhoto();
  });
  m.el.querySelector('#removeBtn').addEventListener('click', async () => {
    m.close();
    const ok = await confirmModal({
      title: `Remove ${s.name}?`,
      body: `It comes out of ${cur.name} only. Other branches keep their own copy.`,
      confirm: 'Remove stop',
      danger: true,
    });
    if (!ok) return;
    await deleteStop(S.key, s.id);
    toast(`Removed ${s.name}`);
  });
  m.el.querySelector('#replaceBtn').addEventListener('click', () => {
    m.close();
    searchUi({
      title: `Change ${s.name} to a different place`,
      subtitle: `This keeps its spot in the day. To keep both versions, use <strong>Try another</strong> on the stop instead.`,
      actionLabel: 'Use this',
      near: { lat: s.lat, lon: s.lon },
      onPick: async (place, mm) => {
        await updateStop(S.key, s.id, { ...placeFields(place), updatedBy: S.me.name });
        mm.close();
        toast(`Changed to ${place.name}`);
      },
    });
  });
  m.el.querySelector('#editForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    const f = new FormData(e.target);
    const newDay = +f.get('day');
    const data = {
      name: String(f.get('name')).trim() || s.name,
      time: String(f.get('time') || '').trim(),
      description: String(f.get('description') || '').trim(),
      note: String(f.get('note') || '').trim(),
      photoData,
      photoUrl,
      infoChecked: true,
      updatedBy: S.me.name,
    };
    if (newDay !== (s.day ?? 0)) {
      const onNew = stopsOf(cur.id).filter((x) => (x.day ?? 0) === newDay);
      data.day = newDay;
      data.order = onNew.length ? Math.max(...onNew.map((x) => x.order ?? 0)) + 1 : 0;
    }
    try {
      await updateStop(S.key, s.id, data);
      m.close();
      toast('Saved');
    } catch (err) {
      console.error(err);
      toast(err?.message?.includes('size') ? 'That photo is too large. Try a smaller one.' : 'Your changes could not be saved. Try again.', 'err');
    }
  });
}

// ---------------------------------------------------------------------------
// Legs: how you get from one stop to the next

async function openLeg(fromId, toId) {
  const a = S.stops.find((s) => s.id === fromId);
  const b = S.stops.find((s) => s.id === toId);
  if (!a || !b) return;
  let modeId = a.next?.mode || defaultModeFor(a, b);
  let routeIdx = a.next?.route || 0;
  const m = openModal(
    `<h2 class="modal-title">Getting from ${esc(a.name)} to ${esc(b.name)}</h2>
     <div class="mode-grid" role="radiogroup" aria-label="How you'll travel">${MODES.map(
       (md) => `<button type="button" class="mode-opt" role="radio" data-mode="${md.id}">${esc(md.label)}</button>`
     ).join('')}</div>
     <div id="routeOpts" class="route-opts"></div>
     <div class="modal-actions spread">
       <a class="btn btn-quiet btn-sm" id="gLink" target="_blank" rel="noopener">Open in Google Maps</a>
       <div>
         <button class="btn btn-ghost" id="legBranch" title="Keep the current plan and save this as a new branch">Save as a new branch</button>
         <button class="btn btn-primary" id="legSave">Save</button>
       </div>
     </div>`,
    { wide: true }
  );
  const opts = m.el.querySelector('#routeOpts');
  const paint = async () => {
    m.el.querySelectorAll('.mode-opt').forEach((x) => x.setAttribute('aria-checked', String(x.dataset.mode === modeId)));
    m.el.querySelector('#gLink').href = googleDirectionsUrl(a, b, modeId);
    const mode = modeById(modeId);
    if (!mode.road) {
      opts.innerHTML = `<p class="muted">${
        modeId === 'transit'
          ? 'Train and bus schedules change by the hour, so Offshoot links to Google Maps for live times. The map shows this leg as a dotted line.'
          : 'Flights show as a dotted line on the map. Add the airports as stops if you want the drive to and from them.'
      }</p>`;
      return;
    }
    opts.innerHTML = `<p class="muted">Finding routes</p>`;
    const r = await getRoute(a, b, modeId);
    if (r.failed) {
      opts.innerHTML = `<p class="muted">The routing service didn't answer. You can still save the mode and check Google Maps for directions.</p>`;
      return;
    }
    if (routeIdx >= r.routes.length) routeIdx = 0;
    opts.innerHTML =
      `<p class="route-label">${r.routes.length > 1 ? 'Pick a route' : 'Route'}</p>` +
      r.routes
        .map(
          (rt, i) => `<button type="button" class="route-opt" data-i="${i}" aria-pressed="${i === routeIdx}">
            <strong>${esc(fmtDuration(rt.duration))}</strong><span>${esc(fmtDistance(rt.distance))}${rt.via ? `, via ${esc(rt.via)}` : ''}</span></button>`
        )
        .join('');
  };
  m.el.querySelector('.mode-grid').addEventListener('click', (e) => {
    const o = e.target.closest('.mode-opt');
    if (!o) return;
    modeId = o.dataset.mode;
    routeIdx = 0;
    paint();
  });
  opts.addEventListener('click', (e) => {
    const o = e.target.closest('.route-opt');
    if (!o) return;
    routeIdx = +o.dataset.i;
    opts.querySelectorAll('.route-opt').forEach((x) => x.setAttribute('aria-pressed', String(+x.dataset.i === routeIdx)));
  });
  m.el.querySelector('#legSave').addEventListener('click', async () => {
    await updateStop(S.key, a.id, { next: { mode: modeId, route: routeIdx }, updatedBy: S.me.name });
    m.close();
    toast('Route saved');
  });
  m.el.querySelector('#legBranch').addEventListener('click', async () => {
    const label = `${modeById(modeId).label}${routeIdx ? ` (route ${routeIdx + 1})` : ''} to ${b.name}`;
    m.close();
    const created = await askBranchName(`${label}`, `Saves this route in a new branch so the current plan stays as it is.`);
    if (!created) return;
    const { id: newId, idMap } = created;
    await updateStop(S.key, idMap[a.id], { next: { mode: modeId, route: routeIdx }, updatedBy: S.me.name });
    setBranch(newId);
    toast(`Made a new branch: ${created.name}`);
  });
  paint();
}

// ---------------------------------------------------------------------------
// Branches

function nextBranchMeta() {
  const used = new Set(S.branches.map((b) => b.color));
  let colorIndex = BRANCH_COLORS.findIndex((c) => !used.has(c));
  if (colorIndex < 0) colorIndex = S.branches.length;
  const order = Math.max(0, ...S.branches.map((b) => b.order ?? 0)) + 1;
  return { colorIndex, order };
}

// Asks for a branch name, then creates the branch from the current one.
function askBranchName(defaultName, help) {
  const cur = currentBranch();
  return new Promise((resolve) => {
    let done = false;
    const m = openModal(
      `<h2 class="modal-title">Branch off from ${esc(cur.name)}</h2>
       <p class="modal-body">${esc(help)}</p>
       <form id="bf" autocomplete="off">
         <label class="field"><span>Name this branch</span><input name="name" required maxlength="50" value="${esc(defaultName)}"></label>
         <label class="field"><span>What's different <em>optional</em></span><input name="note" maxlength="160" placeholder="Cheaper, closer to the beach, leaves a day later"></label>
         <div class="modal-actions"><button type="button" class="btn btn-quiet" data-close>Cancel</button><button class="btn btn-primary">Create branch</button></div>
       </form>`,
      { onClose: () => !done && resolve(null) }
    );
    m.el.querySelector('#bf').addEventListener('submit', async (e) => {
      e.preventDefault();
      const f = new FormData(e.target);
      const btn = e.target.querySelector('.btn-primary');
      btn.disabled = true;
      btn.textContent = 'Creating';
      try {
        const name = String(f.get('name')).trim();
        const r = await branchOff(S.key, {
          source: cur,
          sourceStops: stopsOf(cur.id),
          name,
          note: String(f.get('note') || '').trim(),
          me: S.me,
          ...nextBranchMeta(),
        });
        done = true;
        m.close();
        track('branch_created', S.tripId);
        resolve({ ...r, name });
      } catch (err) {
        console.error(err);
        toast('The branch could not be created. Try again.', 'err');
        btn.disabled = false;
        btn.textContent = 'Create branch';
      }
    });
  });
}

async function openBranchOff() {
  const cur = currentBranch();
  const r = await askBranchName('', `Copies everything in ${cur.name} into a new version you can change freely. ${cur.name} stays exactly as it is.`);
  if (!r) return;
  setBranch(r.id);
  toast(`You're now on ${r.name}`);
}

function openAlternative(stopId) {
  const s = S.stops.find((x) => x.id === stopId);
  if (!s) return;
  searchUi({
    title: `Try something instead of ${s.name}`,
    subtitle: `Pick a place and Offshoot makes a new branch with it swapped in. The current plan keeps ${esc(s.name)}.`,
    actionLabel: 'Try this',
    near: { lat: s.lat, lon: s.lon },
    onPick: async (place, m) => {
      const cur = currentBranch();
      const name = `${place.name} instead of ${s.name}`.slice(0, 50);
      const r = await branchOff(S.key, {
        source: cur,
        sourceStops: stopsOf(cur.id),
        name,
        note: '',
        me: S.me,
        ...nextBranchMeta(),
      });
      await updateStop(S.key, r.idMap[s.id], { ...placeFields(place), updatedBy: S.me.name });
      track('branch_created', S.tripId);
      m.close();
      setBranch(r.id);
      toast(`New branch: ${name}`);
    },
  });
}

function openBranchPicker() {
  const cur = currentBranch();
  const m = openModal(
    `<h2 class="modal-title">Switch branch</h2>
     <div class="picker">${railHtml({ compact: true })}</div>
     <div class="modal-actions spread"><button class="btn btn-ghost" id="pkNew">Branch off from ${esc(cur.name)}</button><button class="btn btn-quiet" data-close>Close</button></div>`
  );
  m.el.addEventListener('click', (e) => {
    const row = e.target.closest('[data-pick]');
    if (row) {
      setBranch(row.dataset.pick);
      m.close();
    }
  });
  m.el.querySelector('#pkNew').addEventListener('click', () => {
    m.close();
    openBranchOff();
  });
}

// Order branches parent-first (pre-order) and give each a depth.
function branchTree() {
  const byParent = new Map();
  for (const b of S.branches) {
    const p = b.parentId && branch(b.parentId) ? b.parentId : null;
    if (!byParent.has(p)) byParent.set(p, []);
    byParent.get(p).push(b);
  }
  const out = [];
  const walk = (pid, depth) => {
    for (const b of byParent.get(pid) || []) {
      out.push({ b, depth, parentId: pid });
      walk(b.id, depth + 1);
    }
  };
  walk(null, 0);
  return out;
}

// The branch "line diagram": each branch is a station; lines split off like a transit map.
function railHtml({ compact = false } = {}) {
  const rows = branchTree();
  const cur = currentBranch();
  const LANE = 22;
  const ROW = compact ? 56 : 0; // only used for compact list
  const maxDepth = Math.max(0, ...rows.map((r) => r.depth));
  const gutter = 18 + (maxDepth + 1) * LANE;
  const fid = S.space.finalBranchId;
  return `<ol class="rail${compact ? ' rail-compact' : ''}" style="--gutter:${gutter}px">${rows
    .map((r, i) => {
      const b = r.b;
      const x = 14 + r.depth * LANE;
      const parentRow = rows.findIndex((x2) => x2.b.id === r.parentId);
      const parentX = parentRow >= 0 ? 14 + rows[parentRow].depth * LANE : x;
      // Does this row's lane continue down to a later child?
      const hasLaterChild = rows.some((x2, j) => j > i && x2.parentId === b.id);
      // Lines from ancestors passing through this row
      const passing = rows
        .map((x2, j) => ({ x2, j }))
        .filter(({ x2, j }) => j < i && rows.some((y, k) => k >= i && y.parentId === x2.b.id && !(k === i)));
      const lines = passing
        .map(({ x2 }) => `<line x1="${14 + x2.depth * LANE}" y1="0" x2="${14 + x2.depth * LANE}" y2="100%" stroke="${esc(x2.b.color)}"/>`)
        .join('');
      const fork =
        r.parentId != null
          ? `<path d="M${parentX} 0 V8 C${parentX} 24 ${x} 18 ${x} 34" stroke="${esc(b.color)}" fill="none"/>`
          : '';
      const down = hasLaterChild ? `<line x1="${x}" y1="34" x2="${x}" y2="100%" stroke="${esc(b.color)}"/>` : '';
      const votes = Object.values(b.votes || {});
      const isCur = b.id === cur.id;
      const station = `<circle cx="${x}" cy="34" r="${isCur ? 9 : 7}" fill="${isCur ? esc(b.color) : '#fff'}" stroke="${esc(b.color)}" stroke-width="4"/>`;
      const svg = `<svg class="rail-svg" width="${gutter}" height="100%" preserveAspectRatio="none" aria-hidden="true">${lines}${fork}${down}${station}</svg>`;
      const stopsCount = S.stops.filter((s) => s.branchId === b.id).length;
      if (compact) {
        return `<li class="rail-row" style="--c:${esc(b.color)}">${svg}
          <button class="rail-pick${isCur ? ' is-cur' : ''}" data-pick="${esc(b.id)}">
            <span class="rail-name">${esc(b.name)}</span>
            <span class="rail-sub">${stopsCount} stop${stopsCount === 1 ? '' : 's'}${votes.length ? `, ${votes.length} vote${votes.length === 1 ? '' : 's'}` : ''}${fid === b.id ? ', final plan' : ''}${isCur ? ', viewing now' : ''}</span>
          </button></li>`;
      }
      const parent = branch(r.parentId);
      const diff = parent ? diffBranches(parent.id, b.id).summary : null;
      const iVoted = !!(b.votes || {})[S.me.id];
      return `<li class="rail-row" style="--c:${esc(b.color)}">${svg}
        <div class="rail-card${isCur ? ' is-cur' : ''}${fid === b.id ? ' is-final' : ''}">
          <div class="rail-head">
            <h3 class="rail-name">${esc(b.name)}</h3>
            ${fid === b.id ? `<span class="tag tag-final">Final plan</span>` : ''}
            ${isCur ? `<span class="tag">Viewing</span>` : ''}
          </div>
          ${b.note ? `<p class="rail-note">${esc(b.note)}</p>` : ''}
          <p class="rail-sub">${parent ? `Branched from ${esc(parent.name)} by ${esc(b.createdBy || 'someone')}${diff ? `. ${esc(diffSentence(diff))}` : ''}` : `Started by ${esc(b.createdBy || S.space.createdBy || 'someone')}`}. ${stopsCount} stop${stopsCount === 1 ? '' : 's'}.</p>
          <p class="rail-votes">${votes.length ? `${votes.length} vote${votes.length === 1 ? '' : 's'}: ${esc(votes.join(', '))}` : 'No votes yet'}</p>
          <div class="rail-actions">
            ${!isCur ? `<button class="btn btn-primary btn-sm" data-act="switch" data-id="${esc(b.id)}">Open</button>` : ''}
            <button class="btn ${iVoted ? 'btn-voted' : 'btn-ghost'} btn-sm" data-act="vote" data-id="${esc(b.id)}" aria-pressed="${iVoted}">${iVoted ? 'Voted' : 'Vote for this one'}</button>
            ${parent ? `<button class="btn btn-quiet btn-sm" data-act="compareWith" data-a="${esc(parent.id)}" data-b="${esc(b.id)}">Compare with ${esc(parent.name)}</button>` : ''}
            ${fid !== b.id ? `<button class="btn btn-quiet btn-sm" data-act="final" data-id="${esc(b.id)}">Make this the final plan</button>` : ''}
            <button class="btn btn-quiet btn-sm" data-act="renameBranch" data-id="${esc(b.id)}">Rename</button>
            ${b.id !== 'main' ? `<button class="btn btn-danger-quiet btn-sm" data-act="deleteBranch" data-id="${esc(b.id)}">Delete</button>` : ''}
          </div>
        </div></li>`;
    })
    .join('')}</ol>`;
}

function renderBranches() {
  const n = S.branches.length;
  $('#branchesPane').innerHTML = `
    <div class="pane-head">
      <h2 class="h-pane">Branches</h2>
      <p class="muted">${n === 1 ? "There's only the main plan so far. When someone has a different idea, they branch off instead of changing yours." : `${n} versions of this trip. Vote for the one you like, then lock in the final plan.`}</p>
      <button class="btn btn-ghost btn-sm" data-act="branchOff">Branch off from ${esc(currentBranch().name)}</button>
    </div>
    ${railHtml()}`;
}

async function toggleVote(id) {
  const b = branch(id);
  if (!b) return;
  const voted = !!(b.votes || {})[S.me.id];
  await updateBranch(S.key, id, { [`votes.${S.me.id}`]: voted ? deleteField() : S.me.name });
  if (!voted) track('vote', S.tripId);
}

async function makeFinal(id) {
  const b = branch(id);
  const ok = await confirmModal({
    title: `Make ${b.name} the final plan?`,
    body: 'Everyone in the trip will see it marked as the plan you went with. Anyone can reopen planning later.',
    confirm: 'Make it final',
  });
  if (!ok) return;
  await updateSpace(S.key, { finalBranchId: id, finalBy: S.me.name });
  track('final_picked', S.tripId);
  S.branchId = id;
  try {
    localStorage.setItem(`offshoot:v1:branch:${S.tripId}`, id);
  } catch {}
  setTab('plan');
  toast(`${b.name} is the final plan`);
}

function openRenameBranch(id) {
  const b = branch(id);
  const m = openModal(`<h2 class="modal-title">Rename branch</h2>
    <form id="rn" autocomplete="off">
      <label class="field"><span>Name</span><input name="name" required maxlength="50" value="${esc(b.name)}"></label>
      <label class="field"><span>What's different <em>optional</em></span><input name="note" maxlength="160" value="${esc(b.note || '')}"></label>
      <div class="modal-actions"><button type="button" class="btn btn-quiet" data-close>Cancel</button><button class="btn btn-primary">Save changes</button></div>
    </form>`);
  m.el.querySelector('#rn').addEventListener('submit', async (e) => {
    e.preventDefault();
    const f = new FormData(e.target);
    await updateBranch(S.key, id, { name: String(f.get('name')).trim(), note: String(f.get('note') || '').trim() });
    m.close();
    toast('Saved');
  });
}

async function removeBranch(id) {
  const b = branch(id);
  const ok = await confirmModal({
    title: `Delete ${b.name}?`,
    body: `This deletes the branch and its ${stopsOf(id).length} stops for everyone. Branches made from it stay.`,
    confirm: 'Delete branch',
    danger: true,
  });
  if (!ok) return;
  for (const child of S.branches.filter((x) => x.parentId === id)) {
    await updateBranch(S.key, child.id, { parentId: b.parentId || 'main' });
  }
  if (S.space.finalBranchId === id) await updateSpace(S.key, { finalBranchId: null, finalBy: null });
  await deleteBranch(S.key, id, stopsOf(id));
  if (S.branchId === id) setBranch(b.parentId || 'main');
  toast(`Deleted ${b.name}`);
}

// ---------------------------------------------------------------------------
// Compare two branches

const originOf = (s) => s.originId || s.id;
const samePlace = (a, b) => a.name === b.name && Math.abs(a.lat - b.lat) < 1e-5 && Math.abs(a.lon - b.lon) < 1e-5;

function diffBranches(aId, bId) {
  const A = stopsOf(aId);
  const B = stopsOf(bId);
  const mapA = new Map(A.map((s) => [originOf(s), s]));
  const mapB = new Map(B.map((s) => [originOf(s), s]));
  const rows = [];
  const summary = { swapped: 0, added: 0, removed: 0, route: 0, moved: 0, edited: 0 };
  // Rows in B's order, then anything only in A.
  for (const b of B) {
    const a = mapA.get(originOf(b));
    if (!a) {
      rows.push({ day: b.day ?? 0, a: null, b, kind: 'added' });
      summary.added++;
      continue;
    }
    const kinds = [];
    if (!samePlace(a, b)) kinds.push('swapped');
    if ((a.day ?? 0) !== (b.day ?? 0)) kinds.push('moved');
    const ma = a.next?.mode || 'drive';
    const mb = b.next?.mode || 'drive';
    if (ma !== mb || (a.next?.route || 0) !== (b.next?.route || 0)) kinds.push('route');
    if (!kinds.length && ((a.time || '') !== (b.time || '') || (a.note || '') !== (b.note || ''))) kinds.push('edited');
    kinds.forEach((k) => summary[k]++);
    rows.push({ day: b.day ?? 0, a, b, kind: kinds[0] || 'same', kinds });
  }
  for (const a of A) {
    if (!mapB.has(originOf(a))) {
      rows.push({ day: a.day ?? 0, a, b: null, kind: 'removed' });
      summary.removed++;
    }
  }
  rows.sort((x, y) => x.day - y.day || ((x.b || x.a).order ?? 0) - ((y.b || y.a).order ?? 0));
  return { rows, summary };
}

function diffSentence(s) {
  const parts = [];
  if (s.swapped) parts.push(`${s.swapped} stop${s.swapped === 1 ? '' : 's'} swapped`);
  if (s.added) parts.push(`${s.added} added`);
  if (s.removed) parts.push(`${s.removed} removed`);
  if (s.moved) parts.push(`${s.moved} moved to another day`);
  if (s.route) parts.push(`${s.route} route${s.route === 1 ? '' : 's'} changed`);
  if (s.edited) parts.push(`${s.edited} with edited notes or times`);
  if (!parts.length) return 'No differences yet';
  const txt = parts.join(', ');
  return txt.charAt(0).toUpperCase() + txt.slice(1);
}

const KIND_LABEL = {
  same: 'Same',
  swapped: 'Swapped',
  added: 'Only here',
  removed: 'Not in this one',
  route: 'Different route',
  moved: 'Different day',
  edited: 'Edited',
};

async function travelTotal(branchId) {
  const seq = sequence(branchId);
  let total = 0;
  let unknown = 0;
  for (let i = 0; i < seq.length - 1; i++) {
    const a = seq[i];
    const b = seq[i + 1];
    const modeId = a.next?.mode || defaultModeFor(a, b);
    const r = await getRoute(a, b, modeId);
    const rt = r.routes[Math.min(a.next?.route || 0, r.routes.length - 1)];
    if (rt?.duration != null && !r.failed) total += rt.duration;
    else unknown++;
  }
  return { total, unknown };
}

function renderCompare() {
  const pane = $('#comparePane');
  if (S.branches.length < 2) {
    pane.innerHTML = `<div class="pane-head"><h2 class="h-pane">Compare</h2>
      <p class="muted">You need at least two branches to compare. Branch off from the plan, change something, and come back here to see both versions side by side.</p>
      <button class="btn btn-primary btn-sm" data-act="branchOff">Branch off</button></div>`;
    return;
  }
  const cur = currentBranch();
  if (!branch(S.compareB)) S.compareB = cur.id;
  if (!branch(S.compareA) || S.compareA === S.compareB) {
    const b = branch(S.compareB);
    S.compareA = (b.parentId && branch(b.parentId) ? b.parentId : S.branches.find((x) => x.id !== S.compareB).id);
  }
  const A = branch(S.compareA);
  const B = branch(S.compareB);
  const { rows, summary } = diffBranches(A.id, B.id);
  const opt = (sel) => S.branches.map((b) => `<option value="${esc(b.id)}" ${b.id === sel ? 'selected' : ''}>${esc(b.name)}</option>`).join('');
  const days = Math.max(0, ...rows.map((r) => r.day)) + 1;
  let body = '';
  for (let d = 0; d < days; d++) {
    const dr = rows.filter((r) => r.day === d);
    if (!dr.length) continue;
    body += `<h3 class="cmp-day">${esc(dayLabel(d, S.space.startDate))}</h3>`;
    body += dr
      .map((r) => {
        const showRoute = (r.kinds || []).includes('route');
        const cell = (s, side) =>
          s
            ? `<div class="cmp-cell" style="--c:${esc(side.color)}"><span class="cmp-name">${esc(s.name)}</span><span class="cmp-sub">${esc(
                [s.time, s.category, showRoute ? `${modeById(s.next?.mode || 'drive').label} to the next stop${s.next?.route ? ` (route ${s.next.route + 1})` : ''}` : '']
                  .filter(Boolean)
                  .join(', ')
              )}</span></div>`
            : `<div class="cmp-cell cmp-none">Not in ${esc(side.name)}</div>`;
        return `<div class="cmp-row kind-${r.kind}">
          ${cell(r.a, A)}${cell(r.b, B)}
          <span class="cmp-kind">${esc((r.kinds && r.kinds.length ? r.kinds : [r.kind]).map((k) => KIND_LABEL[k]).join(', '))}</span>
        </div>`;
      })
      .join('');
  }
  pane.innerHTML = `
    <div class="pane-head">
      <h2 class="h-pane">Compare</h2>
      <div class="cmp-pick">
        <label class="field"><span>This branch</span><select data-act="cmpA">${opt(A.id)}</select></label>
        <label class="field"><span>Against</span><select data-act="cmpB">${opt(B.id)}</select></label>
      </div>
      <p class="cmp-summary"><strong>${esc(B.name)}</strong> compared with <strong>${esc(A.name)}</strong>: ${esc(diffSentence(summary))}.</p>
      <p class="cmp-travel" id="cmpTravel">Adding up travel time</p>
    </div>
    <div class="cmp-cols"><span style="--c:${esc(A.color)}">${esc(A.name)}</span><span style="--c:${esc(B.color)}">${esc(B.name)}</span></div>
    <div class="cmp">${body || '<p class="muted">Both branches are empty.</p>'}</div>
    <div class="cmp-actions">
      <button class="btn btn-ghost btn-sm" data-act="switch" data-id="${esc(A.id)}">Open ${esc(A.name)}</button>
      <button class="btn btn-ghost btn-sm" data-act="switch" data-id="${esc(B.id)}">Open ${esc(B.name)}</button>
    </div>`;
  Promise.all([travelTotal(A.id), travelTotal(B.id)]).then(([ta, tb]) => {
    const el = $('#cmpTravel');
    if (!el) return;
    const f = (t) => (t.total ? fmtDuration(t.total) : 'unknown') + (t.unknown ? ` plus ${t.unknown} train, bus or flight leg${t.unknown === 1 ? '' : 's'}` : '');
    el.textContent = `Travel between stops: ${A.name}, ${f(ta)}. ${B.name}, ${f(tb)}.`;
  });
}

// ---------------------------------------------------------------------------
// Share and settings

function openShare(justCreated) {
  const link = tripUrl(S.tripId);
  const pw = S.password;
  const hasPw = !!pw;
  const msg = () => {
    const withPw = hasPw && m.el.querySelector('#incPw')?.checked;
    return `Help plan ${S.space.name} on Offshoot: ${link}${withPw ? `\nPassword: ${pw}` : ''}`;
  };
  const m = openModal(`
    <h2 class="modal-title">${justCreated ? 'Your trip is ready. Invite your group.' : 'Invite your group'}</h2>
    <p class="modal-body">Send this to the group chat. People open the link, type their name${hasPw ? ' and the password' : ''}, and they're in. No account or app needed.</p>
    <label class="field"><span>Trip link</span><input readonly value="${esc(link)}" id="shareLink"></label>
    ${hasPw ? `<label class="check"><input type="checkbox" id="incPw" checked> Put the password in the message</label>` : `<p class="fine">This trip has no password, so anyone with the link can edit it. You can add one by starting a new trip.</p>`}
    <div class="modal-actions">
      <button class="btn btn-quiet" data-close>Done</button>
      <button class="btn btn-ghost" id="copyLink">Copy link</button>
      <button class="btn btn-primary" id="copyMsg">Copy invite message</button>
    </div>`);
  m.el.querySelector('#copyLink').addEventListener('click', async () => {
    track('invite_copied', S.tripId);
    (await copyText(link)) ? toast('Link copied') : toast('Select the link and copy it', 'err');
  });
  m.el.querySelector('#copyMsg').addEventListener('click', async () => {
    track('invite_copied', S.tripId);
    (await copyText(msg())) ? toast('Invite message copied') : toast('Copy did not work in this browser', 'err');
  });
  m.el.querySelector('#shareLink').addEventListener('focus', (e) => e.target.select());
}

function openSettings() {
  const m = openModal(`
    <h2 class="modal-title">Trip settings</h2>
    <form id="ts" autocomplete="off">
      <label class="field"><span>Trip name</span><input name="name" required maxlength="80" value="${esc(S.space.name)}"></label>
      <label class="field"><span>First day <em>optional</em></span><input name="startDate" type="date" value="${esc(S.space.startDate || '')}"></label>
      <p class="fine">You're in this trip as ${esc(S.me.name)}.</p>
      <div class="modal-actions spread">
        <button type="button" class="btn btn-danger-quiet btn-sm" id="leave">Remove from this device</button>
        <div><button type="button" class="btn btn-quiet" data-close>Cancel</button><button class="btn btn-primary">Save changes</button></div>
      </div>
    </form>`);
  m.el.querySelector('#ts').addEventListener('submit', async (e) => {
    e.preventDefault();
    const f = new FormData(e.target);
    await updateSpace(S.key, { name: String(f.get('name')).trim(), startDate: String(f.get('startDate') || '') });
    m.close();
    toast('Saved');
  });
  m.el.querySelector('#leave').addEventListener('click', async () => {
    m.close();
    const ok = await confirmModal({
      title: 'Remove this trip from this device?',
      body: "The trip stays for everyone else. You'll need the link (and password) to open it again.",
      confirm: 'Remove',
    });
    if (!ok) return;
    forgetTrip(S.tripId);
    goHome();
  });
}

boot();
