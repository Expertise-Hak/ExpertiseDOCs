import { project, seedDirectory } from './directory';
import type { Directory } from './admin.interface';
import type { ReviewDraft } from './expert.interface';
import type { Form } from '../types';
import { addSecretaryExamples } from './secretarySeed';
import { initialForms } from './mock';

export interface State {
  directory: Directory;
  forms: Form[];
  reviewDrafts?: ReviewDraft[];
  nextFile: number;
  audit: { actor: number; action: string; at: string; form?: number; object?: string;
    notification?: { externalIndex: number; stage: 'waiting' };
    approval?: { version: number; submission: number; round: number; number: string; result: string }; }[];
}

let opening: Promise<IDBDatabase> | undefined;
function database() {
  if (!opening) {
    opening = new Promise<IDBDatabase>((resolve, reject) => {
      const request = indexedDB.open('expertise-sirius-demo', 2);
      request.onupgradeneeded = event => {
        if (event.oldVersion === 0) {
          request.result.createObjectStore('files');
          const forms = initialForms();
          addSecretaryExamples(forms);
          request.result.createObjectStore('data').put({ forms, nextFile: 1, audit: [] }, 'state');
        } else {
          const data = request.transaction!.objectStore('data');
          const existing = data.get('state');
          existing.onsuccess = () => {
            const state: State = existing.result;
            addSecretaryExamples(state.forms);
            data.put(state, 'state');
          };
        }
      };
      request.onblocked = () => reject(Error('Закройте старые вкладки демо и обновите страницу'));
      request.onsuccess = () => {
        const db = request.result;
        db.onversionchange = () => { db.close(); opening = undefined; };
        resolve(db);
      };
      request.onerror = () => reject(Error('Не удалось открыть хранилище демо. Проверьте настройки браузера.'));
    });
    opening.catch(() => { opening = undefined; });
  }
  return opening;
}

// Keep validation, snapshots, blobs and events in one transaction. No async work inside change.
export async function store<T>(write: boolean, change: (state: State, files: IDBObjectStore) => T): Promise<T> {
  const db = await database();
  return new Promise<T>((resolve, reject) => {
    const tx = db.transaction(['data', 'files'], write ? 'readwrite' : 'readonly');
    const data = tx.objectStore('data');
    const request = data.get('state');
    let result: T;
    tx.oncomplete = () => resolve(result);
    tx.onabort = () => reject(Error('Ошибка хранилища. Проверьте доступное место и повторите попытку.'));
    request.onsuccess = () => {
      try {
        const state: State = request.result;
        if (!state.directory) {
          state.directory = seedDirectory();
          for (const event of state.audit) {
            if (event.action !== 'Вход') continue;
            const account = state.directory.accounts.find(u => u.id === event.actor);
            if (account) account.lastLogin = event.at;
          }
        }
        project(state.directory);
        result = change(state, tx.objectStore('files'));
        if (write) data.put(request.result, 'state');
      } catch (error) {
        reject(error);
        tx.abort();
      }
    };
  });
}
