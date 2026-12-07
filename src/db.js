// Lưu trữ cục bộ bằng IndexedDB: tải lại trang hay tắt trình duyệt không mất bài đã quét.
// Kho dữ liệu:
//   projects: một "bài" của một học sinh (các trang scan + kết quả chấm)
//   pages:    từng trang scan (ảnh gốc + ảnh đã xử lý)
//   exams:    đề / đáp án dùng chung cho nhiều bài
//   sessions: kỳ kiểm tra của một lớp (file dài cả lớp, tách theo học sinh)
//   kv:       cài đặt

const DB_NAME = 'scan-cham-bai';
const DB_VERSION = 2;
let dbPromise;

function open() {
  if (dbPromise) return dbPromise;
  dbPromise = new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains('projects')) db.createObjectStore('projects', { keyPath: 'id' });
      if (!db.objectStoreNames.contains('pages')) {
        const s = db.createObjectStore('pages', { keyPath: 'id' });
        s.createIndex('projectId', 'projectId');
      }
      if (!db.objectStoreNames.contains('exams')) db.createObjectStore('exams', { keyPath: 'id' });
      if (!db.objectStoreNames.contains('kv')) db.createObjectStore('kv');
      if (!db.objectStoreNames.contains('sessions')) db.createObjectStore('sessions', { keyPath: 'id' });
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
  return dbPromise;
}

function wrap(req) {
  return new Promise((resolve, reject) => {
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

async function store(name, mode = 'readonly') {
  const db = await open();
  return db.transaction(name, mode).objectStore(name);
}

export const uid = () =>
  Date.now().toString(36) + Math.random().toString(36).slice(2, 8);

export async function put(name, value) {
  return wrap((await store(name, 'readwrite')).put(value));
}
export async function get(name, key) {
  return wrap((await store(name)).get(key));
}
export async function del(name, key) {
  return wrap((await store(name, 'readwrite')).delete(key));
}
export async function all(name) {
  return wrap((await store(name)).getAll());
}

export async function pagesOf(projectId) {
  const s = await store('pages');
  const list = await wrap(s.index('projectId').getAll(projectId));
  return list.sort((a, b) => a.order - b.order);
}

// Trang theo danh sách id (bài của một học sinh trong kỳ kiểm tra nằm chung kho trang của lớp)
export async function pagesByIds(ids) {
  const out = [];
  for (const id of ids || []) {
    const p = await get('pages', id);
    if (p) out.push(p);
  }
  return out;
}

// Trang của một bài: bài lẻ thì theo projectId, bài trong kỳ kiểm tra thì theo pageIds
export async function projectPages(project) {
  return project.sessionId ? pagesByIds(project.pageIds) : pagesOf(project.id);
}

export async function deleteSession(id) {
  for (const p of await all('projects')) if (p.sessionId === id) await del('projects', p.id);
  for (const p of await pagesOf(id)) await del('pages', p.id);
  await del('sessions', id);
}

export async function deleteProject(id) {
  for (const p of await pagesOf(id)) await del('pages', p.id);
  await del('projects', id);
}

export async function kvGet(key, fallback) {
  const v = await wrap((await store('kv')).get(key));
  return v === undefined ? fallback : v;
}
export async function kvSet(key, value) {
  return wrap((await store('kv', 'readwrite')).put(value, key));
}

// Xin trình duyệt giữ dữ liệu lâu dài (tránh iOS/Android tự xoá khi thiếu bộ nhớ).
export async function requestPersist() {
  try {
    if (navigator.storage?.persist) await navigator.storage.persist();
  } catch {}
}
