// 기기(브라우저) 카드 보관함 — IndexedDB에 사진까지 저장해서 서버가 초기화돼도 카드가 남게 함
const DB = 'galdcup', ST = 'cards', MAX = 300;
let dbp = null;

function db() {
  if (!dbp) {
    dbp = new Promise((res, rej) => {
      const r = indexedDB.open(DB, 1);
      r.onupgradeneeded = () => r.result.createObjectStore(ST, { keyPath: 'uid' });
      r.onsuccess = () => res(r.result);
      r.onerror = () => rej(r.error);
    });
  }
  return dbp;
}
async function tx(mode, fn) {
  const d = await db();
  return new Promise((res, rej) => {
    const t = d.transaction(ST, mode);
    const out = fn(t.objectStore(ST));
    t.oncomplete = () => res(out?.result ?? out);
    t.onerror = () => rej(t.error);
  });
}

export const newUid = () =>
  (crypto.randomUUID ? crypto.randomUUID() : Date.now().toString(36) + Math.random().toString(36).slice(2, 14)).replace(/[^A-Za-z0-9_-]/g, '');

export async function allCards() {
  try { return await tx('readonly', s => s.getAll()); } catch { return []; }
}
export async function getCard(uid) {
  try { return (await tx('readonly', s => s.get(uid))) || null; } catch { return null; }
}
export async function hasCard(uid) {
  try { return !!(await tx('readonly', s => s.get(uid))); } catch { return false; }
}
export async function deleteCard(uid) {
  try { await tx('readwrite', s => s.delete(uid)); } catch {}
}
export async function clearCards() {
  try { await tx('readwrite', s => s.clear()); } catch {}
}
/** rec = {uid, name, ability, author, mine, blob} */
export async function saveCard(rec) {
  try {
    await tx('readwrite', s => s.put({ ...rec, savedAt: Date.now() }));
    const all = await allCards();
    if (all.length > MAX) {         // 넘치면 남이 만든 오래된 카드부터 정리
      const extra = all.filter(c => !c.mine).sort((a, b) => a.savedAt - b.savedAt).slice(0, all.length - MAX);
      for (const c of extra) await deleteCard(c.uid);
    }
    return true;
  } catch { return false; }
}

export function blobToDataURL(blob) {
  return new Promise((res, rej) => { const r = new FileReader(); r.onload = () => res(r.result); r.onerror = rej; r.readAsDataURL(blob); });
}
export async function dataURLToBlob(url) { return (await fetch(url)).blob(); }

// 브라우저가 저장 공간을 함부로 지우지 않도록 요청 (지원하는 경우만)
try { navigator.storage?.persist?.(); } catch {}
