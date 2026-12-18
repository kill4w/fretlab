// IndexedDB 文件仓库：导入的谱文件（GP/PDF）与录音；localStorage 容量不够放二进制

const DB_NAME = 'fretlab-files';
const DB_VER = 1;
let dbPromise = null;

function openDb() {
  if (dbPromise) return dbPromise;
  dbPromise = new Promise((resolve, reject) => {
    if (typeof indexedDB === 'undefined') {
      reject(new Error('当前环境不支持 IndexedDB'));
      return;
    }
    const req = indexedDB.open(DB_NAME, DB_VER);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains('files')) db.createObjectStore('files', { keyPath: 'id' });
      if (!db.objectStoreNames.contains('recordings')) db.createObjectStore('recordings', { keyPath: 'id' });
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error || new Error('IndexedDB 打不开'));
  });
  return dbPromise;
}

function op(storeName, mode, run) {
  return openDb().then((db) => new Promise((resolve, reject) => {
    const tx = db.transaction(storeName, mode);
    const store = tx.objectStore(storeName);
    let result;
    tx.oncomplete = () => resolve(result);
    tx.onerror = () => reject(tx.error || new Error('IndexedDB 操作失败'));
    tx.onabort = () => reject(tx.error || new Error('IndexedDB 操作取消'));
    const req = run(store);
    if (req) req.onsuccess = () => { result = req.result; };
  }));
}

/* ---------- 谱文件（GP / MusicXML / PDF 的原始字节） ---------- */
export function putFile(rec) {
  // rec: { id, name, mime, kind: 'gp'|'pdf'|'musicxml', bytes: ArrayBuffer, createdAt }
  return op('files', 'readwrite', (s) => s.put(rec)).then(() => rec);
}
export function getFile(id) {
  return op('files', 'readonly', (s) => s.get(id));
}
export function deleteFile(id) {
  return op('files', 'readwrite', (s) => s.delete(id));
}

/* ---------- 录音 ---------- */
export function putRecording(rec) {
  // rec: { id, name, mime, blob, duration, createdAt }
  return op('recordings', 'readwrite', (s) => s.put(rec)).then(() => rec);
}
export function getRecording(id) {
  return op('recordings', 'readonly', (s) => s.get(id));
}
export function listRecordings() {
  return op('recordings', 'readonly', (s) => s.getAll()).then((arr) => (arr || []).sort((a, b) => b.createdAt - a.createdAt));
}
export function deleteRecording(id) {
  return op('recordings', 'readwrite', (s) => s.delete(id));
}
