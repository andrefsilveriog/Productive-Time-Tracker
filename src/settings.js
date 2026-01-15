import { el, clear, toast, confirmModal } from './ui.js';
import { clamp, hhmmToMsOfDay } from './utils.js';

function sortByName(arr) {
  return [...(arr || [])].sort((a,b) => (a.name||'').localeCompare(b.name||''));
}

function parseWindowsFromTextarea(text) {
  // Each line: HH:MM-HH:MM | optional label
  const out = [];
  const lines = (text || '').split('\n').map(l => l.trim()).filter(Boolean);
  for (const line of lines) {
    const [range, labelRaw] = line.split('|').map(s => (s || '').trim());
    const [start, end] = (range || '').split('-').map(s => (s || '').trim());
    if (!start || !end) continue;
    if (hhmmToMsOfDay(end) <= hhmmToMsOfDay(start)) continue;
    out.push({ start, end, label: labelRaw || `${start}–${end}` });
  }
  return out;
}

export function renderSettings(root, ctx) {
  const wrap = el('div', { class: 'col gap14' });

  const authCard = el('div', { class: 'card' });
  const cfgCard = el('div', { class: 'card' });
  const catsCard = el('div', { class: 'card' });
  const tasksCard = el('div', { class: 'card' });
  const exportCard = el('div', { class: 'card' });

  wrap.append(authCard, cfgCard, catsCard, tasksCard, exportCard);
  clear(root);
  root.appendChild(wrap);

  function renderAuth() {
    clear(authCard);
    authCard.appendChild(el('h3', { class: 'sectionTitle' }, 'Account'));

    if (!ctx.user) {
      authCard.appendChild(el('div', { class: 'muted' }, 'Not signed in.'));
      return;
    }

    const mode = ctx.user.isAnonymous ? 'Anonymous' : 'Google';
    authCard.appendChild(el('div', { class: 'row rowBetween rowWrap' },
      el('div', {},
        el('div', { class: 'cardValue' }, mode),
        el('div', { class: 'muted' }, ctx.user.isAnonymous ? 'Tip: link Google to keep your data across browsers.' : (ctx.user.email || 'Signed in'))
      ),
      el('div', { class: 'row rowWrap' },
        ctx.user.isAnonymous ? el('button', { class: 'btn', type: 'button', onClick: () => ctx.signInWithGoogle() }, 'Link Google') : null,
        el('button', { class: 'btn btnGhost', type: 'button', onClick: () => ctx.signOut() }, 'Sign out')
      )
    ));

    authCard.appendChild(el('div', { class: 'muted' }, 'Keyboard shortcuts (Tracker): G = green, R = red, B = break, U = undo, Space = toggle green/red.'));
  }

  function renderConfig() {
    clear(cfgCard);
    cfgCard.appendChild(el('h3', { class: 'sectionTitle' }, 'Tracking settings'));

    const dayStartHour = Number(ctx.settings?.dayStartHour ?? 0);
    const enableBreak = !!ctx.settings?.enableBreak;
    const targets = ctx.settings?.targets || {};

    const form = el('div', { class: 'grid2' },
      el('div', { class: 'field' },
        el('label', { class: 'label' }, 'Day starts at (hour)'),
        el('input', { id: 'dayStartHour', class: 'input', type: 'number', min: '0', max: '23', value: String(dayStartHour) })
      ),
      el('div', { class: 'field' },
        el('label', { class: 'label' }, 'Enable Break state'),
        el('select', { id: 'enableBreak', class: 'select' },
          el('option', { value: 'no' }, 'No'),
          el('option', { value: 'yes' }, 'Yes')
        )
      ),
      el('div', { class: 'field' },
        el('label', { class: 'label' }, 'Green target (minutes/day)'),
        el('input', { id: 'greenTarget', class: 'input', type: 'number', min: '0', value: String(targets.greenMinutesPerDay ?? 180) })
      ),
      el('div', { class: 'field' },
        el('label', { class: 'label' }, 'Min tracked for good stats (minutes/day)'),
        el('input', { id: 'trackedTarget', class: 'input', type: 'number', min: '0', value: String(targets.trackedMinutesPerDay ?? 240) })
      )
    );

    form.querySelector('#enableBreak').value = enableBreak ? 'yes' : 'no';

    const windowsText = (ctx.settings?.windows || []).map(w => `${w.start}-${w.end}${w.label ? ` | ${w.label}` : ''}`).join('\n');

    const windowsField = el('div', { class: 'field' },
      el('label', { class: 'label' }, 'Time windows (one per line)'),
      el('div', { class: 'muted' }, 'Format: HH:MM-HH:MM | optional label. Example: 09:00-12:00 | Deep work'),
      el('textarea', { id: 'windows', class: 'textarea', rows: 6, placeholder: '09:00-10:00 | Planning\n10:00-12:00 | Deep work\n…' }, windowsText)
    );

    const btnRow = el('div', { class: 'row rowWrap' },
      el('button', {
        class: 'btn',
        type: 'button',
        onClick: async () => {
          const dsh = clamp(Number(form.querySelector('#dayStartHour').value || 0), 0, 23);
          const br = form.querySelector('#enableBreak').value === 'yes';
          const gT = Math.max(0, Number(form.querySelector('#greenTarget').value || 0));
          const tT = Math.max(0, Number(form.querySelector('#trackedTarget').value || 0));
          const win = parseWindowsFromTextarea(windowsField.querySelector('#windows').value);

          await ctx.updateSettings({
            dayStartHour: dsh,
            enableBreak: br,
            targets: { greenMinutesPerDay: gT, trackedMinutesPerDay: tT },
            windows: win
          });
          toast('Settings saved');
        }
      }, 'Save settings')
    );

    cfgCard.appendChild(form);
    cfgCard.appendChild(windowsField);
    cfgCard.appendChild(btnRow);
  }

  function renderCategories() {
    clear(catsCard);
    catsCard.appendChild(el('h3', { class: 'sectionTitle' }, 'Categories'));

    const list = el('div', { class: 'col gap8' });
    const cats = sortByName(ctx.categories);

    const addRow = el('div', { class: 'row rowWrap' },
      el('input', { id: 'newCat', class: 'input', type: 'text', placeholder: 'New category name' }),
      el('button', {
        class: 'btn',
        type: 'button',
        onClick: async () => {
          const name = addRow.querySelector('#newCat').value.trim();
          if (!name) return;
          await ctx.addCategory({ name });
          addRow.querySelector('#newCat').value = '';
          toast('Category added');
        }
      }, 'Add')
    );

    if (!cats.length) list.appendChild(el('div', { class: 'muted' }, 'No categories yet.'));

    for (const c of cats) {
      const row = el('div', { class: 'row rowBetween rowWrap', style: 'padding:10px; border:1px solid var(--border); border-radius:14px; background:rgba(255,255,255,0.03)' },
        el('div', { class: 'row rowWrap' },
          el('input', { class: 'input', style: 'min-width:220px', value: c.name || '' })
        ),
        el('div', { class: 'row rowWrap' },
          el('button', {
            class: 'btn btnGhost',
            type: 'button',
            onClick: async () => {
              const name = row.querySelector('input').value.trim();
              if (!name) return;
              await ctx.updateCategory(c.id, { name });
              toast('Saved');
            }
          }, 'Save'),
          el('button', {
            class: 'btn btnDanger',
            type: 'button',
            onClick: async () => {
              const ok = await confirmModal({ title: 'Delete category?', body: 'Tasks using it won\'t be deleted, but they will lose the category reference.', confirmText: 'Delete', danger: true });
              if (!ok) return;
              await ctx.deleteCategory(c.id);
              toast('Deleted');
            }
          }, 'Delete')
        )
      );
      list.appendChild(row);
    }

    catsCard.appendChild(addRow);
    catsCard.appendChild(el('div', { class: 'hr' }));
    catsCard.appendChild(list);
  }

  function renderTasks() {
    clear(tasksCard);
    tasksCard.appendChild(el('h3', { class: 'sectionTitle' }, 'Tasks'));

    const list = el('div', { class: 'col gap8' });
    const tasks = sortByName(ctx.tasks);

    const cats = sortByName(ctx.categories);

    const addRow = el('div', { class: 'row rowWrap' },
      el('input', { id: 'newTask', class: 'input', type: 'text', placeholder: 'New task name' }),
      (() => {
        const sel = el('select', { id: 'newTaskCat', class: 'select' },
          el('option', { value: '' }, '— category (optional) —'),
          ...cats.map(c => el('option', { value: c.id }, c.name))
        );
        return sel;
      })(),
      el('button', {
        class: 'btn',
        type: 'button',
        onClick: async () => {
          const name = addRow.querySelector('#newTask').value.trim();
          const categoryId = addRow.querySelector('#newTaskCat').value || null;
          if (!name) return;
          await ctx.addTask({ name, categoryId });
          addRow.querySelector('#newTask').value = '';
          addRow.querySelector('#newTaskCat').value = '';
          toast('Task added');
        }
      }, 'Add')
    );

    if (!tasks.length) list.appendChild(el('div', { class: 'muted' }, 'No tasks yet.'));

    const catName = (id) => cats.find(c => c.id === id)?.name || '';

    for (const t of tasks) {
      const row = el('div', { class: 'row rowBetween rowWrap', style: 'padding:10px; border:1px solid var(--border); border-radius:14px; background:rgba(255,255,255,0.03)' },
        el('div', { class: 'row rowWrap' },
          el('input', { class: 'input', style: 'min-width:220px', value: t.name || '' }),
          (() => {
            const sel = el('select', { class: 'select', style: 'min-width:220px' },
              el('option', { value: '' }, '— category (optional) —'),
              ...cats.map(c => el('option', { value: c.id }, c.name))
            );
            sel.value = t.categoryId || '';
            return sel;
          })()
        ),
        el('div', { class: 'row rowWrap' },
          el('button', {
            class: 'btn btnGhost',
            type: 'button',
            onClick: async () => {
              const [nameInp, catSel] = row.querySelectorAll('input, select');
              const name = nameInp.value.trim();
              const categoryId = catSel.value || null;
              if (!name) return;
              await ctx.updateTask(t.id, { name, categoryId });
              toast('Saved');
            }
          }, 'Save'),
          el('button', {
            class: 'btn btnDanger',
            type: 'button',
            onClick: async () => {
              const ok = await confirmModal({ title: 'Delete task?', body: 'Segments referencing it will keep the historical taskId unless you edit them.', confirmText: 'Delete', danger: true });
              if (!ok) return;
              await ctx.deleteTask(t.id);
              toast('Deleted');
            }
          }, 'Delete')
        )
      );
      list.appendChild(row);
    }

    tasksCard.appendChild(addRow);
    tasksCard.appendChild(el('div', { class: 'hr' }));
    tasksCard.appendChild(list);
  }

  function renderExportImport() {
    clear(exportCard);
    exportCard.appendChild(el('h3', { class: 'sectionTitle' }, 'Data tools'));

    const exp = el('button', { class: 'btn', type: 'button', onClick: () => ctx.exportAll() }, 'Export JSON');

    const impInput = el('input', { type: 'file', accept: 'application/json,.json', style: 'display:none' });
    const impBtn = el('button', { class: 'btn btnGhost', type: 'button', onClick: () => impInput.click() }, 'Import JSON');
    impInput.addEventListener('change', async () => {
      const file = impInput.files?.[0];
      if (!file) return;
      const text = await file.text();
      const ok = await confirmModal({ title: 'Import data?', body: 'This will upsert days, segments, tasks, categories, and settings into your Firestore user space.', confirmText: 'Import', danger: false });
      if (!ok) return;
      await ctx.importAll(text);
      toast('Import complete');
      impInput.value = '';
    });

    exportCard.appendChild(el('div', { class: 'row rowWrap' }, exp, impBtn, impInput));
    exportCard.appendChild(el('div', { class: 'muted' }, 'Pro tip: export before you do big refactors to categories/tasks.'));
  }

  function renderAll() {
    renderAuth();
    renderConfig();
    renderCategories();
    renderTasks();
    renderExportImport();
  }

  renderAll();

  return {
    update(newCtx) {
      ctx = newCtx;
      renderAll();
    },
    destroy() {}
  };
}
