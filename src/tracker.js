import { el, clear, toast, progressBar, badge, openModal, confirmModal, statCard } from './ui.js';
import { MS, formatHM, formatDuration, hhmmToMsOfDay, msOfDayToHHMM, intersectMs } from './utils.js';

const STATES = [
  { key: 'red', label: 'Unproductive', short: 'Red' },
  { key: 'green', label: 'Productive', short: 'Green' },
  { key: 'break', label: 'Break', short: 'Break' }
];

function normalizeSegments(segments, nowMs) {
  return (segments || []).map(s => ({ ...s, endMs: (s.endMs == null ? nowMs : s.endMs) }));
}

function buildDefaultWindows() {
  const out = [];
  for (let h = 0; h < 24; h++) {
    const start = `${String(h).padStart(2, '0')}:00`;
    const end = `${String((h + 1) % 24).padStart(2, '0')}:00`;
    out.push({ label: `${start}–${end}`, start, end });
  }
  return out;
}

function pickWindows(settings) {
  const w = (settings?.windows || []).filter(x => x?.start && x?.end);
  return w.length ? w : buildDefaultWindows();
}

function resolveWindowForNow(windows, dayStartMs, nowMs) {
  const msOfDay = nowMs - dayStartMs;
  for (const w of windows) {
    const s = hhmmToMsOfDay(w.start);
    const e = hhmmToMsOfDay(w.end);
    if (e <= s) continue; // skip invalid
    if (msOfDay >= s && msOfDay < e) {
      return { ...w, startMs: dayStartMs + s, endMs: dayStartMs + e };
    }
  }
  // fallback to first
  const fw = windows[0];
  const s = hhmmToMsOfDay(fw.start);
  const e = hhmmToMsOfDay(fw.end);
  return { ...fw, startMs: dayStartMs + s, endMs: dayStartMs + e };
}

function computeStateDurations(segments, startMs, endMs) {
  const totals = { greenMs: 0, redMs: 0, breakMs: 0, trackedMs: 0 };
  for (const s of segments) {
    const dur = intersectMs(s.startMs, s.endMs, startMs, endMs);
    if (!dur) continue;
    totals.trackedMs += dur;
    if (s.state === 'green') totals.greenMs += dur;
    else if (s.state === 'red') totals.redMs += dur;
    else if (s.state === 'break') totals.breakMs += dur;
  }
  return totals;
}

function findGaps(segments, startMs, endMs) {
  const gaps = [];
  const sorted = [...segments].sort((a, b) => a.startMs - b.startMs);
  let cursor = startMs;
  for (const s of sorted) {
    if (s.endMs <= cursor) continue;
    if (s.startMs > cursor) {
      gaps.push({ startMs: cursor, endMs: Math.min(s.startMs, endMs) });
    }
    cursor = Math.max(cursor, s.endMs);
    if (cursor >= endMs) break;
  }
  if (cursor < endMs) gaps.push({ startMs: cursor, endMs });
  return gaps.filter(g => g.endMs - g.startMs >= MS.minute);
}

export function renderTracker(root, ctx) {
  let interval = null;

  const state = {
    selectedTaskId: null,
    selectedCategoryId: null,
    tags: '',
    reason: '',
    undoStack: []
  };

  const header = el('div', { class: 'row rowWrap' },
    el('div', { class: 'field' },
      el('label', { class: 'label', for: 'datePicker' }, 'Date'),
      el('input', { id: 'datePicker', class: 'input', type: 'date' })
    ),
    el('div', { class: 'field' },
      el('label', { class: 'label' }, 'Current task'),
      el('select', { id: 'taskSel', class: 'select' })
    ),
    el('div', { class: 'field' },
      el('label', { class: 'label' }, 'Category'),
      el('select', { id: 'catSel', class: 'select' })
    ),
    el('div', { class: 'field' },
      el('label', { class: 'label' }, 'Tags (optional)'),
      el('input', { id: 'tagsInp', class: 'input', type: 'text', placeholder: 'e.g., writing, email, workout' })
    ),
    el('div', { class: 'field grow' },
      el('label', { class: 'label' }, 'Reason (optional, for red time)'),
      el('input', { id: 'reasonInp', class: 'input', type: 'text', placeholder: 'e.g., scrolling, stuck, avoidance' })
    )
  );

  const split = el('div', { class: 'split' },
    el('button', { class: 'half halfRed', id: 'btnRed', type: 'button' },
      el('div', { class: 'halfInner' },
        el('div', { class: 'halfTitle' }, 'Red'),
        el('div', { class: 'halfSub muted' }, 'Unproductive')
      )
    ),
    el('button', { class: 'half halfGreen', id: 'btnGreen', type: 'button' },
      el('div', { class: 'halfInner' },
        el('div', { class: 'halfTitle' }, 'Green'),
        el('div', { class: 'halfSub muted' }, 'Productive')
      )
    )
  );

  const breakRow = el('div', { class: 'row rowWrap' },
    el('button', { class: 'btn btnBreak', id: 'btnBreak', type: 'button' }, 'Break'),
    el('button', { class: 'btn btnGhost', id: 'btnStop', type: 'button' }, 'Stop tracking'),
    el('button', { class: 'btn btnGhost', id: 'btnUndo', type: 'button' }, 'Undo')
  );

  const meters = el('div', { class: 'col gap12' });

  const cards = el('div', { class: 'cards' });

  const gapBox = el('div', { class: 'card' });

  const timeline = el('div', { class: 'col gap10' },
    el('h3', { class: 'sectionTitle' }, 'Timeline'),
    el('div', { id: 'timelineList', class: 'col gap8' })
  );

  const review = el('div', { class: 'card' },
    el('h3', { class: 'sectionTitle' }, 'Daily review'),
    el('div', { class: 'grid2' },
      el('div', { class: 'field' },
        el('label', { class: 'label' }, 'What went well?'),
        el('textarea', { id: 'revWins', class: 'textarea', rows: 2, placeholder: 'Quick notes…' })
      ),
      el('div', { class: 'field' },
        el('label', { class: 'label' }, 'What pulled you into red?'),
        el('textarea', { id: 'revPull', class: 'textarea', rows: 2, placeholder: 'Triggers, distractions…' })
      ),
      el('div', { class: 'field', style: 'grid-column: 1 / -1' },
        el('label', { class: 'label' }, 'One tweak for tomorrow'),
        el('textarea', { id: 'revTweak', class: 'textarea', rows: 2, placeholder: 'One small adjustment…' })
      )
    ),
    el('div', { class: 'row' },
      el('button', { class: 'btn', id: 'btnSaveReview', type: 'button' }, 'Save review')
    )
  );

  clear(root);
  root.appendChild(el('div', { class: 'col gap14' }, header, split, breakRow, meters, cards, gapBox, review, timeline));

  const els = {
    datePicker: document.getElementById('datePicker'),
    taskSel: document.getElementById('taskSel'),
    catSel: document.getElementById('catSel'),
    tagsInp: document.getElementById('tagsInp'),
    reasonInp: document.getElementById('reasonInp'),
    btnRed: document.getElementById('btnRed'),
    btnGreen: document.getElementById('btnGreen'),
    btnBreak: document.getElementById('btnBreak'),
    btnStop: document.getElementById('btnStop'),
    btnUndo: document.getElementById('btnUndo'),
    btnSaveReview: document.getElementById('btnSaveReview'),
    revWins: document.getElementById('revWins'),
    revPull: document.getElementById('revPull'),
    revTweak: document.getElementById('revTweak'),
    meters,
    cards,
    gapBox,
    timelineList: document.getElementById('timelineList')
  };

  function currentDayBounds() {
    return ctx.getDayBounds(ctx.currentDateKey, ctx.settings?.dayStartHour || 0);
  }

  function isTodaySelected(nowMs) {
    const dk = ctx.resolveDateKeyForTimestamp(nowMs, ctx.settings?.dayStartHour || 0);
    return dk === ctx.currentDateKey;
  }

  function getActiveState(nowMs) {
    const segs = normalizeSegments(ctx.segments, nowMs).sort((a, b) => a.startMs - b.startMs);
    const last = segs[segs.length - 1];
    if (!last) return null;
    // Active if it reaches now within a short tolerance (or open)
    if (last.endMs >= nowMs - 1000 && last.startMs <= nowMs) return last.state;
    return null;
  }

  function setSplitActive(active) {
    els.btnRed.classList.toggle('isActive', active === 'red');
    els.btnGreen.classList.toggle('isActive', active === 'green');
    els.btnBreak.classList.toggle('isActive', active === 'break');
  }

  async function doToggle(newState) {
    if (!ctx.uid) return;
    const nowMs = Date.now();

    // Ensure we are on the correct dateKey for live tracking
    const liveKey = ctx.resolveDateKeyForTimestamp(nowMs, ctx.settings?.dayStartHour || 0);
    if (liveKey !== ctx.currentDateKey) {
      ctx.setDateKey(liveKey);
      toast('Switched to today for live tracking', '');
      return; // next render will handle
    }

    if (newState === 'break' && !ctx.settings?.enableBreak) {
      toast('Break is disabled in Settings', '');
      return;
    }

    const segs = (ctx.segments || []).slice().sort((a, b) => a.startMs - b.startMs);
    const last = segs[segs.length - 1];

    const active = getActiveState(nowMs);
    if (active === newState) {
      toast('Already in that state', '');
      return;
    }

    let prevId = null;
    let prevEndMs = null;
    if (last && (last.endMs == null || last.endMs >= nowMs - 1000)) {
      prevId = last.id;
      prevEndMs = last.endMs ?? null;
      await ctx.updateSegment(ctx.currentDateKey, last.id, { endMs: nowMs });
    }

    const newSeg = {
      startMs: nowMs,
      endMs: null,
      state: newState,
      taskId: state.selectedTaskId || null,
      categoryId: state.selectedCategoryId || null,
      tags: (state.tags || '').trim(),
      reason: (state.reason || '').trim(),
      note: ''
    };

    const createdId = await ctx.addSegment(ctx.currentDateKey, newSeg);
    state.undoStack.push({ type: 'toggle', prevId, prevEndMs, createdId });

    // Recompute totals (best effort)
    const { dayStartMs, dayEndMs } = currentDayBounds();
    ctx.recomputeDay(ctx.currentDateKey, dayStartMs, dayEndMs).catch(() => {});
  }

  async function stopTracking() {
    if (!ctx.uid) return;
    const nowMs = Date.now();
    const liveKey = ctx.resolveDateKeyForTimestamp(nowMs, ctx.settings?.dayStartHour || 0);
    if (liveKey !== ctx.currentDateKey) {
      toast('Open today to stop live tracking', '');
      return;
    }

    const segs = (ctx.segments || []).slice().sort((a, b) => a.startMs - b.startMs);
    const last = segs[segs.length - 1];
    if (!last || !(last.endMs == null || last.endMs >= nowMs - 1000)) {
      toast('Nothing to stop', '');
      return;
    }
    const prevEndMs = last.endMs ?? null;
    await ctx.updateSegment(ctx.currentDateKey, last.id, { endMs: nowMs });
    state.undoStack.push({ type: 'stop', segId: last.id, prevEndMs });

    const { dayStartMs, dayEndMs } = currentDayBounds();
    ctx.recomputeDay(ctx.currentDateKey, dayStartMs, dayEndMs).catch(() => {});
  }

  async function undo() {
    if (!ctx.uid) return;
    const entry = state.undoStack.pop();
    if (!entry) {
      toast('Nothing to undo', '');
      return;
    }
    if (entry.type === 'toggle') {
      // Remove created segment
      await ctx.deleteSegment(ctx.currentDateKey, entry.createdId);
      // Restore previous segment end
      if (entry.prevId) {
        await ctx.updateSegment(ctx.currentDateKey, entry.prevId, { endMs: entry.prevEndMs ?? null });
      }
    } else if (entry.type === 'stop') {
      await ctx.updateSegment(ctx.currentDateKey, entry.segId, { endMs: entry.prevEndMs ?? null });
    }

    const { dayStartMs, dayEndMs } = currentDayBounds();
    ctx.recomputeDay(ctx.currentDateKey, dayStartMs, dayEndMs).catch(() => {});
  }

  function taskNameById(id) {
    return (ctx.tasks || []).find(t => t.id === id)?.name || '';
  }

  function catNameById(id) {
    return (ctx.categories || []).find(c => c.id === id)?.name || '';
  }

  function renderSelectOptions() {
    // Tasks
    clear(els.taskSel);
    els.taskSel.appendChild(el('option', { value: '' }, '— none —'));
    for (const t of (ctx.tasks || [])) {
      els.taskSel.appendChild(el('option', { value: t.id }, t.name));
    }

    // Categories
    clear(els.catSel);
    els.catSel.appendChild(el('option', { value: '' }, '— none —'));
    for (const c of (ctx.categories || [])) {
      els.catSel.appendChild(el('option', { value: c.id }, c.name));
    }

    if (state.selectedTaskId) els.taskSel.value = state.selectedTaskId;
    if (state.selectedCategoryId) els.catSel.value = state.selectedCategoryId;
  }

  async function editSegment(seg) {
    const { dayStartMs, dayEndMs } = currentDayBounds();
    const startOfDay = dayStartMs;

    const startMsOfDay = Math.max(0, seg.startMs - startOfDay);
    const endMsReal = seg.endMs == null ? Date.now() : seg.endMs;
    const endMsOfDay = Math.max(0, Math.min(MS.day, endMsReal - startOfDay));

    const body = el('div', { class: 'col gap12' },
      el('div', { class: 'grid2' },
        el('div', { class: 'field' },
          el('label', { class: 'label' }, 'Start'),
          el('input', { id: 'mStart', class: 'input', type: 'time', value: msOfDayToHHMM(startMsOfDay) })
        ),
        el('div', { class: 'field' },
          el('label', { class: 'label' }, 'End'),
          el('input', { id: 'mEnd', class: 'input', type: 'time', value: msOfDayToHHMM(endMsOfDay) })
        )
      ),
      el('div', { class: 'grid2' },
        el('div', { class: 'field' },
          el('label', { class: 'label' }, 'State'),
          (() => {
            const sel = el('select', { id: 'mState', class: 'select' },
              STATES.filter(s => s.key !== 'break' || ctx.settings?.enableBreak).map(s => el('option', { value: s.key }, s.label))
            );
            sel.value = seg.state || 'green';
            return sel;
          })()
        ),
        el('div', { class: 'field' },
          el('label', { class: 'label' }, 'Task'),
          (() => {
            const sel = el('select', { id: 'mTask', class: 'select' },
              el('option', { value: '' }, '— none —'),
              (ctx.tasks || []).map(t => el('option', { value: t.id }, t.name))
            );
            sel.value = seg.taskId || '';
            return sel;
          })()
        ),
        el('div', { class: 'field' },
          el('label', { class: 'label' }, 'Category'),
          (() => {
            const sel = el('select', { id: 'mCat', class: 'select' },
              el('option', { value: '' }, '— none —'),
              (ctx.categories || []).map(c => el('option', { value: c.id }, c.name))
            );
            sel.value = seg.categoryId || '';
            return sel;
          })()
        ),
        el('div', { class: 'field' },
          el('label', { class: 'label' }, 'Tags'),
          el('input', { id: 'mTags', class: 'input', type: 'text', value: seg.tags || '' })
        )
      ),
      el('div', { class: 'field' },
        el('label', { class: 'label' }, 'Reason (optional)'),
        el('input', { id: 'mReason', class: 'input', type: 'text', value: seg.reason || '' })
      ),
      el('div', { class: 'field' },
        el('label', { class: 'label' }, 'Note'),
        el('textarea', { id: 'mNote', class: 'textarea', rows: 2 }, seg.note || '')
      ),
      el('div', { class: 'row' },
        el('button', { class: 'btn btnDanger', id: 'mDelete', type: 'button' }, 'Delete segment')
      )
    );

    openModal({
      title: 'Edit segment',
      body,
      primaryText: 'Save',
      onPrimary: async () => {
        const start = document.getElementById('mStart').value;
        const end = document.getElementById('mEnd').value;
        const st = document.getElementById('mState').value;
        const taskId = document.getElementById('mTask').value || null;
        const categoryId = document.getElementById('mCat').value || null;
        const tags = document.getElementById('mTags').value.trim();
        const reason = document.getElementById('mReason').value.trim();
        const note = document.getElementById('mNote').value;

        const newStartMs = startOfDay + hhmmToMsOfDay(start);
        const newEndMs = startOfDay + hhmmToMsOfDay(end);
        if (newEndMs <= newStartMs) {
          toast('End must be after start', '');
          return false;
        }
        if (newStartMs < dayStartMs || newEndMs > dayEndMs) {
          toast('Segment outside day bounds', '');
          return false;
        }

        await ctx.updateSegment(ctx.currentDateKey, seg.id, {
          startMs: newStartMs,
          endMs: newEndMs,
          state: st,
          taskId,
          categoryId,
          tags,
          reason,
          note
        });

        const { dayStartMs: ds, dayEndMs: de } = currentDayBounds();
        ctx.recomputeDay(ctx.currentDateKey, ds, de).catch(() => {});
      }
    });

    // Delete handler
    const delBtn = body.querySelector('#mDelete');
    delBtn.addEventListener('click', async () => {
      const ok = await confirmModal({ title: 'Delete segment?', body: 'This cannot be undone.', confirmText: 'Delete', danger: true });
      if (!ok) return;
      await ctx.deleteSegment(ctx.currentDateKey, seg.id);
      const { dayStartMs: ds, dayEndMs: de } = currentDayBounds();
      ctx.recomputeDay(ctx.currentDateKey, ds, de).catch(() => {});
      document.getElementById('modal').close();
    });
  }

  async function fillGap(gap) {
    const body = el('div', { class: 'col gap12' },
      el('div', {}, `Fill untracked time from ${formatHM(gap.startMs)} to ${formatHM(gap.endMs)}.`),
      el('div', { class: 'row rowWrap' },
        el('button', { class: 'btn btnDanger', id: 'fgRed', type: 'button' }, 'Red'),
        el('button', { class: 'btn', id: 'fgGreen', type: 'button' }, 'Green'),
        ctx.settings?.enableBreak ? el('button', { class: 'btn btnBreak', id: 'fgBreak', type: 'button' }, 'Break') : null
      )
    );

    openModal({ title: 'Fill gap', body, primaryText: 'Close', onPrimary: () => {} });

    const make = async (st) => {
      await ctx.addSegment(ctx.currentDateKey, {
        startMs: gap.startMs,
        endMs: gap.endMs,
        state: st,
        taskId: state.selectedTaskId || null,
        categoryId: state.selectedCategoryId || null,
        tags: (state.tags || '').trim(),
        reason: (state.reason || '').trim(),
        note: 'filled gap'
      });
      const { dayStartMs: ds, dayEndMs: de } = currentDayBounds();
      ctx.recomputeDay(ctx.currentDateKey, ds, de).catch(() => {});
      document.getElementById('modal').close();
    };

    body.querySelector('#fgRed').addEventListener('click', () => make('red'));
    body.querySelector('#fgGreen').addEventListener('click', () => make('green'));
    if (ctx.settings?.enableBreak && body.querySelector('#fgBreak')) {
      body.querySelector('#fgBreak').addEventListener('click', () => make('break'));
    }
  }

  async function saveReview() {
    const wins = els.revWins.value;
    const pullToRed = els.revPull.value;
    const tweak = els.revTweak.value;
    await ctx.upsertDay(ctx.currentDateKey, {
      review: { wins, pullToRed, tweak }
    });
    toast('Review saved');
  }

  function renderNow() {
    const nowMs = Date.now();
    const { dayStartMs, dayEndMs } = currentDayBounds();
    const segs = normalizeSegments(ctx.segments, nowMs);

    els.datePicker.value = ctx.currentDateKey;

    // Active state highlights
    setSplitActive(isTodaySelected(nowMs) ? getActiveState(nowMs) : null);

    // Meters
    clear(els.meters);

    const windows = pickWindows(ctx.settings);
    const win = resolveWindowForNow(windows, dayStartMs, nowMs);
    const wTotals = computeStateDurations(segs, win.startMs, win.endMs);
    const dTotals = computeStateDurations(segs, dayStartMs, Math.min(dayEndMs, nowMs));

    els.meters.appendChild(el('div', { class: 'card' },
      el('div', { class: 'row rowBetween rowWrap' },
        el('div', {},
          el('div', { class: 'cardTitle muted' }, 'Current window'),
          el('div', { class: 'cardValue' }, win.label || `${win.start}–${win.end}`),
          el('div', { class: 'cardSub muted' }, `${formatHM(win.startMs)} – ${formatHM(win.endMs)}`)
        ),
        el('div', { class: 'muted' }, `Tracked: ${formatDuration(wTotals.trackedMs)}`)
      ),
      progressBar({ value: wTotals.trackedMs ? wTotals.greenMs / wTotals.trackedMs : 0, label: `Green • ${formatDuration(wTotals.greenMs)}`, kind: 'green' }),
      progressBar({ value: wTotals.trackedMs ? wTotals.redMs / wTotals.trackedMs : 0, label: `Red • ${formatDuration(wTotals.redMs)}`, kind: 'red' }),
      ctx.settings?.enableBreak ? progressBar({ value: wTotals.trackedMs ? wTotals.breakMs / wTotals.trackedMs : 0, label: `Break • ${formatDuration(wTotals.breakMs)}`, kind: 'break' }) : null
    ));

    els.meters.appendChild(el('div', { class: 'card' },
      el('div', { class: 'row rowBetween rowWrap' },
        el('div', {},
          el('div', { class: 'cardTitle muted' }, 'Today so far'),
          el('div', { class: 'cardValue' }, ctx.currentDateKey)
        ),
        el('div', { class: 'muted' }, `Tracked: ${formatDuration(dTotals.trackedMs)}`)
      ),
      progressBar({ value: dTotals.trackedMs ? dTotals.greenMs / dTotals.trackedMs : 0, label: `Green • ${formatDuration(dTotals.greenMs)}`, kind: 'green' }),
      progressBar({ value: dTotals.trackedMs ? dTotals.redMs / dTotals.trackedMs : 0, label: `Red • ${formatDuration(dTotals.redMs)}`, kind: 'red' }),
      ctx.settings?.enableBreak ? progressBar({ value: dTotals.trackedMs ? dTotals.breakMs / dTotals.trackedMs : 0, label: `Break • ${formatDuration(dTotals.breakMs)}`, kind: 'break' }) : null
    ));

    // Summary cards
    clear(els.cards);
    const ratio = dTotals.trackedMs ? dTotals.greenMs / dTotals.trackedMs : 0;
    const greenMin = Math.round(dTotals.greenMs / MS.minute);
    const trackedMin = Math.round(dTotals.trackedMs / MS.minute);
    els.cards.appendChild(statCard('Green ratio (today)', `${Math.round(ratio * 100)}%`, `${greenMin} min green / ${trackedMin} min tracked`));

    const targetGreen = ctx.settings?.targets?.greenMinutesPerDay ?? 180;
    els.cards.appendChild(statCard('Target', `${greenMin}/${targetGreen} min`, greenMin >= targetGreen ? 'On track' : 'Keep going'));

    const targetTracked = ctx.settings?.targets?.trackedMinutesPerDay ?? 240;
    els.cards.appendChild(statCard('Tracked', `${trackedMin}/${targetTracked} min`, trackedMin >= targetTracked ? 'Tracked enough for good stats' : 'Try to track a bit more'));

    // Gaps
    clear(els.gapBox);
    els.gapBox.appendChild(el('h3', { class: 'sectionTitle' }, 'Gaps'));

    const endForGaps = isTodaySelected(nowMs) ? Math.min(dayEndMs, nowMs) : dayEndMs;
    const gaps = findGaps(segs, dayStartMs, endForGaps);

    if (!gaps.length) {
      els.gapBox.appendChild(el('div', { class: 'muted' }, 'No gaps ≥ 1 minute.'));
    } else {
      const top = gaps[gaps.length - 1];
      els.gapBox.appendChild(el('div', { class: 'row rowBetween rowWrap' },
        el('div', {},
          el('div', { class: 'muted' }, 'Latest gap'),
          el('div', { class: 'cardValue' }, `${formatHM(top.startMs)} → ${formatHM(top.endMs)}`)
        ),
        el('div', { class: 'row' },
          isTodaySelected(nowMs) ? el('button', { class: 'btn btnGhost', type: 'button', onClick: () => fillGap(top) }, 'Fill gap') : null
        )
      ));
      els.gapBox.appendChild(el('div', { class: 'muted' }, `Total gaps today: ${gaps.length}`));
    }

    // Review
    const dayDoc = ctx.dayDoc;
    els.revWins.value = dayDoc?.review?.wins || '';
    els.revPull.value = dayDoc?.review?.pullToRed || '';
    els.revTweak.value = dayDoc?.review?.tweak || '';

    // Timeline
    clear(els.timelineList);
    const sorted = [...segs].sort((a, b) => a.startMs - b.startMs);
    if (!sorted.length) {
      els.timelineList.appendChild(el('div', { class: 'muted' }, 'No segments yet.'));
    } else {
      for (const s of sorted) {
        const dur = Math.max(0, (s.endMs ?? nowMs) - s.startMs);
        const stateBadge = badge(s.state.toUpperCase(), s.state === 'green' ? 'badgeStrong' : '');
        const meta = [];
        if (s.taskId) meta.push(taskNameById(s.taskId));
        if (s.categoryId) meta.push(catNameById(s.categoryId));
        if (s.tags) meta.push(s.tags);

        const row = el('div', { class: 'segRow', onClick: () => editSegment(s) },
          el('div', { class: 'segLeft' },
            el('div', { class: 'row rowWrap' },
              stateBadge,
              el('span', { class: 'segTime muted' }, `${formatHM(s.startMs)}–${formatHM(s.endMs || nowMs)}`),
              el('span', { class: 'segDur muted' }, formatDuration(dur))
            ),
            meta.length ? el('div', { class: 'segMeta muted' }, meta.join(' • ')) : el('div', { class: 'segMeta muted' }, '—')
          ),
          el('div', { class: 'segRight' }, el('span', { class: 'muted' }, 'Edit'))
        );
        row.classList.toggle('segGreen', s.state === 'green');
        row.classList.toggle('segRed', s.state === 'red');
        row.classList.toggle('segBreak', s.state === 'break');
        els.timelineList.appendChild(row);
      }
    }
  }

  // Handlers
  els.datePicker.addEventListener('change', () => {
    const v = els.datePicker.value;
    if (v) ctx.setDateKey(v);
  });

  els.taskSel.addEventListener('change', () => {
    state.selectedTaskId = els.taskSel.value || null;
  });

  els.catSel.addEventListener('change', () => {
    state.selectedCategoryId = els.catSel.value || null;
  });

  els.tagsInp.addEventListener('input', () => {
    state.tags = els.tagsInp.value;
  });

  els.reasonInp.addEventListener('input', () => {
    state.reason = els.reasonInp.value;
  });

  els.btnRed.addEventListener('click', () => doToggle('red'));
  els.btnGreen.addEventListener('click', () => doToggle('green'));
  els.btnBreak.addEventListener('click', () => doToggle('break'));
  els.btnStop.addEventListener('click', () => stopTracking());
  els.btnUndo.addEventListener('click', () => undo());
  els.btnSaveReview.addEventListener('click', () => saveReview());

  function updateStatusLine() {
    const line = document.getElementById('statusLine');
    if (!ctx.uid) line.textContent = 'Not signed in';
    else {
      const mode = ctx.user?.isAnonymous ? 'Anonymous' : 'Google';
      line.textContent = `${mode} • ${ctx.currentDateKey}`;
    }
  }

  function tick() {
    updateStatusLine();
    renderSelectOptions();
    renderNow();
  }

  interval = setInterval(tick, 1000);
  tick();

  return {
    update(newCtx) {
      ctx = newCtx;
      // Keep selected IDs if still exist
      if (state.selectedTaskId && !(ctx.tasks || []).some(t => t.id === state.selectedTaskId)) state.selectedTaskId = null;
      if (state.selectedCategoryId && !(ctx.categories || []).some(c => c.id === state.selectedCategoryId)) state.selectedCategoryId = null;
      tick();
    },
    destroy() {
      if (interval) clearInterval(interval);
    },
    handleKey(key) {
      if (key === 'g') return doToggle('green');
      if (key === 'r') return doToggle('red');
      if (key === 'b') return doToggle('break');
      if (key === 'u') return undo();
      if (key === ' ') {
        const nowMs = Date.now();
        const active = getActiveState(nowMs);
        return doToggle(active === 'green' ? 'red' : 'green');
      }
    }
  };
}
