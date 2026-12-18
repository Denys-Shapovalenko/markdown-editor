const databaseName = 'markdown-editor.snapshots.v1';
let opening;
function database() {
  return opening ??= new Promise((resolve, reject) => {
    const request = indexedDB.open(databaseName, 1);
    request.onupgradeneeded = () => { request.result.createObjectStore('metadata', { keyPath: 'id' }); request.result.createObjectStore('content', { keyPath: 'id' }); };
    request.onsuccess = () => resolve(request.result); request.onerror = () => { opening = null; reject(request.error); };
    request.onblocked = () => { opening = null; reject(new Error('Snapshot storage is blocked')); };
  });
}
async function read(store, key) {
  const db = await database();
  return new Promise((resolve, reject) => { const tx = db.transaction(store); const request = key == null ? tx.objectStore(store).getAll() : tx.objectStore(store).get(key); tx.oncomplete = () => resolve(request.result); tx.onabort = tx.onerror = () => reject(tx.error ?? request.error); });
}
export async function listSnapshots(key = null) { return (await read('metadata')).filter(item => key == null || item.key === key).sort((a, b) => b.created - a.created); }
export async function snapshotContent(id) { return read('content', id); }
export async function removeSnapshot(id) {
  const db = await database(); return new Promise((resolve, reject) => { const tx = db.transaction(['metadata', 'content'], 'readwrite'); tx.objectStore('metadata').delete(id); tx.objectStore('content').delete(id); tx.oncomplete = resolve; tx.onabort = tx.onerror = () => reject(tx.error); });
}
export async function saveSnapshot(key, name, markdown, profile, label = '') {
  const bytes = new TextEncoder().encode(markdown).length; if (bytes > 5 * 1024 * 1024) throw new Error('Snapshot exceeds the document limit');
  const metadata = { id: crypto.randomUUID(), key, name, label: label.slice(0, 100), created: Date.now(), bytes };
  const db = await database();
  await new Promise((resolve, reject) => {
    const tx = db.transaction(['metadata', 'content'], 'readwrite');
    const request = tx.objectStore('metadata').getAll();
    request.onsuccess = () => {
      try {
      const existing = request.result.sort((a, b) => b.created - a.created);
      metadata.created = Math.max(metadata.created, (existing[0]?.created ?? 0) + 1);
      let total = bytes, count = 1;
      for (const item of existing) {
        const same = item.key === key;
        if ((same && count >= 20) || total + item.bytes > 80 * 1024 * 1024) { tx.objectStore('metadata').delete(item.id); tx.objectStore('content').delete(item.id); }
        else { total += item.bytes; if (same) count++; }
      }
      tx.objectStore('metadata').put(metadata); tx.objectStore('content').put({ id: metadata.id, markdown, profile });
      } catch (error) { tx.abort(); reject(error); }
    };
    tx.oncomplete = resolve; tx.onabort = tx.onerror = () => reject(tx.error);
  });
  return metadata;
}
