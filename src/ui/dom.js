// Tiện ích DOM nhỏ gọn, không dùng framework.

export function h(tag, attrs = {}, ...children) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs || {})) {
    if (v == null || v === false) continue;
    if (k === 'class') el.className = v;
    else if (k === 'style' && typeof v === 'object') Object.assign(el.style, v);
    else if (k.startsWith('on') && typeof v === 'function') el.addEventListener(k.slice(2).toLowerCase(), v);
    else if (k === 'html') el.innerHTML = v;
    else if (k in el && typeof v !== 'string') el[k] = v;
    else el.setAttribute(k, v === true ? '' : v);
  }
  for (const ch of children.flat(Infinity)) {
    if (ch == null || ch === false) continue;
    el.append(ch instanceof Node ? ch : document.createTextNode(String(ch)));
  }
  return el;
}

export function mount(el) {
  const app = document.getElementById('app');
  app.replaceChildren(el);
  window.scrollTo(0, 0);
}

let toastTimer;
export function toast(msg, kind = '') {
  let t = document.getElementById('toast');
  if (!t) {
    t = h('div', { id: 'toast' });
    document.body.append(t);
  }
  t.className = 'show ' + kind;
  t.textContent = msg;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => (t.className = ''), kind === 'error' ? 6000 : 2800);
}

export function busy(msg) {
  const ov = h('div', { class: 'overlay' }, h('div', { class: 'overlay-box' }, h('div', { class: 'spinner' }), h('div', { class: 'overlay-msg' }, msg || 'Đang xử lý...')));
  document.body.append(ov);
  return {
    set: (m) => (ov.querySelector('.overlay-msg').textContent = m),
    done: () => ov.remove(),
  };
}

export function header(title, { back, actions = [] } = {}) {
  return h('header', { class: 'topbar' },
    back ? h('button', { class: 'icon-btn', 'aria-label': 'Quay lại', onclick: () => (location.hash = back) }, '‹') : h('span', { class: 'brand-dot' }),
    h('h1', {}, title),
    h('div', { class: 'topbar-actions' }, actions)
  );
}

export function pickFiles({ accept = 'image/*', multiple = true, capture } = {}) {
  return new Promise((resolve) => {
    const inp = h('input', { type: 'file', accept, style: { display: 'none' } });
    inp.multiple = multiple;
    if (capture) inp.setAttribute('capture', capture);
    inp.addEventListener('change', () => {
      resolve([...inp.files]);
      inp.remove();
    });
    // Bấm Huỷ trong máy ảnh / trình chọn file (trình duyệt mới có sự kiện 'cancel')
    inp.addEventListener('cancel', () => { resolve([]); inp.remove(); });
    document.body.append(inp);
    inp.click();
  });
}

export function modal(content, { title, onClose } = {}) {
  const close = () => { ov.remove(); onClose?.(); };
  const ov = h('div', { class: 'modal-bg', onclick: (e) => e.target === ov && close() },
    h('div', { class: 'modal' },
      h('div', { class: 'modal-head' }, h('strong', {}, title || ''), h('button', { class: 'icon-btn', onclick: close }, '×')),
      h('div', { class: 'modal-body' }, content)
    )
  );
  document.body.append(ov);
  return { close, el: ov };
}

export function fmtDate(ts) {
  return new Date(ts).toLocaleString('vi-VN', { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' });
}

export async function copyText(text) {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    const ta = h('textarea', { style: { position: 'fixed', opacity: 0 } });
    ta.value = text;
    document.body.append(ta);
    ta.select();
    const ok = document.execCommand('copy');
    ta.remove();
    return ok;
  }
}

// Như el.append nhưng bỏ qua null/false và trải mảng lồng nhau
export function append(el, ...children) {
  for (const ch of children.flat(Infinity)) {
    if (ch == null || ch === false) continue;
    el.append(ch instanceof Node ? ch : document.createTextNode(String(ch)));
  }
  return el;
}
