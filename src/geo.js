// Place search, photo/description lookup and routing.
// Everything here uses free, keyless services:
//   Photon (OpenStreetMap search), Nominatim as a fallback,
//   Wikipedia for photos and descriptions,
//   OSRM routing servers for driving, walking and biking routes.
// Transit and flights link out to Google Maps instead of drawing a road route.

import { haversine } from './util.js';

// ---------------------------------------------------------------------------
// Categories

const CATEGORY_NAMES = {
  restaurant: 'Restaurant', cafe: 'Cafe', fast_food: 'Fast food', bar: 'Bar', pub: 'Pub',
  ice_cream: 'Ice cream', bakery: 'Bakery', food_court: 'Food court', biergarten: 'Beer garden',
  hotel: 'Hotel', motel: 'Motel', hostel: 'Hostel', guest_house: 'Guest house', apartment: 'Rental',
  camp_site: 'Campground', museum: 'Museum', gallery: 'Gallery', attraction: 'Attraction',
  viewpoint: 'Viewpoint', zoo: 'Zoo', aquarium: 'Aquarium', theme_park: 'Theme park',
  park: 'Park', beach: 'Beach', garden: 'Garden', nature_reserve: 'Nature reserve',
  stadium: 'Stadium', theatre: 'Theater', cinema: 'Movie theater', nightclub: 'Club',
  station: 'Station', aerodrome: 'Airport', bus_station: 'Bus station', ferry_terminal: 'Ferry',
  city: 'City', town: 'Town', village: 'Village', hamlet: 'Village', suburb: 'Neighborhood',
  neighbourhood: 'Neighborhood', state: 'State', country: 'Country', island: 'Island',
  peak: 'Mountain', mall: 'Mall', supermarket: 'Grocery store', marketplace: 'Market',
  monument: 'Monument', memorial: 'Memorial', castle: 'Castle', ruins: 'Ruins',
  place_of_worship: 'Place of worship', university: 'University', college: 'College',
  library: 'Library', water_park: 'Water park', sports_centre: 'Sports center',
  golf_course: 'Golf course', marina: 'Marina', lighthouse: 'Lighthouse', bridge: 'Bridge',
  tower: 'Tower', arts_centre: 'Arts center', ski: 'Ski area', winery: 'Winery', brewery: 'Brewery',
};

export function categoryLabel(osmKey, osmValue) {
  if (osmValue && CATEGORY_NAMES[osmValue]) return CATEGORY_NAMES[osmValue];
  if (osmKey === 'highway' || osmKey === 'building') return 'Address';
  if (osmKey === 'railway') return 'Station';
  if (osmValue && osmValue !== 'yes') {
    const s = osmValue.replace(/_/g, ' ');
    return s.charAt(0).toUpperCase() + s.slice(1);
  }
  return 'Place';
}

const AREA_TYPES = new Set(['city', 'town', 'village', 'hamlet', 'state', 'country', 'island', 'suburb', 'neighbourhood', 'county', 'region']);
export const isArea = (osmValue) => AREA_TYPES.has(osmValue);

// ---------------------------------------------------------------------------
// Search

const US_STATES = {
  Alabama: 'AL', Alaska: 'AK', Arizona: 'AZ', Arkansas: 'AR', California: 'CA', Colorado: 'CO', Connecticut: 'CT',
  Delaware: 'DE', 'District of Columbia': 'DC', Florida: 'FL', Georgia: 'GA', Hawaii: 'HI', Idaho: 'ID', Illinois: 'IL',
  Indiana: 'IN', Iowa: 'IA', Kansas: 'KS', Kentucky: 'KY', Louisiana: 'LA', Maine: 'ME', Maryland: 'MD',
  Massachusetts: 'MA', Michigan: 'MI', Minnesota: 'MN', Mississippi: 'MS', Missouri: 'MO', Montana: 'MT',
  Nebraska: 'NE', Nevada: 'NV', 'New Hampshire': 'NH', 'New Jersey': 'NJ', 'New Mexico': 'NM', 'New York': 'NY',
  'North Carolina': 'NC', 'North Dakota': 'ND', Ohio: 'OH', Oklahoma: 'OK', Oregon: 'OR', Pennsylvania: 'PA',
  'Rhode Island': 'RI', 'South Carolina': 'SC', 'South Dakota': 'SD', Tennessee: 'TN', Texas: 'TX', Utah: 'UT',
  Vermont: 'VT', Virginia: 'VA', Washington: 'WA', 'West Virginia': 'WV', Wisconsin: 'WI', Wyoming: 'WY',
};
const stateShort = (state, cc) => (cc === 'US' && US_STATES[state]) || state;

function photonToPlace(f) {
  const p = f.properties || {};
  const [lon, lat] = f.geometry.coordinates;
  let name = p.name;
  if (!name) name = [p.housenumber, p.street].filter(Boolean).join(' ') || p.city || 'Unnamed place';
  const st = stateShort(p.state, p.countrycode);
  const locality = [p.city && p.city !== name ? p.city : null, st, p.countrycode === 'US' ? null : p.country]
    .filter(Boolean)
    .join(', ');
  const street = [p.housenumber, p.street].filter(Boolean).join(' ');
  const address = [street, p.city, st, p.postcode].filter(Boolean).join(', ');
  return {
    name,
    lat,
    lon,
    address: address || locality,
    locality,
    category: categoryLabel(p.osm_key, p.osm_value),
    osmValue: p.osm_value || '',
    osmId: p.osm_type && p.osm_id ? `${p.osm_type}${p.osm_id}` : '',
  };
}

export async function searchPlaces(query, near) {
  const q = query.trim();
  if (q.length < 2) return [];
  const params = new URLSearchParams({ q, limit: '8', lang: 'en' });
  if (near) {
    params.set('lat', near.lat.toFixed(4));
    params.set('lon', near.lon.toFixed(4));
    params.set('location_bias_scale', '0.2');
    params.set('zoom', '11');
  }
  try {
    const res = await fetch(`https://photon.komoot.io/api/?${params}`);
    if (!res.ok) throw new Error('photon ' + res.status);
    const data = await res.json();
    const seen = new Set();
    const list = (data.features || [])
      .map(photonToPlace)
      .filter((p) => {
        const k = p.osmId || `${p.name}|${p.lat.toFixed(3)}`;
        if (seen.has(k)) return false;
        seen.add(k);
        return true;
      });
    if (!near) return list;
    // Keep Photon's order, but put places near the trip ahead of far-away matches
    // (cities and regions are allowed to be far, since people add new destinations).
    const far = (p) => !isArea(p.osmValue) && haversine(near, p) > 400000;
    return [...list.filter((p) => !far(p)), ...list.filter(far)];
  } catch (e) {
    // Fallback: Nominatim
    const np = new URLSearchParams({ q, format: 'jsonv2', limit: '8', addressdetails: '1' });
    const res = await fetch(`https://nominatim.openstreetmap.org/search?${np}`);
    if (!res.ok) throw new Error('Search is unavailable right now. Try again in a minute.');
    const data = await res.json();
    return data.map((r) => {
      const a = r.address || {};
      const city = a.city || a.town || a.village || a.hamlet;
      return {
        name: r.name || r.display_name.split(',')[0],
        lat: +r.lat,
        lon: +r.lon,
        address: r.display_name.split(',').slice(0, 4).join(',').trim(),
        locality: [city, a.state].filter(Boolean).join(', '),
        category: categoryLabel(r.category, r.type),
        osmValue: r.type || '',
        osmId: `${(r.osm_type || '').charAt(0).toUpperCase()}${r.osm_id}`,
      };
    });
  }
}

// ---------------------------------------------------------------------------
// Wikipedia photos and descriptions

const norm = (s) =>
  String(s || '')
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/\(.*?\)/g, ' ')
    .replace(/[^a-z0-9 ]+/g, ' ')
    .replace(/\b(the|of|and|a|an)\b/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

const GENERIC_EXTRA = ['district', 'historic', 'list', 'line', 'history', 'area', 'complex', 'metropolitan', 'county', 'township', 'neighborhood', 'station', 'airport', 'bridge', 'tunnel', 'route'];

export function nameScore(name, title) {
  const n = norm(name);
  const t = norm(title.split(',')[0]);
  if (!n || !t) return 0;
  if (n === t) return 1;
  const nt = n.split(' ');
  const tt = new Set(t.split(' '));
  const hit = nt.filter((w) => tt.has(w)).length;
  let score = hit / nt.length;
  const tExtra = tt.size - hit;
  score -= Math.min(0.3, tExtra * 0.08);
  if (n.length >= 4 && (' ' + t + ' ').includes(' ' + n + ' ')) score = Math.max(score, 0.9);
  else if (t.length >= 4 && (' ' + n + ' ').includes(' ' + t + ' ')) score = Math.max(score, 0.6);
  // Articles about the area around a place, or lists and lines, are not the place itself.
  const nset = new Set(nt);
  for (const w of GENERIC_EXTRA) if (tt.has(w) && !nset.has(w)) score -= 0.25;
  return score;
}

function trimExtract(text) {
  if (!text) return '';
  const clean = text.replace(/\s+/g, ' ').replace(/\s\(.*?\)/g, '').trim();
  const sentences = clean.match(/[^.!?]+[.!?]+/g) || [clean];
  let out = '';
  for (const s of sentences) {
    if ((out + s).length > 260 && out) break;
    out += s;
  }
  return out.trim();
}

const WIKI = 'https://en.wikipedia.org/w/api.php';
const WIKI_PROPS = {
  prop: 'pageimages|extracts|coordinates',
  piprop: 'thumbnail',
  pithumbsize: '640',
  pilimit: '50',
  colimit: '50',
  exintro: '1',
  explaintext: '1',
  exlimit: '20',
  format: 'json',
  formatversion: '2',
  origin: '*',
};

async function wikiQuery(extra) {
  const params = new URLSearchParams({ action: 'query', ...WIKI_PROPS, ...extra });
  const res = await fetch(`${WIKI}?${params}`);
  if (!res.ok) return [];
  const data = await res.json();
  return data?.query?.pages || [];
}

// Returns { photoUrl, description, wikiTitle } or null.
export async function lookupPlaceInfo(place) {
  const area = isArea(place.osmValue);
  const here = { lat: place.lat, lon: place.lon };
  const candidates = [];
  try {
    if (!area) {
      const pages = await wikiQuery({
        generator: 'geosearch',
        ggscoord: `${place.lat}|${place.lon}`,
        ggsradius: '1500',
        ggslimit: '20',
      });
      candidates.push(...pages);
    }
    const searchTerm = area || !place.locality ? place.name : `${place.name} ${place.locality.split(',')[0]}`;
    const pages2 = await wikiQuery({ generator: 'search', gsrsearch: searchTerm, gsrlimit: '6' });
    candidates.push(...pages2);
  } catch {
    return null;
  }
  let best = null;
  let bestScore = 0;
  const seen = new Set();
  for (const p of candidates) {
    if (!p || seen.has(p.pageid)) continue;
    seen.add(p.pageid);
    let score = nameScore(place.name, p.title);
    const c = p.coordinates && p.coordinates[0];
    if (c) {
      const d = haversine(here, { lat: c.lat, lon: c.lon });
      const limit = area ? 40000 : 2500;
      if (d > limit) continue;
      score += area ? 0.05 : Math.max(0, 0.15 - d / 20000);
    } else if (!area) {
      score -= 0.1; // no coordinates on a point of interest: be a little careful
    }
    if (/disambiguation/i.test(p.extract || '') || /may refer to/i.test(p.extract || '')) continue;
    if (score > bestScore) {
      bestScore = score;
      best = p;
    }
  }
  if (!best || bestScore < 0.62) return null;
  return {
    photoUrl: best.thumbnail?.source || '',
    description: trimExtract(best.extract),
    wikiTitle: best.title,
  };
}

// ---------------------------------------------------------------------------
// Routing

export const MODES = [
  { id: 'drive', label: 'Drive', road: 'car', google: 'driving' },
  { id: 'taxi', label: 'Taxi', road: 'car', google: 'driving' },
  { id: 'walk', label: 'Walk', road: 'foot', google: 'walking' },
  { id: 'bike', label: 'Bike', road: 'bike', google: 'bicycling' },
  { id: 'transit', label: 'Train or bus', road: null, google: 'transit' },
  { id: 'flight', label: 'Flight', road: null, google: null },
];
export const modeById = (id) => MODES.find((m) => m.id === id) || MODES[0];

export function defaultModeFor(a, b) {
  const d = haversine(a, b);
  if (d < 1300) return 'walk';
  if (d > 900000) return 'flight';
  return 'drive';
}

const routeCache = new Map();

function roadName(leg) {
  const s = (leg && leg.summary) || '';
  return s.split(',').map((x) => x.trim()).filter(Boolean).slice(0, 2).join(' and ');
}

// Returns { routes: [{ coords: [[lat,lon]...], distance, duration, via }] }
export async function getRoute(a, b, modeId) {
  const mode = modeById(modeId);
  const straight = {
    routes: [
      {
        coords: [
          [a.lat, a.lon],
          [b.lat, b.lon],
        ],
        distance: haversine(a, b),
        duration: null,
        via: '',
        straight: true,
      },
    ],
  };
  if (!mode.road) return straight;
  const key = `${mode.road}|${a.lat.toFixed(5)},${a.lon.toFixed(5)}|${b.lat.toFixed(5)},${b.lon.toFixed(5)}`;
  if (routeCache.has(key)) return routeCache.get(key);
  const p = (async () => {
    const coords = `${a.lon},${a.lat};${b.lon},${b.lat}`;
    const q = 'overview=full&geometries=geojson&alternatives=3&steps=true';
    const urls = [`https://routing.openstreetmap.de/routed-${mode.road}/route/v1/driving/${coords}?${q}`];
    if (mode.road === 'car') urls.push(`https://router.project-osrm.org/route/v1/driving/${coords}?${q}`);
    for (const url of urls) {
      try {
        const res = await fetch(url);
        if (!res.ok) continue;
        const data = await res.json();
        if (data.code !== 'Ok' || !data.routes?.length) continue;
        return {
          routes: data.routes.map((r) => ({
            coords: r.geometry.coordinates.map(([lon, lat]) => [lat, lon]),
            distance: r.distance,
            duration: r.duration,
            via: roadName(r.legs && r.legs[0]),
          })),
        };
      } catch {}
    }
    return { ...straight, failed: true };
  })();
  routeCache.set(key, p);
  const result = await p;
  if (result.failed) routeCache.delete(key);
  return result;
}

// ---------------------------------------------------------------------------
// Google Maps links (no API key needed)

export function googlePlaceUrl(stop) {
  const query = [stop.name, stop.locality || stop.address].filter(Boolean).join(', ');
  return `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(query || `${stop.lat},${stop.lon}`)}`;
}

export function googleDirectionsUrl(a, b, modeId) {
  const mode = modeById(modeId);
  const params = new URLSearchParams({
    api: '1',
    origin: `${a.lat},${a.lon}`,
    destination: `${b.lat},${b.lon}`,
  });
  if (mode.google) params.set('travelmode', mode.google);
  return `https://www.google.com/maps/dir/?${params}`;
}
