import { db, ts } from './firebase.js';
import { MS, toDateKey, uid as genId } from './utils.js';

import {
  collection,
  doc,
  getDoc,
  setDoc,
  updateDoc,
  deleteDoc,
  getDocs,
  query,
  orderBy,
  where,
  onSnapshot,
  writeBatch
} from 'https://www.gstatic.com/firebasejs/12.8.0/firebase-firestore.js';

// ----------------------------
// Paths / Refs
// ----------------------------

export function userPath(uid) {
  return `users/${uid}`;
}

export function settingsRef(uid) {
  return doc(db, userPath(uid), 'settings', 'main');
}

export function categoriesCol(uid) {
  return collection(db, userPath(uid), 'categories');
}

export function tasksCol(uid) {
  return collection(db, userPath(uid), 'tasks');
}

export function dayRef(uid, dateKey) {
  return doc(db, userPath(uid), 'days', dateKey);
}

export function segmentsCol(uid, dateKey) {
  return collection(db, userPath(uid), 'days', dateKey, 'segments');
}

// ----------------------------
// Defaults
// ----------------------------

export const DEFAULT_SETTINGS = {
  version: 1,
  dayStartHour: 0,
  enableBreak: true,
  windows: [],
  targets: {
    greenMinutesPerDay: 180,
    trackedMinutesPerDay: 240
  },
  ui: {
    compactMode: false
  },
  createdAt: null,
  updatedAt: null
};

export const DEFAULT_CATEGORIES = [
  { name: 'Deep work', color: 'green' },
  { name: 'Admin', color: 'blue' },
  { name: 'Learning', color: 'purple' },
  { name: 'Communication', color: 'orange' },
  { name: 'Health', color: 'teal' }
];

export const DEFAULT_TASKS = [
  { name: 'Inbox / messages', categoryName: 'Communication' },
  { name: 'Writing', categoryName: 'Deep work' },
  { name: 'Planning', categoryName: 'Admin' },
  { name: 'Study / course', categoryName: 'Learning' }
];

// ----------------------------
// Bootstrap
// ----------------------------

export async function ensureBootstrap(uid) {
  // Settings
  const sref = settingsRef(uid);
  const s = await getDoc(sref);
  if (!s.exists()) {
    await setDoc(sref, { ...DEFAULT_SETTINGS, createdAt: ts(), updatedAt: ts() });
  }

  // Categories
  const catSnap = await getDocs(categoriesCol(uid));
  if (catSnap.empty) {
    const batch = writeBatch(db);
    for (const c of DEFAULT_CATEGORIES) {
      const id = genId('cat');
      batch.set(doc(categoriesCol(uid), id), {
        id,
        name: c.name,
        color: c.color,
        createdAt: ts(),
        updatedAt: ts()
      });
    }
    await batch.commit();
  }

  // Tasks
  const taskSnap = await getDocs(tasksCol(uid));
  if (taskSnap.empty) {
    const cats = await getDocs(categoriesCol(uid));
    const catByName = {};
    cats.forEach(d => {
      const data = d.data();
      catByName[data.name] = data.id || d.id;
    });

    const batch = writeBatch(db);
    for (const t of DEFAULT_TASKS) {
      const id = genId('task');
      batch.set(doc(tasksCol(uid), id), {
        id,
        name: t.name,
        categoryId: catByName[t.categoryName] || null,
        createdAt: ts(),
        updatedAt: ts()
      });
    }
    await batch.commit();
  }
}

// ----------------------------
// Watches
// ----------------------------

export function watchSettings(uid, cb) {
  return onSnapshot(settingsRef(uid), (snap) => {
    cb(snap.exists() ? snap.data() : null);
  });
}

export function watchCategories(uid, cb) {
  const q = query(categoriesCol(uid), orderBy('name'));
  return onSnapshot(q, (qs) => {
    const arr = [];
    qs.forEach(d => {
      const data = d.data();
      arr.push({ ...data, id: data.id || d.id });
    });
    cb(arr);
  });
}

export function watchTasks(uid, cb) {
  const q = query(tasksCol(uid), orderBy('name'));
  return onSnapshot(q, (qs) => {
    const arr = [];
    qs.forEach(d => {
      const data = d.data();
      arr.push({ ...data, id: data.id || d.id });
    });
    cb(arr);
  });
}

export function watchDay(uid, dateKey, cb) {
  return onSnapshot(dayRef(uid, dateKey), (snap) => {
    cb(snap.exists() ? snap.data() : null);
  });
}

export function watchSegments(uid, dateKey, cb) {
  const q = query(segmentsCol(uid, dateKey), orderBy('startMs', 'asc'));
  return onSnapshot(q, (snap) => {
    cb(snap.docs.map(d => {
      const data = d.data();
      return { ...data, id: data.id || d.id };
    }));
  });
}

// ----------------------------
// CRUD
// ----------------------------

export async function updateSettings(uid, patch) {
  await setDoc(settingsRef(uid), { ...patch, updatedAt: ts() }, { merge: true });
}

export async function addCategory(uid, data) {
  const id = genId('cat');
  await setDoc(doc(categoriesCol(uid), id), { id, ...data, createdAt: ts(), updatedAt: ts() });
  return id;
}

export async function updateCategory(uid, id, patch) {
  await updateDoc(doc(categoriesCol(uid), id), { ...patch, updatedAt: ts() });
}

export async function deleteCategory(uid, id) {
  await deleteDoc(doc(categoriesCol(uid), id));
}

export async function addTask(uid, data) {
  const id = genId('task');
  await setDoc(doc(tasksCol(uid), id), { id, ...data, createdAt: ts(), updatedAt: ts() });
  return id;
}

export async function updateTask(uid, id, patch) {
  await updateDoc(doc(tasksCol(uid), id), { ...patch, updatedAt: ts() });
}

export async function deleteTask(uid, id) {
  await deleteDoc(doc(tasksCol(uid), id));
}

export async function upsertDay(uid, dateKey, patch) {
  const ref = dayRef(uid, dateKey);
  const snap = await getDoc(ref);
  if (!snap.exists()) {
    await setDoc(ref, {
      dateKey,
      totals: { greenMs: 0, redMs: 0, breakMs: 0 },
      trackedMs: 0,
      review: { wins: '', pullToRed: '', tweak: '' },
      createdAt: ts(),
      updatedAt: ts(),
      ...patch
    });
  } else {
    await updateDoc(ref, { ...patch, updatedAt: ts() });
  }
}

export async function addSegment(uid, dateKey, data) {
  const id = genId('seg');
  await setDoc(doc(segmentsCol(uid, dateKey), id), {
    id,
    ...data,
    createdAt: ts(),
    updatedAt: ts()
  });
  return id;
}

export async function updateSegment(uid, dateKey, id, patch) {
  await updateDoc(doc(segmentsCol(uid, dateKey), id), { ...patch, updatedAt: ts() });
}

export async function deleteSegment(uid, dateKey, id) {
  await deleteDoc(doc(segmentsCol(uid, dateKey), id));
}

// ----------------------------
// Day bounds + dateKey
// ----------------------------

export function getDayBounds(dateKey, dayStartHour = 0) {
  const [y, m, d] = dateKey.split('-').map(Number);
  const start = new Date(y, m - 1, d, dayStartHour, 0, 0, 0).getTime();
  return { dayStartMs: start, dayEndMs: start + MS.day };
}

export function resolveDateKeyForTimestamp(tsMs, dayStartHour = 0) {
  const d = new Date(tsMs);
  if (d.getHours() < dayStartHour) {
    const prev = new Date(d.getFullYear(), d.getMonth(), d.getDate() - 1);
    return toDateKey(prev);
  }
  return toDateKey(d);
}

// ----------------------------
// Totals / recompute
// ----------------------------

export function computeTotalsFromSegments(segments, dayStartMs, dayEndMs) {
  const totals = { greenMs: 0, redMs: 0, breakMs: 0 };
  let trackedMs = 0;

  for (const s of segments) {
    const start = Math.max(s.startMs ?? 0, dayStartMs);
    const end = Math.min(s.endMs ?? 0, dayEndMs);
    const dur = Math.max(0, end - start);
    if (!dur) continue;

    trackedMs += dur;
    if (s.state === 'green') totals.greenMs += dur;
    else if (s.state === 'red') totals.redMs += dur;
    else if (s.state === 'break') totals.breakMs += dur;
  }

  return { totals, trackedMs };
}

export async function recomputeAndStoreDay(uid, dateKey, dayStartHour = 0) {
  const { dayStartMs, dayEndMs } = getDayBounds(dateKey, dayStartHour);
  const snap = await getDocs(query(segmentsCol(uid, dateKey), orderBy('startMs', 'asc')));
  const segments = snap.docs.map(d => {
    const data = d.data();
    return { ...data, id: data.id || d.id };
  });

  const { totals, trackedMs } = computeTotalsFromSegments(segments, dayStartMs, dayEndMs);
  await upsertDay(uid, dateKey, { totals, trackedMs });
}

export async function listDaysInRange(uid, startKey, endKey) {
  const daysSnap = await getDocs(
    query(
      collection(db, userPath(uid), 'days'),
      where('dateKey', '>=', startKey),
      where('dateKey', '<=', endKey),
      orderBy('dateKey')
    )
  );
  return daysSnap.docs.map(d => d.data());
}

export async function loadSegmentsForDay(uid, dateKey) {
  const snap = await getDocs(query(segmentsCol(uid, dateKey), orderBy('startMs', 'asc')));
  return snap.docs.map(d => {
    const data = d.data();
    return { ...data, id: data.id || d.id };
  });
}

// ----------------------------
// Export / Import (backup)
// ----------------------------

export async function exportAll(uid) {
  const s = await getDoc(settingsRef(uid));
  const cats = await getDocs(query(categoriesCol(uid), orderBy('name')));
  const tasks = await getDocs(query(tasksCol(uid), orderBy('name')));
  const days = await getDocs(query(collection(db, userPath(uid), 'days'), orderBy('dateKey')));

  const out = {
    version: 1,
    exportedAt: new Date().toISOString(),
    settings: s.exists() ? s.data() : null,
    categories: cats.docs.map(d => {
      const data = d.data();
      return { ...data, id: data.id || d.id };
    }),
    tasks: tasks.docs.map(d => {
      const data = d.data();
      return { ...data, id: data.id || d.id };
    }),
    days: []
  };

  for (const dayDoc of days.docs) {
    const day = dayDoc.data();
    const segSnap = await getDocs(query(segmentsCol(uid, day.dateKey), orderBy('startMs', 'asc')));
    const segments = segSnap.docs.map(d => {
      const data = d.data();
      return { ...data, id: data.id || d.id };
    });
    out.days.push({ day, segments });
  }

  return out;
}

async function batchWriteInChunks(ops, chunkSize = 450) {
  let batch = writeBatch(db);
  let count = 0;

  const commitAndReset = async () => {
    if (!count) return;
    await batch.commit();
    batch = writeBatch(db);
    count = 0;
  };

  for (const op of ops) {
    op(batch);
    count += 1;
    if (count >= chunkSize) await commitAndReset();
  }

  await commitAndReset();
}

export async function importAll(uid, payload, { merge = true } = {}) {
  if (!payload || payload.version !== 1) throw new Error('Unsupported export format');

  const ops = [];

  if (payload.settings) {
    ops.push((b) => b.set(settingsRef(uid), { ...payload.settings, importedAt: ts(), updatedAt: ts() }, { merge }));
  }

  for (const c of payload.categories || []) {
    const id = c?.id;
    if (!id) continue;
    ops.push((b) => b.set(doc(categoriesCol(uid), id), { ...c, id, updatedAt: ts() }, { merge }));
  }

  for (const t of payload.tasks || []) {
    const id = t?.id;
    if (!id) continue;
    ops.push((b) => b.set(doc(tasksCol(uid), id), { ...t, id, updatedAt: ts() }, { merge }));
  }

  for (const entry of payload.days || []) {
    const dk = entry?.day?.dateKey;
    if (!dk) continue;
    ops.push((b) => b.set(dayRef(uid, dk), { ...entry.day, dateKey: dk, updatedAt: ts() }, { merge }));

    for (const seg of entry.segments || []) {
      const id = seg?.id;
      if (!id) continue;
      ops.push((b) => b.set(doc(segmentsCol(uid, dk), id), { ...seg, id, updatedAt: ts() }, { merge }));
    }
  }

  await batchWriteInChunks(ops);
}
