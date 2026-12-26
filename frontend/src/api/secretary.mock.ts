import { templates } from './directory';
import { dateError, emailError } from './validation';
import type { Form, User } from '../types';
import type { CheckInput, Command, SecretaryApi } from './secretary.interface';
import { currentCertificate, draftOf, checkFile, memoError, memoStages, workingDays } from './authorRules';
import { mockUser } from './auth';
import { ApiError } from './client';
import { MOCK_FIELDS } from './mock';
import { store } from './mockStore';
import { demoLimits, acceptanceError, checks, expertName, last, opinions, reasons, registered,
  previousOpinions, registryCsv, routeFor, teamError } from './secretaryRules';

const secretary = () => mockUser('IECC_secretary');
function visible(f: Form) {
  return !!f.submitted_at && !['draft', 'withdrawn'].includes(f.status) &&
    (f.status !== 'rejected' || !!last(f.versions));
}

function record(forms: Form[], id: number) {
  const f = forms.find(row => row.id === id && visible(row));
  if (!f) throw new ApiError(403, 'FORBIDDEN', 'Нет доступа к этой заявке');
  return f;
}

function view(f: Form): Form {
  // The author edits the live form after a return. Expose only the submitted snapshot.
  if (f.status === 'rejected') {
    const snapshot = last(f.versions)!;
    const returnedAt = f.returns?.[0]?.created_at ?? snapshot.submitted_at;
    const { field, ...data } = snapshot.data;
    const cert = f.certificates?.find(item => item.version === snapshot.certificate_version);
    f = { ...f, ...data, field_name: field, field_id: MOCK_FIELDS.find(x => x.name === field)?.id ?? null,
      files: snapshot.files, updated_at: returnedAt, certificates: cert ? [{ ...cert, valid: true }] : [],
      history: f.history?.filter(h => Date.parse(h.created_at) <= Date.parse(returnedAt)) };
  }
  const date = f.first_disclosure_date || f.publication_date;
  const team = last(f.office?.teams);
  const repeat = team && ['submitted','values_check'].includes(f.status) ? {
    members: team.members.map(id => ({ id, name: expertName(id), chair: team.chair === id })),
    submission_version: last(f.office?.opinions)?.version ?? null, chair_id: team.chair,
    issue: teamError(f, team, true) || null,
  } : null;
  return { ...f, repeat_group: repeat, previous_opinions: previousOpinions(f),
    is_critical: !!date && workingDays(date) <= 15 };
}

function allowed(f: Form, ...statuses: Form['status'][]) {
  if (!statuses.includes(f.status)) throw Error('Действие недоступно в текущем статусе');
}

function registrationText(f: Form, cmd: Extract<Command, {kind:'register'}>) {
  allowed(f, 'collected');
  const summary = opinions(f);
  if (!summary.ready) throw Error('Мнения неполны или остались нерешённые разногласия');
  if (!cmd.text.trim() || !cmd.number.trim() || cmd.number.length > 50 ||
    dateError(cmd.date))
    throw Error('Проверьте номер, дату регистрации и текст заключения');
  const heading = f.office?.route && templates[f.office.route];
  if (f.office?.route && !heading) throw Error('Шаблон ЭЗ деактивирован. Обратитесь к администратору.');
  if (cmd.heading !== undefined && cmd.heading !== heading) throw Error('Шаблон изменился. Обновите карточку.');
  return [heading ?? 'Экспертное заключение', cmd.text.trim(), 'Подписанные мнения по версии ' + f.version,
    ...summary.rows.map(r => expertName(r.expert) + ' • ' + r.decision + ' • ' + r.text + ' • ' + r.signed)].join('\n');
}

async function prepare(f: Form, cmd: Command) {
  if (cmd.kind === 'result') {
    allowed(f, 'external');
    if (!cmd.file || !cmd.text.trim()) throw Error('Требуются документ и содержание ответа');
    await checkFile(cmd.file, /\.docx?$/i.test(cmd.file.name) ? 'material' : 'abstract');
  }
  if (cmd.kind !== 'register') return;
  const content = registrationText(f, cmd);
  const started = performance.now();
  const { generateConclusionDOCX, generateConclusionPDFAsync } = await import('./certificate');
  const version = Math.max(f.conclusion?.version ?? 0, last(f.office?.editions)?.version ?? 0) + 1;
  const data = { form_id: f.id, title: f.title ?? '', field: f.field_name ?? '', version, content,
    registration: '№' + cmd.number.trim() + ' от ' + cmd.date, confirmed_at: '', confirmed_by: '' };
  const [pdf, docx] = await Promise.all([generateConclusionPDFAsync(data), generateConclusionDOCX(data)]);
  return { version, content, pdf, docx, generationMs: Math.round(performance.now() - started) };
}

interface Mutation {
  user: User;
  now: string;
  attach: (blob: Blob) => number;
  prepared: Awaited<ReturnType<typeof prepare>>;
  forms: Form[];
}

// The transaction sees the latest revision, even if document generation took time.
function apply(f: Form, cmd: Command, { user, now, attach, prepared, forms }: Mutation): string {
  const o = f.office ??= {};
  const name = user.full_name ?? user.email;
  const external = last(o.external);
  function recordInspection(input: CheckInput) {
    if (!input?.marks || typeof input.originals !== 'boolean' || typeof input.note !== 'string')
      throw Error('Не удалось сохранить проверку. Проверьте отметки и замечание.');
    const marks = Object.fromEntries(checks(f).map(([key]) => [key, input.marks[key] === true]));
    (o.checks ??= []).push({ version: f.version!, marks, originals: input.originals,
      note: input.note.trim(), at: now, by: user.id });
  }
  switch (cmd.kind) {
    case 'check': {
      allowed(f, 'submitted', 'values_check');
      recordInspection(cmd);
      return 'Сохранена проверка комплекта v' + f.version;
    }
    case 'accept': {
      allowed(f, 'submitted', 'values_check');
      if (cmd.inspection !== undefined) recordInspection(cmd.inspection);
      const issue = acceptanceError(f);
      if (issue) throw Error(issue);
      o.accepted = { at: now, number: f.id, submitted: f.submitted_at! };
      const previous = last(o.teams);
      if (previous) {
        const conflict = teamError(f, previous, true);
        if (conflict) throw Error(conflict);
        if (routeFor(f.field_name ?? '') !== o.route) throw Error('Проверьте маршрут комиссии');
        (o.teams ??= []).push({ ...previous, at: now });
        o.round = (o.round ?? 1) + 1;
        f.status = 'under_review';
        return 'Повторная экспертиза той же комиссией • версия ' + f.version;
      }
      f.status = 'accepted';
      return 'Принята заявка №' + f.id + ' • версия ' + f.version;
    }
    case 'return': {
      allowed(f, 'submitted', 'values_check', 'accepted', 'collected');
      if (f.status !== 'collected' && !reasons.includes(cmd.reason)) throw Error('Выберите причину возврата');
      const reason = [cmd.reason.trim(), cmd.note.trim()].filter(Boolean).join(' — ');
      if (cmd.reason.trim().length < 3 || reason.length > 4000) throw Error('Укажите причину от 3 до 4000 символов');
      if (f.status === 'collected' && !opinions(f).complete) throw Error('Дождитесь всех мнений');
      delete o.accepted;
      if (!last(f.versions) && f.submitted_at) {
        f.versions = [{ version: f.version!, submitted_at: f.submitted_at, data: draftOf(f),
          files: structuredClone(f.files), certificate_version: currentCertificate(f)?.version }];
      }
      (f.returns ??= []).unshift({ reason, created_at: now });
      f.status = 'rejected';
      return 'Возвращена на доработку • версия ' + f.version;
    }
    case 'route': {
      allowed(f, 'accepted');
      const field = MOCK_FIELDS.find(item => item.id === cmd.fieldId);
      if (!field) throw Error('Выберите направление из справочника');
      if (o.route && field.id === f.field_id && field.name === f.field_name) throw Error('Маршрут уже сохранён');
      f.field_id = field.id;
      f.field_name = field.name;
      o.route = routeFor(field.name);
      return 'Направление «' + field.name + '» • маршрут ' + o.route;
    }
    case 'team': {
      allowed(f, 'accepted', 'under_review', 'collected');
      const previous = last(o.teams);
      if (!o.route) throw Error('Сначала подтвердите маршрут');
      if (!previous) {
        const field = MOCK_FIELDS.find(item => item.id === f.field_id);
        if (!field || field.name !== f.field_name || routeFor(field.name) !== o.route)
          throw Error('Направление изменилось. Обновите карточку и подтвердите маршрут заново.');
      }
      const { minimum, quorum } = previous ?? cmd.limits;
      const team = { members: [...cmd.members], chair: cmd.chair, minimum, quorum, at: now };
      const issue = teamError(f, team);
      if (issue) throw Error(issue);
      if (previous && (opinions(f).external || opinions(f).missing)) throw Error('Сначала обработайте замечания комиссии');
      const defaults = demoLimits[o.route];
      if (!previous && (minimum !== defaults.minimum || quorum !== defaults.quorum))
        throw Error('Настройки маршрута изменились. Обновите карточку.');
      (o.teams ??= []).push(team);
      f.status = opinions(f).ready ? 'collected' : 'under_review';
      return previous ? 'Изменён состав комиссии' : 'Назначена комиссия • на экспертизе';
    }
    case 'external': {
      allowed(f, 'under_review', 'collected', 'awaiting_approvement');
      if (!opinions(f).external) throw Error('Нет разногласий или мнения Д');
      if (!cmd.notified || !cmd.reason.trim() || emailError(cmd.recipient))
        throw Error('Нужны основание, адресат и отметка об уведомлении');
      (o.external ??= []).push({ reason: cmd.reason.trim(), recipient: cmd.recipient.trim(), notified: now });
      if (f.status === 'awaiting_approvement' && f.conclusion) f.conclusion.status = 'rejected';
      f.status = 'external';
      f.memo = { stage: 'waiting' };
      return 'Дополнительная экспертиза • уведомление ЦИСПТ отмечено в демо, ожидается СЗ';
    }
    case 'memo': {
      allowed(f, 'external');
      if (!f.memo || !external || external.sent) throw Error('Нельзя изменить СЗ');
      const issue = memoError(f.memo, cmd.memo);
      if (issue) throw Error(issue);
      f.memo = cmd.memo;
      return 'СЗ • ' + memoStages[cmd.memo.stage];
    }
    case 'send': {
      allowed(f, 'external');
      if (!external || external.sent || f.memo?.stage !== 'approved' || !f.memo.reference)
        throw Error('Отправка возможна один раз после получения согласованной СЗ');
      Object.assign(external, { sent: now, sender: name, reference: f.memo.reference });
      return 'Внешняя отправка зафиксирована вручную • демо';
    }
    case 'clarify': {
      allowed(f, 'external');
      if (!external?.sent || !cmd.note.trim()) throw Error('Укажите, что требуется уточнить после отправки');
      external.clarification = cmd.note.trim();
      return 'Внешний ответ требует уточнения';
    }
    case 'result': {
      allowed(f, 'external');
      if (!external?.sent || external.result) throw Error('Нет ожидаемой внешней отправки');
      external.result = { file: attach(cmd.file), name: cmd.file.name, text: cmd.text.trim(), version: f.version!, at: now };
      o.round = (o.round ?? 1) + 1;
      f.status = 'under_review';
      return 'Получен внешний ответ • комиссия уведомлена в демо, требуется новое решение';
    }
    case 'register': {
      const content = registrationText(f, cmd);
      if (!prepared || content !== prepared.content) throw Error('Обновите документ');
      const number = cmd.number.trim();
      if (forms.some(item => [item.office?.registration?.number, ...(item.office?.editions ?? []).map(e => e.number)]
        .some(value => value?.toLowerCase() === number.toLowerCase()))) throw Error('Этот номер ЭЗ уже зарегистрирован');
      const { version, pdf, docx, generationMs } = prepared;
      (o.editions ??= []).push({ version, number, date: cmd.date, text: content,
        opinions: structuredClone(opinions(f).rows), pdf: attach(pdf), docx: attach(docx), generationMs });
      f.conclusion = { id: f.id, version, status: 'submitted', content, created_at: now };
      o.registration = { version, number, date: cmd.date, signatures: [] };
      f.status = 'awaiting_approvement';
      return 'Зарегистрировано ЭЗ №' + number + ' v' + version + ' • на подписании';
    }
    case 'archive': {
      allowed(f, 'approved');
      if (!registered(f) || o.archive) throw Error('Нужны утверждение, регистрация и подписи');
      const until = new Date(now);
      until.setUTCFullYear(until.getUTCFullYear() + 3);
      o.archive = { at: now, until: until.toISOString(), version: f.conclusion!.version };
      f.status = 'archived';
      return 'Утверждённое ЭЗ передано в архив';
    }
    case 'issue': {
      if (!registered(f) || o.issued || f.delivery) throw Error('Выдача недоступна или уже зафиксирована');
      if (cmd.method === 'failed') return 'Не удалось передать скан • выдача не подтверждена';
      if (cmd.method !== 'manual' && cmd.method !== 'scan') throw Error('Укажите способ выдачи');
      const method = cmd.method === 'manual' ? 'Ручная выдача' : 'Передача скана ответным письмом';
      o.issued = { at: now, by: name, version: f.conclusion!.version, method };
      f.delivery = method + ' • v' + o.issued.version + ' • ' + new Date(now).toLocaleString('ru') +
        ' • демо, реальное письмо не отправлялось.';
      return method + ' • зафиксировано в демо';
    }
    default: throw Error('Недопустимая операция');
  }
}

export const secretaryMock: SecretaryApi = {
  list() {
    return store(false, state => {
      secretary();
      return state.forms.filter(visible).map(view).sort((a,b) => b.updated_at.localeCompare(a.updated_at));
    });
  },
  get(id) {
    return store(false, state => {
      secretary();
      return view(record(state.forms, id));
    });
  },
  async execute(id, revision, cmd) {
    const user = secretary();
    // Only file validation and document generation require asynchronous preparation.
    const prepared = cmd.kind === 'register' || cmd.kind === 'result'
      ? await prepare(await secretaryMock.get(id), cmd) : undefined;
    return store(true, (state, files) => {
      if (secretary().id !== user.id) throw Error('Сессия изменена');
      const f = record(state.forms, id);
      if (!revision || f.revision !== revision) throw Error('Заявка уже изменена. Обновите карточку');
      const now = new Date().toISOString();
      if (f.status === 'rejected') throw Error('Ожидается повторная подача автора');
      const action = apply(f, cmd, { user, now, forms: state.forms, prepared, attach(blob) {
        const key = state.nextFile++;
        files.add(blob, key);
        return key;
      } });
      f.revision++;
      f.updated_at = now;
      const comment = cmd.kind === 'return' ? f.returns?.[0].reason :
        cmd.kind === 'memo' ? cmd.memo.comment : cmd.kind === 'external' ? cmd.reason.trim() : undefined;
      if (cmd.kind === 'accept' && cmd.inspection) {
        const saved = 'Сохранена проверка комплекта v' + f.version;
        (f.history ??= []).push({ actor_id: user.id, action: saved, created_at: now });
        state.audit.push({ actor: user.id, action: saved, at: now, form: id });
      }
      (f.history ??= []).push({ actor_id: user.id, action, comment, created_at: now });
      // The address and reason belong to the case. The audit references the original notice.
      const notification = cmd.kind === 'external'
        ? { externalIndex: f.office!.external!.length - 1, stage: 'waiting' as const }
        : undefined;
      state.audit.push({ actor: user.id, action, at: now, form: id, notification });
      return view(f);
    });
  },
  async download(id, fileId) {
    const req = await store(false, (state, files) => {
      secretary();
      const f = view(record(state.forms, id));
      const c = currentCertificate(f);
      if (!f.files.some(x => x.id === fileId) && ![c?.pdf, c?.docx, c?.scan?.id].includes(fileId)
        && ![f.conclusion?.approvedCopy?.pdf, f.conclusion?.approvedCopy?.docx].includes(fileId)
        && !f.office?.editions?.some(e => e.pdf === fileId || e.docx === fileId)
        && !f.office?.external?.some(e => e.result?.file === fileId))
        throw new ApiError(403, 'FORBIDDEN', 'Нет доступа к документу');
      return files.get(fileId);
    });
    if (!(req.result instanceof Blob)) throw Error('Документ недоступен');
    return req.result;
  },
  async exportRegistry() { return registryCsv(await secretaryMock.list()); },
};
