import { ApiError, apiRequest } from './client';
import { readDocument } from './download';
import type { Form, FormFile } from '../types';

export type DocumentKind = 'material' | 'abstract' | 'research' | 'theses';

// A retry after a confirmed upload must never repeat the multipart request.
export class PendingAttachment extends Error {
  constructor(message: string, public action: string, public retry: () => Promise<Form>) {
    super(message);
  }
}

const errors: Record<number, string> = {
  400: 'Проверьте имя файла и формат запроса.',
  403: 'Нет доступа к документу.',
  404: 'Файл или связанная запись не найдены.',
  413: 'Размер файла превышает допустимый предел.',
  415: 'Для этого документа выбран неподдерживаемый формат.',
  422: 'Проверьте формат, содержимое и параметры файла.',
  502: 'Ошибка файлового хранилища. Повторите попытку позже.',
  503: 'Файловый сервис временно недоступен. Повторите попытку позже.',
};

export async function fileRequest<T>(path: string, options: RequestInit, status = 200) {
  try {
    return await apiRequest<T>(path, { ...options, redirect: 'error', cache: 'no-store' }, status);
  } catch (e) {
    if (e instanceof ApiError && errors[e.status]) throw new ApiError(e.status, 'FILE_ERROR', errors[e.status]);
    throw e;
  }
}

function multipart(file: File) {
  if (!file.name || !file.size) throw Error('Выберите непустой файл с именем.');
  const body = new FormData();
  body.append('file', file);
  return body;
}

export function validFileId(id: number) {
  return Number.isSafeInteger(id) && id > 0;
}

export async function uploadDocument(file: File, type: Exclude<DocumentKind, 'material'>) {
  const stored = await fileRequest<FormFile>('/files?type=' + type, { method: 'POST', body: multipart(file) }, 201);
  if (!validFileId(stored.id) || !stored.name || stored.type !== type || stored.size !== file.size)
    throw Error('Сервер не подтвердил данные загруженного файла. Вложение не изменено.');
  return stored;
}

export async function uploadScan(id: number, versionId: number, file: File) {
  const result = await fileRequest<{ id: number; form_id: number; scan_file_id: number }>(
    '/forms/' + id + '/certificate/' + versionId + '/scan', { method: 'POST', body: multipart(file) });
  if (result.form_id !== id || result.id !== versionId || !validFileId(result.scan_file_id))
    throw Error('Сервер не подтвердил скан. Обновите заявку перед повторной попыткой.');
  return result.scan_file_id;
}

export async function downloadDocument(id: number, preview = false) {
  if (!validFileId(id)) throw Error('Некорректный номер файла');
  return fileRequest<Blob>('/files/' + id + (preview ? '?preview=true' : ''), {
    headers: { Accept: 'application/octet-stream' },
  });
}

export function previewPreparedMaterial(_formId: number, fileId: number) {
  return apiRequest<Blob>(`/files/${fileId}/prepared`, {
    headers: { Accept: 'application/octet-stream' }, cache: 'no-store',
  });
}

// Separate owner-scoped storage. Its UUIDs cannot be used in FormDraft.file_ids.
export interface S3Metadata {
  id: string;
  filename: string;
  content_type: string;
  size_bytes: number;
}

const uuid4 = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
function objectPath(id: string) {
  if (!uuid4.test(id)) throw Error('Некорректный идентификатор файла S3');
  return '/files/s3/' + id;
}

async function writeObject(file: File, id?: string) {
  const create = id === undefined;
  const item = await fileRequest<S3Metadata>(create ? '/files/s3' : objectPath(id),
    { method: create ? 'POST' : 'PUT', body: multipart(file) }, create ? 201 : 200);
  if (!uuid4.test(item.id) || (!create && item.id !== id) || typeof item.filename !== 'string' ||
      !item.filename || typeof item.content_type !== 'string' || item.size_bytes !== file.size)
    throw Error('Хранилище не подтвердило данные файла.');
  return item;
}

export const s3Files = {
  upload: (file: File) => writeObject(file),
  replace: (id: string, file: File) => writeObject(file, id),
  async remove(id: string) {
    const deleted = await fileRequest<{ id: string }>(objectPath(id), { method: 'DELETE' });
    if (deleted.id !== id) throw Error('Удаление файла не подтверждено.');
    return deleted;
  },
  async download(id: string): Promise<Blob> {
    for (let attempt = 0; attempt < 2; attempt++) {
      const { url } = await fileRequest<{ url: string }>(objectPath(id), { method: 'GET' });
      if (typeof url !== 'string' || !URL.canParse(url) || new URL(url).protocol !== 'https:')
        throw Error('Сервер не предоставил защищённую ссылку.');
      // The signed URL is used verbatim, outside the application JWT client.
      const response = await fetch(url, {
        credentials: 'omit', referrerPolicy: 'no-referrer', redirect: 'error', cache: 'no-store',
      }).catch(() => { throw Error('Не удалось получить документ из хранилища. Проверьте соединение и доступ.'); });
      if (response.status === 401 || response.status === 403) continue;
      if (!response.ok) throw Error(errors[response.status] || 'Не удалось скачать файл из хранилища.');
      return readDocument(response);
    }
    throw Error('Ссылка истекла или доступ к файлу запрещён.');
  },
};
