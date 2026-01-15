import { ensureSignedIn, watchAuth, signInWithGoogleOrLink, signOutUser, enableOfflinePersistence, maybeUseEmulators } from './firebase.js';
import {
  ensureBootstrap,
  watchSettings,
  watchCategories,
  watchTasks,
  watchDay,
  recomputeAndStoreDay,
  exportAll,
  importAll,
  listDaysInRange,
  loadSegmentsForDay,
  getDayBounds,
  resolveDateKeyForTimestamp,
  updateSettings,
  addCategory,
  updateCategory,
  deleteCategory,
  addTask,
  updateTask,
  deleteTask,
  addSegment,
  updateSegment,
  deleteSegment,
  watchSegments,
  upsertDay
} from './db.js';
import { toast } from './ui.js';
import { renderTracker } from './tracker.js';
import { renderStats } from './stats.js';
import { renderSettings } from './settings.js';
import { toDateKey, MS } from './utils.js';

// ----------------------------
// App state
// ----------------------------

const state = {
  user: null,
  uid: null,
  settings: null,
  categories: [],
  tasks: [],
  currentDateKey: toDateKey(new Date()),
  dayDoc: null,
  segments: []
};

let unsub = {
  auth: null,
  settings: null,
  categories: null,
  tasks: null,
  day: null,
  segments: null
};

const elApp = document.getElementById('app');
const elStatus = document.getElementById('statusLine');
const elTracker = document.getElementById('tab-tracker');
const elStats = document.getElementById('tab-stats');
const elSettings = document.getElementById('tab-settings');

const elExport = document.getElementById('btnExport');
const elImportFile = document.getElementById('importFile');

function setStatus(text) {
  elStatus.textContent = text;
}

function resolveNowDateKey() {
  const dayStartHour = state.settings?.dayStartHour || 0;
  return resolveDateKeyForTimestamp(Date.now(), dayStartHour);
}

function ctx() {
  return {
    user: state.user,
    uid: state.uid,
    settings: state.settings,
    categories: state.categories,
    tasks: state.tasks,
    currentDateKey: state.currentDateKey,
    dayDoc: state.dayDoc,
    segments: state.segments,

    // navigation
    setDateKey: (dk) => {
      if (!dk || dk === state.currentDateKey) return;
      state.currentDateKey = dk;
      subscribeDayAndSegments();
      rerender();
    },
    resolveDateKey: (ms) => resolveDateKeyForTimestamp(ms, state.settings?.dayStartHour || 0),
    // compatibility for internal calls (tracker uses this name)
    resolveDateKeyForTimestamp: (ms, dayStartHour) => resolveDateKeyForTimestamp(ms, dayStartHour ?? (state.settings?.dayStartHour || 0)),

    // firestore actions
    recomputeDay: (dk) => recomputeAndStoreDay(state.uid, dk, state.settings?.dayStartHour || 0),
    upsertDay: (dk, patch) => upsertDay(state.uid, dk, patch),

    addSegment: (dk, data) => addSegment(state.uid, dk, data),
    updateSegment: (dk, id, patch) => updateSegment(state.uid, dk, id, patch),
    deleteSegment: (dk, id) => deleteSegment(state.uid, dk, id),

    updateSettings: (patch) => updateSettings(state.uid, patch),

    addCategory: (data) => addCategory(state.uid, data),
    updateCategory: (id, patch) => updateCategory(state.uid, id, patch),
    deleteCategory: (id) => deleteCategory(state.uid, id),

    addTask: (data) => addTask(state.uid, data),
    updateTask: (id, patch) => updateTask(state.uid, id, patch),
    deleteTask: (id) => deleteTask(state.uid, id),

    // stats helpers
    listDaysInRange: (startKey, endKey) => listDaysInRange(state.uid, startKey, endKey),
    loadSegmentsForDay: (dk) => loadSegmentsForDay(state.uid, dk),
    getDayBounds: (dk, dayStartHour) => getDayBounds(dk, dayStartHour),

    // auth
    signInWithGoogle: () => signInWithGoogleOrLink(),
    signOut: () => signOutUser(),

    // export/import
    exportAll: async () => {
      const payload = await exportAll(state.uid);
      const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
      const a = document.createElement('a');
      a.href = URL.createObjectURL(blob);
      a.download = `prod-tracker-export-${toDateKey(new Date())}.json`;
      a.click();
      URL.revokeObjectURL(a.href);
      toast('Exported');
    },
    importAll: async (jsonText) => {
      const payload = JSON.parse(jsonText);
      await importAll(state.uid, payload, { merge: true });
      toast('Imported');
    }
  };
}

// ----------------------------
// Views
// ----------------------------

let trackerView = null;
let statsView = null;
let settingsView = null;

function mountViews() {
  trackerView = renderTracker(elTracker, ctx());
  statsView = renderStats(elStats, ctx());
  settingsView = renderSettings(elSettings, ctx());
}

function rerender() {
  const c = ctx();
  trackerView?.update(c);
  statsView?.update(c);
  settingsView?.update(c);
}

// ----------------------------
// Tabs
// ----------------------------

function setActiveTab(name) {
  for (const btn of document.querySelectorAll('.tabBtn')) {
    btn.classList.toggle('isActive', btn.dataset.tab === name);
  }
  for (const panel of document.querySelectorAll('.tabPanel')) {
    panel.classList.toggle('isActive', panel.id === `tab-${name}`);
  }
}

for (const btn of document.querySelectorAll('.tabBtn')) {
  btn.addEventListener('click', () => setActiveTab(btn.dataset.tab));
}

document.addEventListener('keydown', (e) => {
  if (e.target && (e.target.tagName === 'INPUT' || e.target.tagName === 'TEXTAREA' || e.target.isContentEditable)) return;
  const activeTab = document.querySelector('.tabBtn.isActive')?.dataset?.tab;
  if (activeTab === 'tracker') trackerView?.handleKey?.(e.key.toLowerCase());
});

// ----------------------------
// Footer export/import
// ----------------------------

elExport.addEventListener('click', () => ctx().exportAll());
elImportFile.addEventListener('change', async () => {
  const file = elImportFile.files?.[0];
  if (!file) return;
  try {
    await ctx().importAll(await file.text());
  } catch (err) {
    console.error(err);
    toast(err?.message || 'Import failed');
  } finally {
    elImportFile.value = '';
  }
});

// ----------------------------
// Subscriptions
// ----------------------------

function unsubscribeDayAndSegments() {
  unsub.day?.();
  unsub.segments?.();
  unsub.day = null;
  unsub.segments = null;
}

function subscribeDayAndSegments() {
  if (!state.uid) return;
  unsubscribeDayAndSegments();

  unsub.day = watchDay(state.uid, state.currentDateKey, (doc) => {
    state.dayDoc = doc;
    rerender();
  });

  unsub.segments = watchSegments(state.uid, state.currentDateKey, (segs) => {
    state.segments = segs;
    rerender();
  });
}

function unsubscribeAllData() {
  unsub.settings?.();
  unsub.categories?.();
  unsub.tasks?.();
  unsubscribeDayAndSegments();
  unsub.settings = unsub.categories = unsub.tasks = null;
}

function subscribeAllData() {
  if (!state.uid) return;
  unsubscribeAllData();

  unsub.settings = watchSettings(state.uid, (settings) => {
    state.settings = settings;

    // If "today" moved due to dayStartHour change, move the selected day to match live context.
    const nowKey = resolveNowDateKey();
    if (state.currentDateKey !== nowKey && state.currentDateKey === toDateKey(new Date())) {
      state.currentDateKey = nowKey;
    }

    rerender();
  });

  unsub.categories = watchCategories(state.uid, (items) => {
    state.categories = items;
    rerender();
  });

  unsub.tasks = watchTasks(state.uid, (items) => {
    state.tasks = items;
    rerender();
  });

  subscribeDayAndSegments();
}

// ----------------------------
// Start
// ----------------------------

async function main() {
  setStatus('Connecting…');

  try {
    maybeUseEmulators();
    await enableOfflinePersistence();

    // Service worker (PWA)
    if ('serviceWorker' in navigator) {
      navigator.serviceWorker.register('./sw.js').catch(() => {});
    }

    // Ensure auth
    await ensureSignedIn();

    mountViews();

    // Watch auth updates
    unsub.auth = watchAuth(async (user) => {
      state.user = user;
      state.uid = user?.uid || null;
      if (!state.uid) {
        setStatus('Not signed in');
        unsubscribeAllData();
        rerender();
        return;
      }

      setStatus(user.isAnonymous ? 'Anonymous • syncing' : 'Google • syncing');
      await ensureBootstrap(state.uid);

      // Initialize current date key (respect dayStartHour once settings arrives)
      state.currentDateKey = resolveDateKeyForTimestamp(Date.now(), 0);
      subscribeAllData();
      rerender();
    });
  } catch (err) {
    console.error(err);
    setStatus('Failed to initialize');
    toast(err?.message || 'Init error');
  }
}

main();
