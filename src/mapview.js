// Map tab: pins for every stop and routes between them, drawn with Leaflet
// on free OpenStreetMap-based tiles.

import L from 'leaflet';
import { esc } from './util.js';
import { getRoute, modeById, googlePlaceUrl } from './geo.js';

let map = null;
let layer = null;
let overlayLayer = null;
let lastFitKey = '';
let drawToken = 0;

export function ensureMap(el) {
  if (map) return map;
  map = L.map(el, { zoomControl: true, attributionControl: true }).setView([39.95, -75.16], 11);
  L.tileLayer('https://{s}.basemaps.cartocdn.com/rastertiles/voyager/{z}/{x}/{y}{r}.png', {
    maxZoom: 19,
    subdomains: 'abcd',
    attribution:
      '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors &copy; <a href="https://carto.com/attributions">CARTO</a>',
  }).addTo(map);
  layer = L.layerGroup().addTo(map);
  overlayLayer = L.layerGroup().addTo(map);
  return map;
}

export function refreshSize() {
  if (map) setTimeout(() => map.invalidateSize(), 60);
}

function pinIcon(n, color, ghost) {
  return L.divIcon({
    className: 'pin-wrap',
    html: `<div class="pin${ghost ? ' pin-ghost' : ''}" style="--c:${color}"><span>${n}</span></div>`,
    iconSize: [30, 38],
    iconAnchor: [15, 36],
    popupAnchor: [0, -32],
  });
}

// seq: ordered list of stops ({...stop, dayIndex}) for one branch.
async function drawSequence(group, seq, color, { ghost = false, token, onLeg }) {
  const latlngs = [];
  seq.forEach((s, i) => {
    latlngs.push([s.lat, s.lon]);
    const m = L.marker([s.lat, s.lon], { icon: pinIcon(i + 1, color, ghost), keyboard: true, title: s.name, opacity: ghost ? 0.8 : 1 });
    m.bindPopup(
      `<div class="pop"><strong>${esc(s.name)}</strong><span>Day ${s.dayIndex + 1}${s.category ? `, ${esc(s.category)}` : ''}</span>
       <a href="${googlePlaceUrl(s)}" target="_blank" rel="noopener">Open in Google Maps</a></div>`
    );
    group.addLayer(m);
  });
  for (let i = 0; i < seq.length - 1; i++) {
    const a = seq[i];
    const b = seq[i + 1];
    const modeId = a.next?.mode || 'drive';
    const mode = modeById(modeId);
    const r = await getRoute(a, b, modeId);
    if (token !== drawToken) return latlngs;
    const routes = r.routes || [];
    const pick = Math.min(a.next?.route || 0, Math.max(0, routes.length - 1));
    const route = routes[pick];
    if (!route) continue;
    const dashed = route.straight || !mode.road;
    group.addLayer(
      L.polyline(route.coords, {
        color,
        weight: ghost ? 4 : 5,
        opacity: ghost ? 0.55 : 0.85,
        dashArray: dashed ? '2 10' : ghost ? '8 8' : null,
        lineCap: 'round',
      })
    );
    onLeg && onLeg(a, route);
  }
  return latlngs;
}

export async function drawMap({ seq, color, overlaySeq, overlayColor, fitKey }) {
  if (!map) return;
  const token = ++drawToken;
  layer.clearLayers();
  overlayLayer.clearLayers();
  const all = seq.map((s) => [s.lat, s.lon]).concat((overlaySeq || []).map((s) => [s.lat, s.lon]));
  if (all.length && fitKey !== lastFitKey) {
    lastFitKey = fitKey;
    if (all.length === 1) map.setView(all[0], 13);
    else map.fitBounds(L.latLngBounds(all).pad(0.15), { maxZoom: 15 });
  }
  const jobs = [drawSequence(layer, seq, color, { token })];
  if (overlaySeq && overlaySeq.length) jobs.push(drawSequence(overlayLayer, overlaySeq, overlayColor, { ghost: true, token }));
  await Promise.all(jobs);
}

export function focusStop(stop) {
  if (!map) return;
  map.setView([stop.lat, stop.lon], Math.max(map.getZoom(), 14));
}

export function getCenter() {
  if (!map) return null;
  const c = map.getCenter();
  return { lat: c.lat, lon: c.lng };
}
