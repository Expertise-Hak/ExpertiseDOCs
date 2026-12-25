import { ChairAuthority } from './ChairAuthority';
import { USE_MOCK } from '../api/client';
import { DateField } from './DateField';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { adminApi } from '../api/admin';
import type { Route } from '../api/secretary.interface';
import { type AdminView, type Change, type Filters, roles, kinds, type Kind } from '../api/admin.interface';
import { filterAccounts, filterAudit, period } from '../api/adminRules';
import { current, unavailable } from '../api/directory';
import { downloadBlob } from '../api/download';
import { DashboardPage } from './DashboardPage';
import { AdminEditor } from './AdminEditor';
import { useFieldError } from './useFieldError';

const sections = ['Пользователи','Эксперты','Справочники','Маршруты','Журнал аудита'] as const;
type Section = typeof sections[number];
type Open = (command: Change) => void;

function Table<T>({title, columns, rows, cells}: {
  title:string; columns:string[]; rows:T[]; cells:(row:T) => ReactNode[];
}) {
  const size = 15;
  const [offset,set] = useState(0);
  if (!rows.length) return <p className="empty-state" role="status">Нет записей. Проверьте условия отбора.</p>;
  const page = offset >= rows.length ? 0 : offset;
  return <>
    <table aria-label={title}><thead><tr>{columns.map(c => <th key={c} scope="col">{c}</th>)}</tr></thead>
      <tbody>{rows.slice(page,page+size).map((row,i) => <tr key={page+i}>
        {cells(row).map((value,k) => <td data-label={columns[k]} key={columns[k]}>{value}</td>)}
      </tr>)}</tbody>
    </table>
    {rows.length > size && <div className="request-actions">
      <button className="back-button" disabled={!page} onClick={() => set(page-size)}>Назад</button>
      <span>{page+1}–{Math.min(page+size,rows.length)} из {rows.length}</span>
      <button className="back-button" disabled={page+size>=rows.length} onClick={() => set(page+size)}>Далее</button>
    </div>}
  </>;
}

function Users({data,open}:{data:AdminView;open:Open}) {
  const [search,query] = useState('');
  const [role,select] = useState('');
  const [status,filter] = useState('');
  const rows = filterAccounts(data.accounts,search,role,status);
  return <>
    <div className="requests-filters">
      <label className="form-row">Поиск по ФИО или email
        <input type="search" placeholder="ФИО или email" value={search} onChange={e => query(e.target.value)} />
      </label>
      <label className="form-row">Роль
        <select value={role} onChange={e => select(e.target.value)}>
          <option value="">Все роли</option>
          {Object.entries(roles).map(([k,v]) => <option key={k} value={k}>{v}</option>)}
        </select>
      </label>
      <label className="form-row">Статус доступа
        <select value={status} onChange={e => filter(e.target.value)}>
          <option value="">Все статусы</option><option value="active">Активные</option><option value="blocked">Заблокированные</option>
        </select>
      </label>
      <button className="new-request-button" onClick={() => open({kind:'create',name:'',email:'',role:'author'})}>Добавить пользователя</button>
      {(search || role || status) && <button className="back-button" onClick={()=>{query('');select('');filter('');}}>Сбросить</button>}
    </div>
    <Table title="Пользователи" key={JSON.stringify([search,role,status])} rows={rows}
      columns={['ФИО и email','Роль','Статус','Последний вход','Доступ']}
      cells={a => [<><strong>{a.full_name}</strong><small>{a.email}</small></>,roles[a.role],
        <span className={a.blocked?'status-badge tone-error':'status-badge tone-success'}>{a.blocked?'Заблокирован':'Активен'}</span>,
        a.lastLogin ? new Date(a.lastLogin).toLocaleString('ru') : 'Не входил',
        <button className="back-button" aria-label={'Изменить доступ · '+a.email}
          onClick={() => open({kind:'access',id:a.id,role:a.role,blocked:a.blocked})}>Изменить</button>]} />
  </>;
}

function Experts({data,open}:{data:AdminView;open:Open}) {
  const people = new Map(data.accounts.map(a=>[a.id,a]));
  const profiles = new Map(data.profiles.map(p=>[p.id,p]));
  const names = new Map(data.entries.filter(e=>e.kind==='field').map(e=>[e.id,current(e).text]));
  const rows = data.profiles.filter(p=>people.get(p.id)?.role==='expert');
  const peak = rows.reduce((max,p)=>Math.max(max,data.loads[p.id] ?? 0),0);
  return <Table title="Реестр экспертов" rows={rows} columns={['Эксперт','Направления','Доступность','Назначения','Профиль']} cells={p=>{
    const a = people.get(p.id)!;
    const substitute = p.substitute && profiles.get(p.substitute);
    const load = data.loads[p.id] ?? 0;
    return [
      <><strong>{a.full_name}</strong><small>{p.position || 'Профиль не заполнен'} {p.department}</small></>,
      p.fields.map(id=>names.get(id)).join(', ') || 'Нет направлений',
      <>{unavailable(p,a) || 'Доступен'}
        {p.from && <small>{p.absence} · {p.from} — {p.until}</small>}
        {substitute && <small>Замещает {people.get(substitute.id)?.full_name}
          {unavailable(substitute,people.get(substitute.id)!) && <strong className="critical"> · недоступен</strong>}</small>}
      </>,
      <>{load}{load > 0 && load === peak && <small>Наибольшая нагрузка</small>}</>,
      <button className="back-button" aria-label={'Профиль · '+a.email}
        onClick={() => open({kind:'profile',value:p})}>Изменить</button>,
    ];
  }} />;
}

function Catalog({data,open}:{data:AdminView;open:Open}) {
  const [group,select] = useState<Kind>('material');
  const fixed = group==='clause' || group==='template';
  return <>
    <div className="requests-filters">
      <label className="form-row">Справочник
        <select value={group} onChange={e=>select(e.target.value as Kind)}>
          {Object.entries(kinds).map(([key,title])=><option key={key} value={key}>{title}</option>)}
        </select>
      </label>
      {!fixed && <button className="new-request-button" onClick={()=>open({kind:'entry',group,value:{text:'',active:true}})}>Добавить запись</button>}
    </div>
    <Table title={kinds[group]} key={group} rows={data.entries.filter(e=>e.kind===group)} columns={['Значение','Версии','Состояние','Запись']}
      cells={e=>[<>{fixed && <strong>{group==='template'?'Маршрут ':''}{e.code} · </strong>}{current(e).text}
        {current(e).route && <small>Маршрут {current(e).route}</small>}</>,
        <details><summary>v{e.versions.length}</summary>{e.versions.map((v,i)=>
          <p key={i}>v{i+1} · {v.text} · {v.active?'активна':'отключена'}</p>)}</details>,
        current(e).active?'Активна':'Отключена',
        <button className="back-button" aria-label={'Изменить запись '+e.id}
          onClick={()=>open({kind:'entry',group,id:e.id,value:current(e)})}>Изменить</button>]} />
  </>;
}

function Journal({data,download}:{data:AdminView;download:(f:Filters,format:'csv'|'xlsx')=>void}) {
  const empty = {from:'',until:'',actor:'',action:'',object:''};
  const [f,set] = useState<Filters>(empty);
  const errors = period(f.from,f.until);
  const from = useFieldError(errors.from);
  const until = useFieldError(errors.until);
  const rows = errors.from || errors.until ? [] : filterAudit(data.audit,f);
  const types = [...new Set(data.audit.map(r=>r.action))].sort();
  return <>
    <div className="admin-fields">
      {(['from','until'] as const).map(key=>{
        const field = key==='from'?from:until;
        return <DateField key={key} field={field} label={key==='from'?'С даты':'По дату'}
          value={f[key]} min={key==='until'?f.from:undefined} max={key==='from'?f.until:undefined}
          onChange={v => set({...f,[key]:v})} />;
      })}
      <label className="form-row">Пользователь<select value={f.actor} onChange={e=>set({...f,actor:e.target.value})}>
        <option value="">Все пользователи</option>{data.accounts.map(a=><option key={a.id} value={a.id}>{a.full_name} · №{a.id}</option>)}
      </select></label>
      <label className="form-row">Действие<select value={f.action} onChange={e=>set({...f,action:e.target.value})}>
        <option value="">Все действия</option>{types.map(t=><option key={t}>{t}</option>)}</select></label>
      <label className="form-row">Объект<input type="search" placeholder="Заявка №…" value={f.object} onChange={e=>set({...f,object:e.target.value})} /></label>
    </div>
    <div className="sec-tabs"><small>Найдено {rows.length} · IP в демо условный</small>
      {Object.values(f).some(Boolean) && <button className="back-button" onClick={()=>set(empty)}>Сбросить</button>}
      {(['csv','xlsx'] as const).map(format=><button key={format} className="save-draft-button" disabled={!rows.length}
        onClick={()=>{ if ([from.check(),until.check()].every(Boolean)) download(f,format); }}>Экспорт {format.toUpperCase()}</button>)}
    </div>
    <Table title="События" key={JSON.stringify(f)} rows={rows} columns={['Время','Пользователь','Действие','Объект','IP']}
      cells={r=>[new Date(r.at).toLocaleString('ru'),r.user,r.action,r.object,r.ip]} />
  </>;
}

export default function AdminPage() {
  return USE_MOCK ? <DemoAdmin /> : <ChairAuthority />;
}

function DemoAdmin() {
  const [section,select] = useState<Section>('Пользователи');
  const [data,set] = useState<AdminView>();
  const [command,edit] = useState<Change>();
  const [busy,lock] = useState(true);
  const [error,fail] = useState('');
  const [notice,notify] = useState('');
  const pending = useRef(false);
  async function perform(task:()=>Promise<void>) {
    if (pending.current) return;
    pending.current = true;
    lock(true); fail(''); notify('');
    try { await task(); }
    catch (e) { fail(e instanceof Error ? e.message : 'Операция не выполнена'); }
    finally { pending.current=false; lock(false); }
  }
  function load() {
    void perform(async()=>{ set(await adminApi.get()); edit(undefined); });
  }
  useEffect(load,[]);
  function save(cmd: Change) {
    void perform(async()=>{
      await adminApi.execute(data!.revision,cmd);
      edit(undefined);
      notify('Изменения сохранены');
      set(await adminApi.get());
    });
  }
  function open(cmd?: Change) { fail(''); notify(''); edit(cmd); }
  return <>
    <DashboardPage busy={busy} items={sections.map(label => ({
      label, active: section === label, action: () => { open(); select(label); },
    }))} />
    <main className="requests-page secretary admin">
      <div className="requests-header"><h1>{section}</h1>
        <button className="save-draft-button" disabled={busy} onClick={load}>Обновить</button>
      </div>
      {busy && <p role="status">Обработка…</p>}
      {error && <div className="error" role="alert">{error}</div>}
      {notice && <p className="sec-notice" role="status">{notice}</p>}
      {data && <fieldset disabled={busy}>
        {command && <AdminEditor initial={command} data={data} cancel={()=>open()} save={save} />}
        <section hidden={!!command} className="request-card">
          {section==='Пользователи' && <Users data={data} open={open} />}
          {section==='Эксперты' && <Experts data={data} open={open} />}
          {section==='Справочники' && <Catalog data={data} open={open} />}
          {section==='Маршруты' && <>
            <p>Параметры демо для новых комиссий. Они не меняют уже назначенный состав.</p>
            <Table<Route> title="Параметры маршрутов" columns={['Маршрут','Версии','Настройки']} rows={['А','Б']} cells={route=>{
              const versions = data.routes[route];
              const value = versions[versions.length-1];
              return [<><strong>{route}</strong> · минимум {value.minimum}, кворум {value.quorum}</>,
                <details><summary>v{versions.length}</summary>{versions.map((v,i)=>
                  <p key={i}>v{i+1} · {v.minimum} / {v.quorum}</p>)}</details>,
                <button className="back-button" aria-label={'Изменить маршрут '+route}
                  onClick={()=>open({kind:'route',route,value})}>Изменить</button>];
            }} />
          </>}
          {section==='Журнал аудита' && <Journal data={data} download={(f,format)=>perform(async()=>{
            downloadBlob(await adminApi.exportAudit(f,format),'audit.'+format);
          })} />}
        </section>
      </fieldset>}
    </main>
  </>;
}
