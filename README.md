# Productive vs Unproductive Time Tracker (GitHub Pages + Firestore)

A **static** (no build step) web app to track **productive vs unproductive vs break** time using **manual toggling**.

Deploy it by pushing this folder to GitHub and enabling **GitHub Pages**. Data syncs through **Firebase Auth + Firestore**.

## What it does
### Tracker
- **Split screen**: left = Red (unproductive), right = Green (productive), plus optional Break.
- **Manual toggling** creates a timeline of **segments** (state, start, end) — lightweight but powerful.
- **Time windows** (ex: `15:00-16:00`) show per-window % and progress bars.
- **Task + Category tagging** for each segment (choose before toggling, or edit later).
- **Timeline editor**: edit time ranges + metadata, delete segments, fill tracking gaps.
- **Undo last toggle**.

### Stats
- Hour x weekday **heatmap** of productivity.
- Category-level “what feels easier” (green ratio + tracked time).
- Switching behavior + recovery (how often you flip, red→green gaps).
- Consistency vs targets (green minutes/day + tracked minutes/day).

### Settings
- Manage **Categories** and **Tasks**.
- Configure **Time windows**, **Day start hour**, and **Daily targets**.
- Optional Google sign-in (starts anonymous; you can **link Google** later).

### Extras
- **Offline persistence** (Firestore IndexedDB). Your toggles work even if you momentarily lose connection.
- **Export / import JSON** (backup + restore).
- Basic **PWA** (optional install on mobile).

---

## Setup (Firebase)
1. Create a Firebase project.
2. Enable **Authentication**:
   - Enable **Anonymous** sign-in.
   - (Optional) Enable **Google** provider.
3. Create a **Cloud Firestore** database (production mode is fine).
4. Set **Firestore Rules** to `firestore.rules` from this repo:
   - Firebase Console → Firestore → Rules → paste & publish.

### Add your Firebase config
Open `src/firebaseConfig.js` and replace the placeholders:

```js
export const firebaseConfig = {
  apiKey: "…",
  authDomain: "…",
  projectId: "…",
  storageBucket: "…",
  messagingSenderId: "…",
  appId: "…"
};
```

---

## Deploy (GitHub Pages)
1. Create a new GitHub repo.
2. Upload all files from this folder.
3. Go to Repo Settings → Pages:
   - Source: `Deploy from a branch`
   - Branch: `main` (or `master`)
   - Folder: `/ (root)`
4. Wait for GitHub Pages to publish.

> Tip: If you see a blank screen, open DevTools → Console. The most common issue is an incorrect Firebase config.

---

## Keyboard shortcuts (Tracker)
- **G**: switch to Green
- **R**: switch to Red
- **B**: switch to Break
- **Space**: toggle Green/Red
- **U**: undo last toggle

---

## Data model (Firestore)
All data lives under your user document:

- `users/{uid}/settings/main`
- `users/{uid}/categories/{categoryId}`
- `users/{uid}/tasks/{taskId}`
- `users/{uid}/days/{yyyy-mm-dd}`
- `users/{uid}/days/{yyyy-mm-dd}/segments/{segmentId}`

Security is enforced by rules: only `request.auth.uid` can read/write their subtree.

---

## Notes
- This is intentionally a **no-build** app so GitHub Pages is enough.
- If you open multiple tabs, Firestore offline persistence may warn; it will still work, but only one tab can be the primary persistence owner.
