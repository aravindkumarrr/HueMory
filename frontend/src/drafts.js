async function draftStorage(mode, operation) {
  const db = await new Promise((resolve, reject) => {
    const open = window.indexedDB.open('huemory-editor', 1);
    open.onupgradeneeded = () => open.result.createObjectStore('drafts');
    open.onsuccess = () => resolve(open.result);
    open.onerror = () => reject(open.error);
  });
  try {
    return await new Promise((resolve, reject) => {
      const transaction = db.transaction('drafts', mode);
      const request = operation(transaction.objectStore('drafts'));
      transaction.oncomplete = () => resolve(request.result);
      transaction.onerror = () => reject(transaction.error);
      transaction.onabort = () => reject(transaction.error);
    });
  } finally {
    db.close();
  }
}

export const readDraft = key => draftStorage('readonly', store => store.get(key));
export const writeDraft = (key, draft) => draftStorage('readwrite', store => store.put(draft, key));
export const clearDraft = key => draftStorage('readwrite', store => store.delete(key));
