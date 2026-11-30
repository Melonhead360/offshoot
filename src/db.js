// Firestore access.
//
// Layout:
//   trips/{tripId}            public stub: { name, salt, hasPassword, createdAt }
//   spaces/{key}              the trip itself, where key = sha256(tripId|password|salt)
//   spaces/{key}/branches/*   branches (the main plan is one of them)
//   spaces/{key}/stops/*      stops, each tagged with its branchId
//
// Security rules allow reading a space only by its exact key and never allow
// listing spaces, so without the password nobody can find or edit the trip.

import { initializeApp } from 'firebase/app';
import {
  getFirestore,
  doc,
  getDoc,
  setDoc,
  updateDoc,
  deleteDoc,
  collection,
  onSnapshot,
  writeBatch,
  serverTimestamp,
  deleteField,
} from 'firebase/firestore';
import { firebaseConfig } from './config.js';
import { uid, sha256Hex } from './util.js';

const app = initializeApp(firebaseConfig);
export const db = getFirestore(app);

export const BRANCH_COLORS = ['#2F7D5B', '#D99A1E', '#4F63D2', '#C94672', '#1B93A8', '#7E52BF', '#C25F27', '#5E7F1F'];

export async function spaceKey(tripId, password, salt) {
  return sha256Hex(`${tripId}|${password || ''}|${salt}`);
}

// ---------------------------------------------------------------------------
// Local memory of trips this browser has joined.

const LS = 'offshoot:v1:';
export function savedTrip(tripId) {
  try {
    return JSON.parse(localStorage.getItem(LS + 'trip:' + tripId) || 'null');
  } catch {
    return null;
  }
}
export function saveTrip(tripId, data) {
  try {
    localStorage.setItem(LS + 'trip:' + tripId, JSON.stringify(data));
    const list = recentTrips().filter((t) => t.tripId !== tripId);
    list.unshift({ tripId, name: data.tripName, at: Date.now() });
    localStorage.setItem(LS + 'recent', JSON.stringify(list.slice(0, 12)));
  } catch {}
}
export function forgetTrip(tripId) {
  try {
    localStorage.removeItem(LS + 'trip:' + tripId);
    localStorage.setItem(LS + 'recent', JSON.stringify(recentTrips().filter((t) => t.tripId !== tripId)));
  } catch {}
}
export function recentTrips() {
  try {
    return JSON.parse(localStorage.getItem(LS + 'recent') || '[]');
  } catch {
    return [];
  }
}
export function lastName() {
  try {
    return localStorage.getItem(LS + 'name') || '';
  } catch {
    return '';
  }
}
export function rememberName(n) {
  try {
    localStorage.setItem(LS + 'name', n);
  } catch {}
}

// ---------------------------------------------------------------------------
// Create and join

export async function createTrip({ tripName, personName, password, startDate }) {
  const tripId = uid(10);
  const salt = uid(16);
  const key = await spaceKey(tripId, password, salt);
  const me = { id: uid(8), name: personName, color: pickPersonColor(personName) };
  const mainId = 'main';
  const batch = writeBatch(db);
  batch.set(doc(db, 'trips', tripId), {
    name: tripName,
    salt,
    hasPassword: !!password,
    createdAt: serverTimestamp(),
  });
  batch.set(doc(db, 'spaces', key), {
    tripId,
    name: tripName,
    startDate: startDate || '',
    createdAt: serverTimestamp(),
    createdBy: me.name,
    finalBranchId: null,
    finalBy: null,
    members: { [me.id]: { name: me.name, color: me.color, joinedAt: Date.now() } },
  });
  batch.set(doc(db, 'spaces', key, 'branches', mainId), {
    name: 'Main plan',
    color: BRANCH_COLORS[0],
    parentId: null,
    note: '',
    dayCount: 1,
    votes: {},
    createdBy: me.name,
    createdAt: serverTimestamp(),
    order: 0,
  });
  await batch.commit();
  saveTrip(tripId, { key, me, tripName });
  rememberName(personName);
  return { tripId, key, me };
}

export async function getTripStub(tripId) {
  const snap = await getDoc(doc(db, 'trips', tripId));
  return snap.exists() ? { id: tripId, ...snap.data() } : null;
}

export async function joinTrip(stub, { personName, password }) {
  const key = await spaceKey(stub.id, password, stub.salt);
  const snap = await getDoc(doc(db, 'spaces', key));
  if (!snap.exists()) return null;
  const me = { id: uid(8), name: personName, color: pickPersonColor(personName) };
  await updateDoc(doc(db, 'spaces', key), {
    [`members.${me.id}`]: { name: me.name, color: me.color, joinedAt: Date.now() },
  });
  saveTrip(stub.id, { key, me, tripName: stub.name });
  rememberName(personName);
  return { key, me };
}

const PERSON_COLORS = ['#2F7D5B', '#D99A1E', '#4F63D2', '#C94672', '#1B93A8', '#7E52BF', '#C25F27', '#3D6E8F'];
function pickPersonColor(name) {
  let h = 0;
  for (const c of String(name)) h = (h * 31 + c.charCodeAt(0)) >>> 0;
  return PERSON_COLORS[h % PERSON_COLORS.length];
}

// ---------------------------------------------------------------------------
// Live data

export function watchTrip(key, { onSpace, onBranches, onStops, onError }) {
  const unsubs = [
    onSnapshot(
      doc(db, 'spaces', key),
      (s) => onSpace(s.exists() ? s.data() : null),
      onError
    ),
    onSnapshot(
      collection(db, 'spaces', key, 'branches'),
      (qs) => onBranches(qs.docs.map((d) => ({ id: d.id, ...d.data() }))),
      onError
    ),
    onSnapshot(
      collection(db, 'spaces', key, 'stops'),
      (qs) => onStops(qs.docs.map((d) => ({ id: d.id, ...d.data() }))),
      onError
    ),
  ];
  return () => unsubs.forEach((u) => u());
}

// ---------------------------------------------------------------------------
// Writes

export const updateSpace = (key, data) => updateDoc(doc(db, 'spaces', key), data);

export const touchMember = (key, me) =>
  updateDoc(doc(db, 'spaces', key), {
    [`members.${me.id}`]: { name: me.name, color: me.color, joinedAt: Date.now() },
  }).catch(() => {});

export async function addStop(key, stop) {
  const id = uid(14);
  await setDoc(doc(db, 'spaces', key, 'stops', id), { ...stop, createdAt: serverTimestamp(), updatedAt: serverTimestamp() });
  return id;
}

export const updateStop = (key, id, data) =>
  updateDoc(doc(db, 'spaces', key, 'stops', id), { ...data, updatedAt: serverTimestamp() });

export const deleteStop = (key, id) => deleteDoc(doc(db, 'spaces', key, 'stops', id));

export const updateBranch = (key, id, data) => updateDoc(doc(db, 'spaces', key, 'branches', id), data);

export { deleteField, serverTimestamp };

// Rewrites the order field of a list of stops in one batch.
export async function reorderStops(key, updates) {
  const batch = writeBatch(db);
  for (const u of updates) {
    const { id, ...data } = u;
    batch.update(doc(db, 'spaces', key, 'stops', id), data);
  }
  await batch.commit();
}

// Creates a new branch as a full copy of `source` (its stops included).
// Each copied stop keeps an originId so branches can be compared stop by stop.
export async function branchOff(key, { source, sourceStops, name, note, me, colorIndex, order }) {
  const id = uid(10);
  const batch = writeBatch(db);
  batch.set(doc(db, 'spaces', key, 'branches', id), {
    name,
    note: note || '',
    color: BRANCH_COLORS[colorIndex % BRANCH_COLORS.length],
    parentId: source.id,
    dayCount: source.dayCount || 1,
    votes: {},
    createdBy: me.name,
    createdAt: serverTimestamp(),
    order,
  });
  const idMap = {};
  for (const s of sourceStops) {
    const nid = uid(14);
    idMap[s.id] = nid;
    const { id: _old, createdAt, updatedAt, ...rest } = s;
    batch.set(doc(db, 'spaces', key, 'stops', nid), {
      ...rest,
      branchId: id,
      originId: s.originId || s.id,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
  }
  await batch.commit();
  return { id, idMap };
}

export async function deleteBranch(key, branchId, stops) {
  const batch = writeBatch(db);
  for (const s of stops) batch.delete(doc(db, 'spaces', key, 'stops', s.id));
  batch.delete(doc(db, 'spaces', key, 'branches', branchId));
  await batch.commit();
}
