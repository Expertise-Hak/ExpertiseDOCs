interface PdfDraft {
  pdf: Blob;
  version: number;
  saved_at: string;
}

function openDrafts(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open('expertise-annotation-demo', 1);
    request.onupgradeneeded = () => request.result.createObjectStore('pdf-drafts');
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(new Error('Хранилище черновиков браузера недоступно.'));
  });
}

export async function readPdfDrafts(key: string): Promise<PdfDraft[]> {
  const db = await openDrafts();
  try {
    return await new Promise((resolve, reject) => {
      const request = db.transaction('pdf-drafts').objectStore('pdf-drafts').get(key);
      request.onsuccess = () => resolve(request.result ?? []);
      request.onerror = () => reject(new Error('Не удалось прочитать черновик.'));
    });
  } finally {
    db.close();
  }
}

export async function savePdfDraft(key: string, pdf: Blob, expectedVersion: number): Promise<number> {
  const db = await openDrafts();
  const version = expectedVersion + 1;
  try {
    await new Promise<void>((resolve, reject) => {
      const transaction = db.transaction('pdf-drafts', 'readwrite');
      const drafts = transaction.objectStore('pdf-drafts');
      const current = drafts.get(key);
      let stale = false;
      current.onsuccess = () => {
        const rows: PdfDraft[] = current.result ?? [];
        stale = (rows[0]?.version ?? 0) !== expectedVersion;
        if (stale) transaction.abort();
        else drafts.put([{ pdf, version, saved_at: new Date().toISOString() }, ...rows.slice(0, 1)], key);
      };
      transaction.oncomplete = () => resolve();
      transaction.onabort = () => reject(new Error(stale
        ? 'Черновик изменён в другой вкладке. Скачайте свою копию перед повторным открытием редактора.'
        : 'Не удалось сохранить черновик в браузере.'));
    });
    return version;
  } finally {
    db.close();
  }
}
