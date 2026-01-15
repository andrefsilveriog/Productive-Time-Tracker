import { el, clear, progressBar, statCard, miniTable } from './ui.js';
import { MS, parseDateKey, toDateKey, intersectMs, formatDuration } from './utils.js';

const WEEKDAYS = ['Sun','Mon','Tue','Wed','Thu','Fri','Sat'];

function dateAddDays(dateKey, days) {
  const d = parseDateKey(dateKey);
  d.setDate(d.getDate() + days);
  return toDateKey(d);
}

function clampDateKey(key) {
  if (!key) return toDateKey(new Date());
  return key;
}

function iterDateKeys(startKey, endKey) {
  const out = [];
  let cur = startKey;
  while (cur <= endKey) {
    out.push(cur);
    cur = dateAddDays(cur, 1);
  }
  return out;
}

function sliceIntoHourlyBins(segments, dayStartMs) {
  const bins = Array.from({ length: 24 }, () => ({ greenMs: 0, redMs: 0, breakMs: 0, trackedMs: 0 }));
  for (const s of segments) {
    const start = s.startMs;
    const end = s.endMs;
    for (let h = 0; h < 24; h++) {
      const hs = dayStartMs + h * MS.hour;
      const he = hs + MS.hour;
      const dur = intersectMs(start, end, hs, he);
      if (!dur) continue;
      bins[h].trackedMs += dur;
      if (s.state === 'green') bins[h].greenMs += dur;
      else if (s.state === 'red') bins[h].redMs += dur;
      else if (s.state === 'break') bins[h].breakMs += dur;
    }
  }
  return bins;
}

function computeTransitions(segments) {
  const sorted = [...segments].sort((a, b) => a.startMs - b.startMs);
  const out = [];
  for (let i = 1; i < sorted.length; i++) {
    const prev = sorted[i - 1];
    const cur = sorted[i];
    out.push({
      atMs: cur.startMs,
      from: prev.state,
      to: cur.state,
      gapMs: Math.max(0, cur.startMs - prev.endMs)
    });
  }
  return out;
}

function best3HourBlock(segmentsByDay) {
  // Aggregate by hour of day across range.
  const agg = Array.from({ length: 24 }, () => ({ greenMs: 0, trackedMs: 0 }));
  for (const { dayStartMs, segments } of segmentsByDay) {
    const bins = sliceIntoHourlyBins(segments, dayStartMs);
    for (let h = 0; h < 24; h++) {
      agg[h].greenMs += bins[h].greenMs;
      agg[h].trackedMs += bins[h].trackedMs;
    }
  }

  let best = { startHour: 0, ratio: 0, trackedMs: 0, greenMs: 0 };
  for (let start = 0; start <= 21; start++) {
    let g = 0, t = 0;
    for (let h = start; h < start + 3; h++) {
      g += agg[h].greenMs;
      t += agg[h].trackedMs;
    }
    if (t < 30 * MS.minute) continue;
    const r = t ? g / t : 0;
    if (r > best.ratio) best = { startHour: start, ratio: r, trackedMs: t, greenMs: g };
  }
  return best;
}

function computeCategoryStats(allSegments, categories, tasks) {
  const byCat = new Map();
  const taskById = new Map((tasks || []).map(t => [t.id, t]));
  const catById = new Map((categories || []).map(c => [c.id, c]));

  const getCatId = (s) => {
    if (s.categoryId) return s.categoryId;
    if (s.taskId && taskById.get(s.taskId)?.categoryId) return taskById.get(s.taskId).categoryId;
    return null;
  };

  for (const s of allSegments) {
    const cid = getCatId(s);
    if (!cid) continue;
    const rec = byCat.get(cid) || { greenMs: 0, redMs: 0, breakMs: 0, trackedMs: 0, segs: 0 };
    const dur = Math.max(0, s.endMs - s.startMs);
    rec.trackedMs += dur;
    if (s.state === 'green') rec.greenMs += dur;
    else if (s.state === 'red') rec.redMs += dur;
    else if (s.state === 'break') rec.breakMs += dur;
    rec.segs += 1;
    byCat.set(cid, rec);
  }

  const out = [];
  for (const [cid, rec] of byCat.entries()) {
    const name = catById.get(cid)?.name || cid;
    out.push({
      cid,
      name,
      ratio: rec.trackedMs ? rec.greenMs / rec.trackedMs : 0,
      trackedMs: rec.trackedMs,
      greenMs: rec.greenMs,
      redMs: rec.redMs,
      breakMs: rec.breakMs,
      segments: rec.segs
    });
  }
  out.sort((a, b) => b.ratio - a.ratio);
  return out;
}

export function renderStats(root, ctx) {
  let current = {
    startKey: toDateKey(new Date(Date.now() - 6 * MS.day)),
    endKey: toDateKey(new Date()),
    loading: false,
    cached: new Map() // dateKey -> segments
  };

  const controls = el('div', { class: 'row rowWrap' },
    el('div', { class: 'field' },
      el('label', { class: 'label' }, 'From'),
      el('input', { id: 'statsFrom', class: 'input', type: 'date' })
    ),
    el('div', { class: 'field' },
      el('label', { class: 'label' }, 'To'),
      el('input', { id: 'statsTo', class: 'input', type: 'date' })
    ),
    el('div', { class: 'field' },
      el('label', { class: 'label' }, 'Min tracked/day (min)'),
      el('input', { id: 'statsMin', class: 'input', type: 'number', min: '0', value: '30' })
    ),
    el('button', { class: 'btn', id: 'statsRun', type: 'button' }, 'Refresh')
  );

  const summary = el('div', { class: 'cards' });
  const panels = el('div', { class: 'col gap14' });

  clear(root);
  root.appendChild(el('div', { class: 'col gap14' }, controls, summary, panels));

  const els = {
    from: root.querySelector('#statsFrom'),
    to: root.querySelector('#statsTo'),
    min: root.querySelector('#statsMin'),
    run: root.querySelector('#statsRun')
  };

  function setDefaults() {
    els.from.value = current.startKey;
    els.to.value = current.endKey;
  }

  async function ensureSegments(dateKey) {
    if (current.cached.has(dateKey)) return current.cached.get(dateKey);
    const segs = await ctx.loadSegmentsForDay(dateKey);
    current.cached.set(dateKey, segs);
    return segs;
  }

  async function run() {
    if (!ctx.uid) return;
    current.startKey = clampDateKey(els.from.value);
    current.endKey = clampDateKey(els.to.value);
    const minTracked = Number(els.min.value || 0) * MS.minute;

    const dayKeys = iterDateKeys(current.startKey, current.endKey);

    // Load day docs for quick targets/consistency
    const days = await ctx.listDaysInRange(current.startKey, current.endKey);
    const dayByKey = new Map(days.map(d => [d.dateKey, d]));

    const segmentsByDay = [];
    const allSegments = [];

    for (const dk of dayKeys) {
      const bounds = ctx.getDayBounds(dk, ctx.settings?.dayStartHour || 0);
      const segsRaw = await ensureSegments(dk);
      const segs = (segsRaw || []).map(s => ({ ...s, endMs: (s.endMs == null ? bounds.dayEndMs : s.endMs) }))
        .filter(s => s.endMs > s.startMs);

      // Per-day tracked from segments (more reliable than stored day doc)
      let trackedMs = 0;
      for (const s of segs) trackedMs += Math.max(0, s.endMs - s.startMs);
      if (trackedMs < minTracked) continue;

      segmentsByDay.push({ dateKey: dk, dayStartMs: bounds.dayStartMs, segments: segs });
      for (const s of segs) allSegments.push(s);
    }

    // Aggregate totals
    let greenMs = 0, redMs = 0, breakMs = 0, trackedMs = 0;
    for (const s of allSegments) {
      const dur = Math.max(0, s.endMs - s.startMs);
      trackedMs += dur;
      if (s.state === 'green') greenMs += dur;
      else if (s.state === 'red') redMs += dur;
      else if (s.state === 'break') breakMs += dur;
    }

    // Summary cards
    clear(summary);
    const ratio = trackedMs ? greenMs / trackedMs : 0;
    summary.appendChild(statCard('Range', `${current.startKey} → ${current.endKey}`, `${segmentsByDay.length} day(s) with enough tracking`));
    summary.appendChild(statCard('Green ratio', `${Math.round(ratio * 100)}%`, `${formatDuration(greenMs)} green / ${formatDuration(trackedMs)} tracked`));
    summary.appendChild(statCard('Red time', formatDuration(redMs), trackedMs ? `${Math.round((redMs / trackedMs) * 100)}% of tracked` : ''));
    if (ctx.settings?.enableBreak) summary.appendChild(statCard('Break', formatDuration(breakMs), trackedMs ? `${Math.round((breakMs / trackedMs) * 100)}% of tracked` : ''));

    // Best block
    const best = best3HourBlock(segmentsByDay);
    panels.innerHTML = '';
    panels.appendChild(el('div', { class: 'card' },
      el('h3', { class: 'sectionTitle' }, 'Best 3‑hour block (by green ratio)'),
      el('div', { class: 'row rowBetween rowWrap' },
        el('div', {},
          el('div', { class: 'cardValue' }, `${String(best.startHour).padStart(2,'0')}:00 – ${String(best.startHour + 3).padStart(2,'0')}:00`),
          el('div', { class: 'muted' }, `${Math.round(best.ratio * 100)}% green • ${formatDuration(best.greenMs)} green / ${formatDuration(best.trackedMs)} tracked`)
        ),
        progressBar({ value: best.ratio, label: 'Green ratio', kind: 'green' })
      )
    ));

    // Heatmap hour x weekday
    const hm = Array.from({ length: 24 }, () => Array.from({ length: 7 }, () => ({ greenMs: 0, trackedMs: 0 })));
    for (const day of segmentsByDay) {
      const wd = new Date(day.dayStartMs).getDay();
      const bins = sliceIntoHourlyBins(day.segments, day.dayStartMs);
      for (let h = 0; h < 24; h++) {
        hm[h][wd].greenMs += bins[h].greenMs;
        hm[h][wd].trackedMs += bins[h].trackedMs;
      }
    }

    const heat = el('div', { class: 'card' },
      el('h3', { class: 'sectionTitle' }, 'Productivity heatmap (green ratio)'),
      el('div', { class: 'muted' }, 'Rows = hour of day • Columns = weekday • Cells ignore very low tracking.'),
      el('div', { class: 'hr' }),
      (() => {
        const grid = el('div', { class: 'heatmap' });
        grid.appendChild(el('div', {}));
        for (let d = 0; d < 7; d++) grid.appendChild(el('div', { class: 'hmHead' }, WEEKDAYS[d]));
        for (let h = 0; h < 24; h++) {
          grid.appendChild(el('div', { class: 'hmLabel' }, `${String(h).padStart(2,'0')}:00`));
          for (let d = 0; d < 7; d++) {
            const cell = hm[h][d];
            const ratio = cell.trackedMs ? cell.greenMs / cell.trackedMs : 0;
            const enough = cell.trackedMs >= 10 * MS.minute;
            const intensity = enough ? Math.max(0, Math.min(6, Math.round(ratio * 6))) : 0;
            const div = el('div', { class: `hmCell ${intensity ? 'i' + intensity : ''}`.trim(), title: `${WEEKDAYS[d]} ${String(h).padStart(2,'0')}:00\nGreen: ${Math.round(ratio*100)}%\nTracked: ${formatDuration(cell.trackedMs)}` });
            grid.appendChild(div);
          }
        }
        return grid;
      })()
    );
    panels.appendChild(heat);

    // Category stats
    const catStats = computeCategoryStats(allSegments, ctx.categories, ctx.tasks);
    const catTable = el('div', { class: 'card' },
      el('h3', { class: 'sectionTitle' }, 'Categories that feel easier (green ratio)'),
      catStats.length ? miniTable(
        ['Category', 'Green ratio', 'Green', 'Red', 'Tracked', 'Segments'],
        catStats.slice(0, 12).map(r => [
          r.name,
          `${Math.round(r.ratio * 100)}%`,
          formatDuration(r.greenMs),
          formatDuration(r.redMs),
          formatDuration(r.trackedMs),
          String(r.segments)
        ])
      ) : el('div', { class: 'muted' }, 'No category-tagged segments yet. (Tip: choose a task or category in the tracker.)')
    );
    panels.appendChild(catTable);

    // Transitions + recovery
    const transitions = computeTransitions(allSegments);
    const recTimes = transitions
      .filter(t => t.from === 'red' && t.to === 'green')
      .map(t => t.gapMs);
    const avgRecovery = recTimes.length ? (recTimes.reduce((a,b)=>a+b,0) / recTimes.length) : 0;

    const topTransitions = new Map();
    for (const t of transitions) {
      const k = `${t.from}→${t.to}`;
      topTransitions.set(k, (topTransitions.get(k) || 0) + 1);
    }
    const top = [...topTransitions.entries()].sort((a,b)=>b[1]-a[1]).slice(0, 8);

    panels.appendChild(el('div', { class: 'card' },
      el('h3', { class: 'sectionTitle' }, 'Switching & recovery'),
      el('div', { class: 'grid3' },
        statCard('State changes', String(transitions.length), 'How often you flipped states'),
        statCard('Red→Green recoveries', String(recTimes.length), recTimes.length ? `Avg gap: ${formatDuration(avgRecovery)}` : 'Not enough data'),
        statCard('Avg segment length', transitions.length ? formatDuration(trackedMs / Math.max(1, allSegments.length)) : '—', 'Across all states')
      ),
      el('div', { class: 'hr' }),
      top.length ? miniTable(['Transition', 'Count'], top.map(([k,v]) => [k, String(v)])) : el('div', { class: 'muted' }, 'No transitions yet.')
    ));

    // Consistency
    const gTarget = (ctx.settings?.targets?.greenMinutesPerDay ?? 180) * MS.minute;
    const tTarget = (ctx.settings?.targets?.trackedMinutesPerDay ?? 240) * MS.minute;

    const dayRows = [];
    let greenDays = 0;
    let trackedDays = 0;

    for (const day of segmentsByDay) {
      let g = 0, t = 0;
      for (const s of day.segments) {
        const dur = Math.max(0, s.endMs - s.startMs);
        t += dur;
        if (s.state === 'green') g += dur;
      }
      if (g >= gTarget) greenDays += 1;
      if (t >= tTarget) trackedDays += 1;
      dayRows.push([day.dateKey, `${Math.round((g/t)*100)||0}%`, formatDuration(g), formatDuration(t)]);
    }

    panels.appendChild(el('div', { class: 'card' },
      el('h3', { class: 'sectionTitle' }, 'Consistency'),
      el('div', { class: 'grid3' },
        statCard('Days meeting green target', `${greenDays}/${segmentsByDay.length}`, `${(ctx.settings?.targets?.greenMinutesPerDay ?? 180)} min/day`),
        statCard('Days meeting tracked target', `${trackedDays}/${segmentsByDay.length}`, `${(ctx.settings?.targets?.trackedMinutesPerDay ?? 240)} min/day`),
        statCard('Tracked days in range', String(segmentsByDay.length), 'Days included after filtering')
      ),
      segmentsByDay.length ? el('div', { class: 'hr' }) : null,
      segmentsByDay.length ? miniTable(['Date', 'Green%', 'Green', 'Tracked'], dayRows.slice(-14)) : el('div', { class: 'muted' }, 'Track at least ~30 minutes/day to see this.')
    ));
  }

  els.run.addEventListener('click', run);
  setDefaults();

  return {
    update(newCtx) {
      ctx = newCtx;
    },
    destroy() {},
    refresh: run
  };
}
