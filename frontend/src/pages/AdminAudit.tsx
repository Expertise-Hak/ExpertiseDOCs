import { useState } from 'react';
import { apiRequest } from '../api/client';
import { downloadBlob } from '../api/download';
import { useAdminRows } from './AdminControls';

const actions: Record<string, string> = {
  user_registered: 'Регистрация', login: 'Вход', user_created: 'Создание пользователя',
  user_role_changed: 'Изменение роли', user_status_changed: 'Изменение доступа',
  expert_created: 'Создание эксперта', expert_updated: 'Изменение эксперта',
  chair_authority_changed: 'Полномочия председателя', commission_settings_updated: 'Настройка комиссии',
  field_created: 'Новое направление', field_updated: 'Изменение направления',
  template_created: 'Новый шаблон', template_version_created: 'Новая версия шаблона',
  material_type_created: 'Новый вид материала', material_type_updated: 'Изменение вида материала',
  return_reason_created: 'Новая причина возврата', return_reason_updated: 'Изменение причины возврата',
  review_option_updated: 'Изменение формулировки', file_uploaded: 'Загрузка файла',
  submitted: 'Подача заявки', resubmitted: 'Повторная подача', returned: 'Возврат заявки',
  experts_assigned: 'Назначение комиссии', conclusion_registered: 'Регистрация заключения',
  conclusion_approve: 'Утверждение заключения',
};
const objects: Record<string, string> = {
  user: 'Пользователь', expert: 'Эксперт', field: 'Направление', form: 'Заявка', file: 'Файл',
  commission_route: 'Маршрут', document_template: 'Шаблон', material_type: 'Вид материала',
  return_reason: 'Причина возврата', review_option: 'Формулировка',
};
interface EventRow {
  id: number; actor_id: number | null; actor_name: string | null; actor_email: string | null;
  created_at: string; action: string; object_type: string | null; object_id: string | null;
  ip_address: string | null; details: Record<string, unknown> | null;
}

const size = 25;
export function AdminAudit() {
  const [offset, setOffset] = useState(0);
  const [filters, setFilters] = useState('');
  const [error, fail] = useState('');
  const [busy, setBusy] = useState(false);
  const { rows, status, reload } = useAdminRows<EventRow>('/admin/audit?skip=' + offset + '&limit=' + (size + 1) + '&' + filters);
  function apply(form?: HTMLFormElement) {
    const params = new URLSearchParams();
    const data = new FormData(form);
    const start = String(data.get('date_from') || '');
    const end = String(data.get('date_to') || '');
    if (start && end && start > end) { fail('Конец периода не может быть раньше начала.'); return; }
    if (start) params.set('date_from', new Date(start + 'T00:00:00').toISOString());
    // Include PostgreSQL timestamps in the last millisecond of the local day.
    if (end) params.set('date_to', new Date(end + 'T23:59:59.999').toISOString().replace('999Z', '999999Z'));
    for (const key of ['user_id', 'action', 'object_type', 'object_id']) {
      const value = String(data.get(key) || '').trim();
      if (value) params.set(key, value);
    }
    fail(''); setOffset(0); setFilters(params.toString()); reload();
  }
  async function exportRows(format: 'csv' | 'xlsx') {
    setBusy(true); fail('');
    try {
      const file = await apiRequest<Blob>('/admin/audit/export?format=' + format + '&' + filters, {
        headers: { Accept: 'application/octet-stream' }, cache: 'no-store',
      });
      downloadBlob(file, 'audit-log.' + format);
    } catch (e) { fail((e as Error).message); }
    finally { setBusy(false); }
  }
  return <section className="workspace-section">
    <div className="workspace-section-heading"><h1>Журнал аудита</h1>
      <button className="back-button" onClick={reload}>Обновить</button>
    </div>
    <form className="requests-filters" onSubmit={e => { e.preventDefault(); apply(e.currentTarget); }} onReset={() => apply()}>
      <label className="form-row">С даты<input name="date_from" type="date" /></label>
      <label className="form-row">По дату<input name="date_to" type="date" /></label>
      <label className="form-row">ID пользователя<input type="number" min={1} name="user_id" /></label>
      <label className="form-row">Действие<input name="action" list="audit-actions" placeholder="Все действия" maxLength={100} /></label>
      <datalist id="audit-actions">{Object.entries(actions).map(([key, title]) => <option key={key} value={key}>{title}</option>)}</datalist>
      <label className="form-row">Тип объекта<input name="object_type" list="audit-objects" placeholder="Все объекты" maxLength={100} /></label>
      <datalist id="audit-objects">{Object.entries(objects).map(([key, title]) => <option key={key} value={key}>{title}</option>)}</datalist>
      <label className="form-row">ID объекта<input name="object_id" maxLength={100} /></label>
      <button className="new-request-button">Применить фильтры</button>
      <button className="back-button" type="reset">Сбросить</button>
    </form>
    <div className="request-actions">
      <span>Все события по применённым фильтрам</span>
      <button className="save-draft-button" disabled={busy || !!status || !rows.length} onClick={() => exportRows('csv')}>Скачать CSV</button>
      <button className="save-draft-button" disabled={busy || !!status || !rows.length} onClick={() => exportRows('xlsx')}>Скачать XLSX</button>
    </div>
    {error && <p className="error" role="alert">{error}</p>}
    {status || (!rows.length ? <p className="empty-state">Нет событий по выбранным фильтрам</p> :
      <table aria-label="События аудита"><thead><tr>{['Время', 'Пользователь', 'Действие', 'Объект'].map(c => <th key={c} scope="col">{c}</th>)}</tr></thead>
        <tbody>{rows.slice(0, size).map(row => <tr key={row.id}>
          <td data-label="Время">{new Date(row.created_at).toLocaleString('ru')}<small>№{row.id} · IP {row.ip_address || '—'}</small></td>
          <td data-label="Пользователь">{row.actor_name || 'Система'}{row.actor_id && ' · №' + row.actor_id}<small>{row.actor_email}</small></td>
          <td data-label="Действие">{actions[row.action] || row.action}
            <details><summary>Подробности</summary><small>{row.action}</small>
              {row.details && <pre className="admin-sample">{JSON.stringify(row.details, null, 2)}</pre>}
            </details></td>
          <td data-label="Объект">{objects[row.object_type ?? ''] || row.object_type || '—'}{row.object_id && ' · №' + row.object_id}</td>
        </tr>)}</tbody>
      </table>)}
    {!status && (offset > 0 || rows.length > size) && <div className="request-actions">
      <button className="back-button" disabled={!offset} onClick={() => setOffset(offset - size)}>Назад</button>
      <span>Страница {1 + offset / size}</span>
      <button className="back-button" disabled={rows.length <= size} onClick={() => setOffset(offset + size)}>Далее</button>
    </div>}
  </section>;
}
