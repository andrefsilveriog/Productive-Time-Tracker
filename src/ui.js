import { clamp } from './utils.js';

export function el(tag, attrs = {}, ...children) {
  const node = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs || {})) {
    if (k === 'class') node.className = v;
    else if (k === 'dataset') {
      for (const [dk, dv] of Object.entries(v)) node.dataset[dk] = dv;
    } else if (k.startsWith('on') && typeof v === 'function') {
      node.addEventListener(k.slice(2).toLowerCase(), v);
    } else if (v === true) {
      node.setAttribute(k, '');
    } else if (v !== false && v != null) {
      node.setAttribute(k, String(v));
    }
  }
  for (const c of children.flat()) {
    if (c == null) continue;
    if (typeof c === 'string' || typeof c === 'number') node.appendChild(document.createTextNode(String(c)));
    else node.appendChild(c);
  }
  return node;
}

export function clear(node) {
  while (node.firstChild) node.removeChild(node.firstChild);
}

let toastTimer = null;
export function toast(msg, type = '') {
  const t = document.getElementById('toast');
  t.textContent = msg;
  t.className = `toast ${type}`.trim();
  t.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => t.classList.remove('show'), 2600);
}

export function openModal({ title, body, primaryText = 'OK', danger = false, onPrimary } = {}) {
  const dlg = document.getElementById('modal');
  const t = document.getElementById('modalTitle');
  const b = document.getElementById('modalBody');
  const p = document.getElementById('modalPrimary');
  t.textContent = title || 'Modal';
  clear(b);
  if (typeof body === 'string') b.textContent = body;
  else if (body) b.appendChild(body);

  p.textContent = primaryText;
  p.className = danger ? 'btn btnDanger' : 'btn';

  // Handle submit.
  // If onPrimary returns false (or resolves to false), keep the modal open.
  const form = document.getElementById('modalForm');
  form.onsubmit = async (e) => {
    e.preventDefault();
    const submitter = e.submitter;
    if (submitter && submitter.value === 'cancel') {
      dlg.close('cancel');
      return;
    }
    let ok = true;
    try {
      if (onPrimary) ok = await onPrimary();
    } catch (err) {
      console.error(err);
      toast(err?.message || 'Error');
      ok = false;
    }
    if (ok === false) return;
    dlg.close('primary');
  };
  dlg.showModal();
}

export function confirmModal({ title = 'Confirm', body = 'Are you sure?', confirmText = 'Confirm', danger = true } = {}) {
  return new Promise((resolve) => {
    let settled = false;
    openModal({
      title,
      body,
      primaryText: confirmText,
      danger,
      onPrimary: () => {
        settled = true;
        resolve(true);
      }
    });
    const dlg = document.getElementById('modal');
    dlg.addEventListener('close', () => {
      if (!settled) resolve(false);
    }, { once: true });
  });
}

export function badge(text, kind = '') {
  return el('span', { class: `badge ${kind}`.trim() }, text);
}

export function progressBar({ value = 0, label = '', kind = '' }) {
  const pct = clamp(value, 0, 1);
  return el('div', { class: 'pbarWrap' },
    el('div', { class: 'pbarTop' },
      el('div', { class: 'pbarLabel' }, label),
      el('div', { class: 'pbarPct muted' }, `${Math.round(pct * 100)}%`)
    ),
    el('div', { class: `pbar ${kind}`.trim() },
      el('div', { class: 'pbarFill', style: `width:${(pct * 100).toFixed(1)}%` })
    )
  );
}

export function statCard(title, value, sub = '') {
  return el('div', { class: 'card' },
    el('div', { class: 'cardTitle muted' }, title),
    el('div', { class: 'cardValue' }, value),
    sub ? el('div', { class: 'cardSub muted' }, sub) : null
  );
}

export function miniTable(headers, rows) {
  return el('table', { class: 'table' },
    el('thead', {},
      el('tr', {}, headers.map(h => el('th', {}, h)))
    ),
    el('tbody', {},
      rows.map(r => el('tr', {}, r.map(c => el('td', {}, c))))
    )
  );
}
