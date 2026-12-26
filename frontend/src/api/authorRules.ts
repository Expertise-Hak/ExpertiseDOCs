import { dateError, emailError } from './validation';
import type { Form, FormDraft, Memo } from '../types';
import type { UploadKind } from './forms.interface';

export const AFFILIATION = 'АНОО ВО «Университет «Сириус», Российская Федерация, Краснодарский край, федеральная территория «Сириус»';
export const AFFILIATION_EN = 'Sirius University of Science and Technology, Sirius Federal Territory, Russia.';
export const materialTypes = [
  { code: 'article', name: 'Статья' }, { code: 'thesis', name: 'Тезисы' },
  { code: 'presentation', name: 'Презентационный материал' },
];

// Inactive codes remain readable on existing cards, but cannot be chosen for a new submission.
export const materialNames = new Map(materialTypes.map(t => [t.code,t.name]));
export function typeLabel(code: string | null) {
  return code ? materialNames.get(code) ?? code : '—';
}

export function draftOf(form?: Form): FormDraft {
  return {
    type: form?.type ?? '', title: form?.title ?? '', field: form?.field_name ?? '',
    language: form?.language ?? 'ru', editor: form?.editor ?? '',
    publication_place: form?.publication_place ?? '', publication_date: form?.publication_date ?? '',
    first_disclosure_date: form?.first_disclosure_date ?? '',
    print_sheets: String(form?.print_sheets ?? ''), coauthors: form?.coauthors ?? [],
    author_organization: form?.author_organization ?? AFFILIATION,
    contact: form?.contact ?? '', student: form?.student ?? false,
    supervisor: form?.supervisor ?? '', russian_title: form?.russian_title ?? '',
    original_id: form?.original_id, changes: form?.changes ?? '',
  };
}

export function editable(f: Form) {
  return f.status === 'draft' || f.status === 'rejected';
}

export function approved(f: Form) {
  const c = f.conclusion;
  return (f.status === 'approved' || f.status === 'archived') && c?.status === 'confirmed'
    && !!c.confirmed_by && !!c.confirmed_at && !!c.version && !!c.content;
}

export function currentCertificate(f: Form) {
  const latest = f.certificates?.[f.certificates.length - 1];
  return latest?.valid ? latest : undefined;
}

export function allStudents(d: FormDraft) {
  return d.student && d.coauthors.every(c => c.student);
}

export function initials(name: string) {
  const [last, ...names] = name.trim().split(/\s+/);
  return [last, ...names.map(n => n[0] + '.')].join(' ');
}

// Same demo convention as working_days_between: exclude today, include target.
export function workingDays(target: string, today = new Date()) {
  const start = Date.UTC(today.getFullYear(), today.getMonth(), today.getDate());
  const count = Math.max(0, (Date.parse(target + 'T00:00:00Z') - start) / 86400000);
  if (!Number.isFinite(count)) return 0;
  let days = Math.floor(count / 7) * 5;
  for (let i = 1; i <= count % 7; i++) {
    if ((today.getDay() + i + 6) % 7 < 5) days++;
  }
  return days;
}

export function earliestDisclosure(today = new Date()) {
  const day = new Date(Date.UTC(today.getFullYear(), today.getMonth(), today.getDate()));
  for (let left = 15; left;) {
    day.setUTCDate(day.getUTCDate() + 1);
    if (day.getUTCDay() % 6 !== 0) left--;
  }
  return day.toISOString().slice(0, 10);
}

export function disclosureError(d: FormDraft) {
  return dateError(d.first_disclosure_date, false) ||
    (!dateError(d.publication_date) && d.first_disclosure_date > d.publication_date
      ? 'Первое раскрытие не может быть позже публикации' : '');
}

export function draftError(d: FormDraft) {
  return dateError(d.publication_date, false) || disclosureError(d) ||
    (d.contact && emailError(d.contact, !d.student));
}

export function authorIssues(d: FormDraft, submitted = false) {
  const issues: Record<string,string> = {};
  if (!d.type || (!submitted && !materialTypes.some(m => m.code === d.type))) issues.type = 'Выберите вид материала';
  if (!d.title.trim()) issues.title = 'Укажите название материала';
  if (!d.field.trim()) issues.field = 'Выберите направление';
  if (!d.publication_place.trim()) issues.publication_place = 'Укажите место публикации';
  if (!/^\d{1,6}(\.\d{1,2})?$/.test(d.print_sheets) || Number(d.print_sheets) <= 0)
    issues.print_sheets = 'Укажите положительное число печатных листов, до двух знаков после запятой';
  if (!d.language.trim()) issues.language = 'Укажите язык';
  if (d.language !== 'ru' && !d.russian_title.trim()) issues.russian_title = 'Укажите перевод названия на русский язык';
  d.coauthors.forEach((c,i) => {
    if (!c.full_name.trim().includes(' ')) issues['name'+i] = 'Укажите фамилию и имя соавтора';
    if (!c.organization.trim()) issues['org'+i] = 'Укажите организацию соавтора';
  });
  if (allStudents(d) && !d.supervisor.trim().includes(' ')) issues.supervisor = 'Укажите ФИО научного руководителя';
  if (d.original_id && !d.changes.trim()) issues.changes = 'Опишите существенные изменения материала';
  return issues;
}

export function detailsError(d: FormDraft, submitted = false) {
  return Object.values(authorIssues(d, submitted))[0] || dateError(d.publication_date) || draftError(d) || emailError(d.contact, !d.student);
}

function packageIssues(f: Form) {
  const issues: string[] = [];
  if (!f.files.some(x => x.type === 'material')) issues.push('Загрузите материал для экспертизы (Word DOCX, ODT, PDF или RTF)');
  if (f.language !== 'ru' && !f.files.some(x => x.type === 'abstract')) issues.push('Приложите русский реферат');
  const cert = currentCertificate(f);
  if (!cert) issues.push('Сформируйте актуальную авторскую справку');
  else if (!cert.signed_at) issues.push('Подпишите справку и зафиксируйте подписание');
  if (!cert?.scan) issues.push('Загрузите скан подписанной справки');
  return issues;
}

export function packageError(f: Form) {
  return packageIssues(f)[0] || '';
}

export function submissionIssues(f: Form) {
  const d = draftOf(f);
  const issues = [...Object.values(authorIssues(d)), dateError(d.publication_date), draftError(d),
    emailError(d.contact, !d.student), ...packageIssues(f)];
  if (workingDays(d.first_disclosure_date || d.publication_date) < 15)
    issues.push('До первого раскрытия должно оставаться не менее 15 рабочих дней');
  return [...new Set(issues.filter(Boolean))];
}

export function submissionError(f: Form) {
  return submissionIssues(f)[0] || '';
}

export const memoStages: Record<Memo['stage'], string> = {
  waiting: 'Ожидается служебная записка', returned: 'Возвращена на доработку',
  po: 'На согласовании в ПО', feu: 'На согласовании в ФЭУ',
  cispt: 'Ожидается получение в ЦИСПТ', approved: 'Согласована и получена ЦИСПТ',
};

export function memoError(previous: Memo, next: Memo) {
  const stages = ['po', 'feu', 'cispt', 'approved'];
  const index = stages.indexOf(previous.stage);
  if (index === 3 || !(next.stage === stages[index + 1] || (index >= 0 && next.stage === 'returned')))
    return 'Недопустимый этап согласования';
  if (!next.reference?.trim() || (index >= 0 && next.reference !== previous.reference))
    return 'Укажите номер или ссылку на СЗ до начала согласования';
  if (next.stage === 'returned' && !next.comment?.trim()) return 'Укажите причину возврата';
  return '';
}

export async function checkFile(file: File, kind: UploadKind | 'research' | 'theses') {
  if (!file.size || file.size > 30 * 1024 * 1024) throw Error('Нужен непустой файл до 30 МБ');
  const ext = /^.+\.([^.]+)$/.exec(file.name.toLowerCase())?.[1];
  if (kind === 'theses' && ext !== 'doc' && ext !== 'docx' && ext !== 'pdf')
    throw Error('Выберите DOC, DOCX или PDF');
  // FastAPI checks extension and content, not the browser-provided MIME.
  const data = new Uint8Array(await file.slice(0, ext === 'docx' || ext === 'odt' ? file.size : 8).arrayBuffer());
  const starts = (...bytes: number[]) => bytes.every((b, i) => data[i] === b);
  if (kind === 'material') {
    if (ext === 'pdf' && starts(37,80,68,70,45)) return;
    if (ext === 'rtf' && starts(123,92,114,116,102)) return;
    if (ext !== 'docx' && ext !== 'odt') throw Error('Выберите DOCX, ODT, PDF или RTF');
  }
  if (kind === 'material' || ((kind === 'research' || kind === 'theses') && (ext === 'doc' || ext === 'docx'))) {
    if (ext === 'doc' && starts(208,207,17,224,161,177,26,225)) return;
    if ((ext === 'docx' || ext === 'odt') && starts(80,75,3,4)) {
      // Inspect ZIP central directory names without decompressing the document.
      const view = new DataView(data.buffer);
      for (let end = data.length - 22; end >= Math.max(0, data.length - 65557); end--) {
        if (view.getUint32(end, true) !== 0x06054b50) continue;
        const names = new Set<string>();
        let pos = view.getUint32(end + 16, true);
        while (pos + 46 <= end && view.getUint32(pos, true) === 0x02014b50) {
          const length = view.getUint16(pos + 28, true);
          names.add(new TextDecoder().decode(data.subarray(pos + 46, pos + 46 + length)));
          pos += 46 + length + view.getUint16(pos + 30, true) + view.getUint16(pos + 32, true);
        }
        if (ext === 'docx' && names.has('word/document.xml') && names.has('[Content_Types].xml')) return;
        if (ext === 'odt' && names.has('content.xml') && names.has('mimetype')) return;
        break;
      }
    }
    throw Error(ext === 'odt' ? 'Проверьте содержимое файла OpenDocument (ODT)' : 'Проверьте содержимое файла Word');
  }
  if (ext === 'pdf' && starts(37,80,68,70,45)) return;
  if (ext === 'png' && starts(137,80,78,71,13,10,26,10)) return;
  if ((ext === 'jpg' || ext === 'jpeg') && starts(255,216,255)) return;
  throw Error('Проверьте содержимое файла PDF, PNG или JPEG');
}
