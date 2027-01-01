// Runs in the page when the system ends the app (environment.rs). The page does what it does when its window is hidden:
// write the drafts that still wait (src/App.tsx). Transactions on one store go in order, so when one that starts after that
// is through, the drafts are written. After that they no longer need this app to reach the disk.
(async () => {
  let written = false;
  try {
    await new Promise(resolve => setTimeout(resolve, 50)); // a change of this moment first reaches the page
    document.dispatchEvent(new Event('visibilitychange'));
    const db = await new Promise((resolve, reject) => {
      const request = indexedDB.open('openaec-paint');
      request.onupgradeneeded = () => request.transaction.abort(); // the app had not made it yet, and this is not the place to
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
    await new Promise((resolve, reject) => {
      const last = db.transaction('drafts', 'readwrite');
      last.objectStore('drafts').count();
      last.oncomplete = resolve;
      last.onerror = last.onabort = () => reject(last.error);
    });
    written = true;
  } catch { /* nothing more to do: the app stops */ }
  await window.__TAURI_INTERNALS__.invoke('plugin:event|emit', { event: 'paint-drafts-written', payload: written });
})();
