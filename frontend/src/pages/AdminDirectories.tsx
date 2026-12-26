import { useState } from 'react';
import { apiRequest } from '../api/client';
import { Table } from './RegistryTable';
import { AdminDialog, useAdminRows } from './AdminControls';

const directories = {
  'commission-settings': 'Состав и кворум',
  fields: 'Маршруты направлений',
  'material-types': 'Виды материала',
  'return-reasons': 'Причины возврата',
  'review-options': 'Формулировки А–Ж',
  templates: 'Шаблоны',
};
type Kind = keyof typeof directories;
interface Limits { route: string; minimum: number; quorum: number }
interface Entry {
  id: number; code: string; name: string; is_active: boolean;
  route?: string; description?: string; label?: string; sort_order?: number;
  content?: string; version?: number;
}

function CommissionSettings() {
  const { rows, status, reload } = useAdminRows<Limits>('/admin/commission-settings');
  const [editing, edit] = useState<Limits>();
  const [saved, notify] = useState('');
  async function save(values: FormData) {
    if (!editing) return;
    const minimum = Number(values.get('minimum'));
    const quorum = Number(values.get('quorum'));
    if (quorum > minimum) throw Error('Кворум не может превышать минимальный состав.');
    await apiRequest('/admin/commission-settings/' + editing.route, {
      method: 'PATCH', body: JSON.stringify({ minimum, quorum }),
    });
    notify('Настройки маршрута ' + editing.route + ' сохранены');
    edit(undefined);
    reload();
  }
  return <>
    <p className="hint-text">Параметры применяются к новым комиссиям. Для утверждения заключения требуется согласие всех участников.</p>
    {saved && <p className="sec-notice" role="status">{saved}</p>}
    {status || <Table title="Параметры маршрутов" columns={['Маршрут', 'Минимальный состав', 'Кворум', 'Действие']}
      rows={rows} cells={item => [<strong>Маршрут {item.route}</strong>, item.minimum, item.quorum,
        <button className="back-button" aria-label={'Изменить маршрут ' + item.route} onClick={() => edit(item)}>Изменить</button>]} />}
    {editing && <AdminDialog title={'Маршрут ' + editing.route} close={() => edit(undefined)} save={save}>
      <div className="admin-pair">
        <label className="form-row">Минимальный состав<input type="number" min={1} max={50} required name="minimum" defaultValue={editing.minimum} /></label>
        <label className="form-row">Кворум<input type="number" min={1} max={50} required name="quorum" defaultValue={editing.quorum} /></label>
      </div>
    </AdminDialog>}
  </>;
}

function Preview({ item }: { item: Entry }) {
  const [text, show] = useState('');
  const [error, fail] = useState('');
  const [busy, setBusy] = useState(false);
  async function preview() {
    if (text) { show(''); return; }
    setBusy(true); fail('');
    try {
      const result = await apiRequest<{ preview: string }>('/admin/templates/' + item.id + '/preview', { method: 'POST' });
      show(result.preview.split('\\n').join('\n'));
    } catch (e) { fail((e as Error).message); }
    finally { setBusy(false); }
  }
  return <>
    <button className="back-button" disabled={busy} onClick={preview}>{text ? 'Скрыть пример' : 'Предпросмотр'}</button>
    {text && <><small>Вымышленные данные</small><pre className="admin-sample">{text}</pre></>}
    {error && <p className="error" role="alert">{error}</p>}
  </>;
}

function Directory({ kind }: { kind: Exclude<Kind, 'commission-settings'> }) {
  const path = '/admin/' + kind;
  const { rows, status, reload } = useAdminRows<Entry>(path);
  const [editing, edit] = useState<Entry | 'new'>();
  const [message, notify] = useState('');
  const [search, setSearch] = useState('');
  const item = editing === 'new' ? undefined : editing;
  const clause = kind === 'review-options';
  const template = kind === 'templates';
  const field = kind === 'fields';
  const visible = rows.filter(row => [row.name, row.code, row.label].join(' ').toLowerCase().includes(search.trim().toLowerCase()));
  async function save(values: FormData) {
    const name = String(values.get('name')).trim();
    if (!name) throw Error('Заполните название или формулировку.');
    const payload = {
      ...(!item && { code: values.get('code') }),
      ...(clause ? { label: name, description: values.get('description'), sort_order: Number(values.get('sort')) } : { name }),
      ...(field && { route: values.get('route'), description: values.get('description') }),
      ...(template && { content: values.get('content') }),
      ...(item && !template && { is_active: values.has('active') }),
    };
    await apiRequest(path + (item ? '/' + item.id : ''), {
      method: item ? template ? 'PUT' : 'PATCH' : 'POST', body: JSON.stringify(payload),
    });
    edit(undefined); setSearch(''); notify(template ? 'Версия шаблона сохранена' : 'Запись сохранена'); reload();
  }
  return <>
    <div className="directory-toolbar">
      <label className="form-row">Поиск по названию или коду<input type="search" value={search} onChange={e => setSearch(e.target.value)} /></label>
      {!clause && !field && <button className="new-request-button" onClick={() => edit('new')}>Добавить запись</button>}
    </div>
    {message && <p role="status" className="sec-notice">{message}</p>}
    {status || <Table title={directories[kind]} key={search} rows={visible}
      columns={[clause ? 'Формулировка' : 'Название', field ? 'Маршрут' : 'Код', 'Состояние', 'Действие']}
      cells={row => [
        <><strong>{row.label ?? row.name}</strong>{row.description && <small>{row.description}</small>}
          {template && <div><small>Версия {row.version}</small><Preview key={row.id} item={row} /></div>}</>,
        row.route || row.code,
        <span className={'status-badge ' + (row.is_active ? 'tone-success' : 'tone-neutral')}>
          {row.is_active ? 'Действует' : template ? 'Архив' : 'Отключено'}</span>,
        (!template || row.is_active) && <button className="back-button" onClick={() => edit(row)}
          aria-label={(template ? 'Новая версия' : 'Изменить') + ' — ' + (row.name || row.code)}>
          {template ? 'Новая версия' : 'Изменить'}</button>,
      ]} />}
    {editing && <AdminDialog title={directories[kind]} save={save} close={() => edit(undefined)}>
      {!item && <label className="form-row">Код<input required maxLength={100} name="code"
        pattern={template ? '[a-z][a-z0-9_\\-]*' : '[A-Za-z0-9_\\-]+'} placeholder="Латиница, цифры, дефис или подчёркивание" /></label>}
      {clause ? <label className="form-row">Формулировка {item?.code}<textarea name="name" required maxLength={500} defaultValue={item?.label} /></label> :
        <label className="form-row">Название<input name="name" required maxLength={255} defaultValue={item?.name} /></label>}
      {field && <label className="form-row">Маршрут<select name="route" defaultValue={item?.route}>
        <option>А</option><option>Б</option>
      </select></label>}
      {(clause || field) && <label className="form-row">Описание<textarea name="description" maxLength={4000} defaultValue={item?.description ?? ''} /></label>}
      {clause && <label className="form-row">Порядок<input type="number" name="sort" min={0} max={10000} required defaultValue={item?.sort_order} /></label>}
      {item && !template && <label className="sec-check"><input type="checkbox" name="active" defaultChecked={item.is_active} />Действует</label>}
      {template && <>
        <label className="form-row">Содержимое шаблона<textarea name="content" required rows={10} maxLength={30000}
          defaultValue={item?.content?.split('\\n').join('\n')} /></label>
        <small>При сохранении создаётся новая версия. Предыдущие версии остаются в архиве.</small>
      </>}
    </AdminDialog>}
  </>;
}

export function AdminDirectories() {
  const [kind, select] = useState<Kind>('commission-settings');
  return <section className="workspace-section">
    <div className="workspace-section-heading"><h1>Справочники и маршруты</h1></div>
    <div className="request-actions">{(Object.keys(directories) as Kind[]).map(key =>
      <button key={key} aria-pressed={kind === key} className={kind === key ? 'new-request-button' : 'back-button'}
        onClick={() => select(key)}>{directories[key]}</button>)}</div>
    {kind === 'commission-settings' ? <CommissionSettings /> : <Directory key={kind} kind={kind} />}
  </section>;
}
