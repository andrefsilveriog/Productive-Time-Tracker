import { firebaseConfig } from './firebaseConfig.js';

// Firebase CDN (modular). Keep versions consistent across files.
// Docs: https://firebase.google.com/docs/web/alt-setup
import { initializeApp } from 'https://www.gstatic.com/firebasejs/12.8.0/firebase-app.js';
import {
  getFirestore,
  enableIndexedDbPersistence,
  serverTimestamp,
  connectFirestoreEmulator
} from 'https://www.gstatic.com/firebasejs/12.8.0/firebase-firestore.js';
import {
  getAuth,
  onAuthStateChanged,
  signInAnonymously,
  GoogleAuthProvider,
  signInWithPopup,
  linkWithPopup,
  signOut,
  connectAuthEmulator
} from 'https://www.gstatic.com/firebasejs/12.8.0/firebase-auth.js';

export const app = initializeApp(firebaseConfig);
export const db = getFirestore(app);
export const auth = getAuth(app);

export const ts = () => serverTimestamp();

export async function enableOfflinePersistence() {
  try {
    await enableIndexedDbPersistence(db);
    return { ok: true };
  } catch (err) {
    // Can fail with multiple tabs open.
    return { ok: false, err };
  }
}

export function watchAuth(cb) {
  return onAuthStateChanged(auth, cb);
}

export async function ensureSignedIn() {
  if (auth.currentUser) return auth.currentUser;
  const res = await signInAnonymously(auth);
  return res.user;
}

export async function signInWithGoogleOrLink() {
  const provider = new GoogleAuthProvider();
  const user = auth.currentUser;
  if (user && user.isAnonymous) {
    const res = await linkWithPopup(user, provider);
    return res.user;
  }
  const res = await signInWithPopup(auth, provider);
  return res.user;
}

export async function signOutUser() {
  await signOut(auth);
}

export function maybeUseEmulators() {
  // Optional: set localStorage USE_EMULATORS=1 to use local emulators.
  try {
    const use = localStorage.getItem('USE_EMULATORS');
    if (use === '1') {
      connectFirestoreEmulator(db, '127.0.0.1', 8080);
      connectAuthEmulator(auth, 'http://127.0.0.1:9099');
    }
  } catch {
    // ignore
  }
}
