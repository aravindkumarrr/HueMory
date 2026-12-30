async function queueOperation(mode, task) {
  const db = await new Promise((resolve, reject) => {
    const request = indexedDB.open('huemory-pending', 1);
    request.onupgradeneeded = () => request.result.createObjectStore('photos', { keyPath: 'id' });
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
  try {
    return await new Promise((resolve, reject) => {
      const transaction = db.transaction('photos', mode);
      const request = task(transaction.objectStore('photos'));
      transaction.oncomplete = () => resolve(request.result);
      transaction.onabort = () => reject(transaction.error);
    });
  } finally { db.close(); }
}

export async function getPending(owner) {
  return (await queueOperation('readonly', store => store.getAll())).filter(item => item.owner === owner);
}
export const queuePhoto = (owner, item) => queueOperation('readwrite', store => store.put({ ...item, owner }));
export const removePending = id => queueOperation('readwrite', store => store.delete(id));

