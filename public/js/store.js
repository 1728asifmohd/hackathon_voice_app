// IndexedDB storage. Audio is saved in pieces while recording so a crash does not lose it.
let dbp;
function db() {
  return dbp ||= new Promise((ok, bad) => {
    const r = indexedDB.open('bayaan', 1);
    r.onupgradeneeded = () => {
      r.result.createObjectStore('statements', { keyPath: 'id' });
      r.result.createObjectStore('audio'); // key: audio id -> Blob
      r.result.createObjectStore('chunks'); // key: [statement id, n] -> Int16Array
    };
    r.onsuccess = () => ok(r.result);
    r.onerror = () => { dbp = null; bad(r.error); };
  });
}
async function run(store, mode, fn) {
  const tx = (await db()).transaction(store, mode);
  const req = fn(tx.objectStore(store));
  return new Promise((ok, bad) => {
    tx.oncomplete = () => ok(req?.result);
    tx.onerror = tx.onabort = () => bad(tx.error);
  });
}
export const listStatements = () => run('statements', 'readonly', s => s.getAll());
export const getStatement = id => run('statements', 'readonly', s => s.get(id));
export const putStatement = st => run('statements', 'readwrite', s => s.put(structuredClone(st)));
export const putAudio = (id, blob) => run('audio', 'readwrite', s => s.put(blob, id));
export const getAudio = id => run('audio', 'readonly', s => s.get(id));
export const putChunk = (id, n, pcm) => run('chunks', 'readwrite', s => s.put(pcm, [id, n]));
const range = id => IDBKeyRange.bound([id, 0], [id, 1e9]);
export const getChunks = id => run('chunks', 'readonly', s => s.getAll(range(id)));
export const dropChunks = id => run('chunks', 'readwrite', s => s.delete(range(id)));

export async function deleteStatement(st) {
  await run('statements', 'readwrite', s => s.delete(st.id));
  await dropChunks(st.id);
  for (const a of [st.audioId, ...st.segments.map(s => s.clipId)].filter(Boolean)) await run('audio', 'readwrite', s => s.delete(a));
}

export const settings = {
  get(k, d) { try { const v = localStorage.getItem('bayaan.' + k); return v === null ? d : JSON.parse(v); } catch { return d; } },
  set(k, v) { try { localStorage.setItem('bayaan.' + k, JSON.stringify(v)); } catch { /* private mode */ } },
};
export const glossary = () => settings.get('glossary', []);
export const officer = () => settings.get('officer', 'SI Anil Kumar (demo)');

export function uid() {
  const a = crypto.getRandomValues(new Uint8Array(6)); // works on plain http, unlike randomUUID
  return [...a].map(x => x.toString(16).padStart(2, '0')).join('');
}
export function newStatement(o) {
  const id = uid(), now = new Date();
  const d = `${now.getFullYear()}${String(now.getMonth() + 1).padStart(2, '0')}${String(now.getDate()).padStart(2, '0')}`;
  const ref = `BYN-${d}-${id.slice(0, 6).toUpperCase()}`;
  return { id, ref, audioRef: `AUD-${ref.slice(4)}`, createdAt: now.toISOString(), status: 'draft', officer: officer(), segments: [], form: {}, log: [], duration: 0, audioId: null, audioSha: null, sign: {}, demo: null, ...o };
}
export function log(st, action, old = '', now = '', seg = null) {
  st.log.push({ at: new Date().toISOString(), who: officer(), action, old, new: now, seg });
}
export async function sha256(blob) {
  if (!globalThis.crypto?.subtle) return null; // only available on https or localhost
  const h = await crypto.subtle.digest('SHA-256', await blob.arrayBuffer());
  return [...new Uint8Array(h)].map(x => x.toString(16).padStart(2, '0')).join('');
}
