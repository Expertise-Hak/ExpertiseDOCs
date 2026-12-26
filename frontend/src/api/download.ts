import type { FileType } from '../types';

export const fileLabels: Record<FileType, string> = {
  material: 'Материал', abstract: 'Реферат', research: 'Дополнительный материал',
  certificate: 'Авторская справка', certificate_scan: 'Скан справки', theses: 'Тезисы',
};

export function fileSize(bytes?: number) {
  if (bytes == null) return '';
  return ' · ' + (bytes < 1024 ? bytes + ' Б' :
    bytes < 1024 ** 2 ? Math.ceil(bytes / 1024) + ' КБ' :
    (bytes / 1024 ** 2).toLocaleString('ru', { maximumFractionDigits: 2 }) + ' МБ');
}

function responseName(header: string) {
  const encoded = /(?:^|;)\s*filename\*\s*=\s*UTF-8'[^']*'([^;]+)/i.exec(header);
  const plain = /(?:^|;)\s*filename\s*=\s*(?:"([^"]+)"|([^;]+))/i.exec(header);
  let name = plain?.[1] || plain?.[2] || '';
  if (encoded) {
    try { name = decodeURIComponent(encoded[1]); } catch { /* use filename fallback */ }
  }
  return name.split(/[/\\]/).pop()?.replace(/[\x00-\x1f\x7f]/g, '').trim();
}

export async function readDocument(response: Response): Promise<Blob> {
  const invalid = 'Сервер не вернул документ. Повторите скачивание.';
  if (response.status !== 200 || /html|json|[+/]xml\b/i.test(response.headers.get('Content-Type') || ''))
    throw Error(invalid);
  const blob = await response.blob().catch(() => { throw Error('Загрузка документа прервана. Попробуйте ещё раз.'); });
  if (!blob.size || /^[<{\[]/.test((await blob.slice(0, 256).text()).trimStart())) throw Error(invalid);
  const name = responseName(response.headers.get('Content-Disposition') || '');
  return name ? new File([blob], name, { type: blob.type }) : blob;
}

export function downloadBlob(blob: Blob, filename: string) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = blob instanceof File && blob.name ? blob.name : filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
