import { useState } from 'react';
import { type AdminView, type Change, type Profile, roles, kinds } from '../api/admin.interface';
import { changeErrors } from '../api/adminRules';
import { current, unavailable } from '../api/directory';
import { useFieldError, useFieldGroup } from './useFieldError';

interface Props {
  data: AdminView;
  initial: Change;
  save: (cmd: Change) => void;
  cancel: () => void;
}

export function AdminEditor({data,initial,save,cancel}: Props) {
  const [cmd,set] = useState(initial);
  const errors = changeErrors(cmd,data);
  const group = useFieldGroup(errors);
  const from = useFieldError(errors.from);
  const until = useFieldError(errors.until);
  const account = data.accounts.find(a => a.id === (cmd.kind==='access'?cmd.id:cmd.kind==='profile'?cmd.value.id:0));
  const entry = cmd.kind==='entry' && data.entries.find(e=>e.id===cmd.id);
  const replacement = cmd.kind==='access' && account?.role==='expert' && (cmd.blocked || cmd.role!=='expert') && data.loads[cmd.id];
  const title = cmd.kind==='create'?'Новый пользователь':cmd.kind==='access'?'Доступ пользователя':
    cmd.kind==='profile'?'Профиль эксперта':cmd.kind==='route'?'Маршрут '+cmd.route:kinds[cmd.group];
  const p = cmd.kind==='profile' ? cmd.value : undefined;
  const substitute = data.profiles.find(row=>row.id===p?.substitute);
  const update = (patch:Partial<Profile>) => set({kind:'profile',value:{...p!,...patch}});
  function submit() {
    if (![group.check(),from.check(),until.check()].every(Boolean)) return;
    if (cmd.kind==='access') {
      const warning = replacement ? 'Есть активные назначения. Секретарю потребуется заменить эксперта. ' : '';
      if (!window.confirm(warning+'Изменить доступ для '+account!.email+'? '+roles[cmd.role]+
        (cmd.blocked?' · заблокирован':' · активен'))) return;
      // Only acknowledge the replacement when the administrator saw the warning.
      save({...cmd,confirmed:!!replacement});
      return;
    }
    if (cmd.kind==='entry' && !cmd.value.active && !window.confirm('Отключить запись для новых операций?')) return;
    if (cmd.kind==='route' && !window.confirm('Применить настройки маршрута '+cmd.route+' к новым комиссиям?')) return;
    save(cmd);
  }
  return <form className="request-card" noValidate onSubmit={e=>{ e.preventDefault(); submit(); }}>
    <h2>{title}{account && ' · '+account.full_name}</h2>
    {cmd.kind==='create' && <div className="author-grid">
      <label className="form-row">ФИО *<input autoFocus required {...group.props('name')} value={cmd.name}
        onChange={e=>set({...cmd,name:e.target.value})} />{group.hint('name')}</label>
      <label className="form-row">Электронная почта *<input required type="email" {...group.props('email')} value={cmd.email}
        onChange={e=>set({...cmd,email:e.target.value})} />{group.hint('email')}</label>
    </div>}
    {(cmd.kind==='create'||cmd.kind==='access') && <>
      <label className="form-row">Роль *<select required autoFocus={cmd.kind==='access'} value={cmd.role}
        onChange={e=>set({...cmd,role:e.target.value as typeof cmd.role})}>
        {Object.entries(roles).map(([k,v])=><option key={k} value={k}>{v}</option>)}</select></label>
      {cmd.role==='expert' && account?.role!=='expert' && <small>Проверьте доступность и направления в реестре экспертов.</small>}
      {cmd.kind==='access' && <label className="sec-check"><input type="checkbox" checked={cmd.blocked}
        onChange={e=>set({...cmd,blocked:e.target.checked})} />Заблокировать доступ</label>}
      {!!replacement && <p role="alert" className="critical">Активных назначений — {replacement}. Секретарю потребуется заменить эксперта.</p>}
    </>}
    {p && <>
      <div className="author-grid">
        <label className="form-row">Должность *<input autoFocus required {...group.props('position')} value={p.position}
          onChange={e=>update({position:e.target.value})} />{group.hint('position')}</label>
        <label className="form-row">Подразделение *<input required {...group.props('department')} value={p.department}
          onChange={e=>update({department:e.target.value})} />{group.hint('department')}</label>
      </div>
      <fieldset {...group.props('fields')} onBlur={e=>{if (!e.currentTarget.contains(e.relatedTarget)) group.props('fields').onBlur();}}>
        <legend>Направления *</legend>
        {data.entries.filter(e=>e.kind==='field' && (current(e).active || p.fields.includes(e.id))).map(entry=>
          <label key={entry.id} className="sec-check"><input type="checkbox" checked={p.fields.includes(entry.id)}
            onChange={e=>update({fields:e.target.checked?[...p.fields,entry.id]:p.fields.filter(id=>id!==entry.id)})} />
            {current(entry).text}{!current(entry).active && ' · отключено'}</label>)}
        {group.hint('fields')}
      </fieldset>
      <div className="author-grid">
        <label className="form-row">Доступность<select value={p.absence} onChange={e=>update({
          absence:e.target.value as Profile['absence'],from:'',until:''})}>
          <option value="">Доступен</option><option>Отпуск</option><option>Командировка</option><option>Недоступен</option>
        </select></label>
        <label className="form-row">Замещающий эксперт<select {...group.props('substitute')} value={p.substitute ?? ''}
          onChange={e=>update({substitute:Number(e.target.value)||undefined})}>
          <option value="">Не назначен</option>
          {data.accounts.filter(a=>a.id!==p.id && (a.role==='expert'||a.id===p.substitute)).map(a=>
            <option key={a.id} value={a.id}>{a.full_name} · №{a.id}</option>)}
        </select>{group.hint('substitute')}</label>
        {(p.absence==='Отпуск'||p.absence==='Командировка') && <>
          <label className="form-row">Начало *<input type="date" required {...from.props} {...from.dateInput}
            max={p.until||undefined} value={p.from} onChange={e=>update({from:e.target.value})} />{from.hint}</label>
          <label className="form-row">Окончание включительно *<input type="date" required {...until.props} {...until.dateInput}
            min={p.from||undefined} value={p.until} onChange={e=>update({until:e.target.value})} />{until.hint}</label>
        </>}
      </div>
      {substitute && unavailable(substitute,data.accounts.find(a=>a.id===substitute.id)!) &&
        <p className="critical">Замещающий эксперт сейчас недоступен</p>}
    </>}
    {cmd.kind==='entry' && <>
      {entry && <small>Код {entry.code} · текущая версия {entry.versions.length}</small>}
      <label className="form-row">{cmd.group==='template'?'Вводный текст ЭЗ':'Значение'} *
        <textarea required autoFocus {...group.props('text')} value={cmd.value.text}
          onChange={e=>set({...cmd,value:{...cmd.value,text:e.target.value}})} />{group.hint('text')}</label>
      <label className="sec-check"><input type="checkbox" checked={cmd.value.active}
        onChange={e=>set({...cmd,value:{...cmd.value,active:e.target.checked}})} />Активна</label>
      <small>При сохранении создаётся версия. Подписанные документы остаются неизменными.</small>
    </>}
    {cmd.kind==='route' && <div className="author-grid">
      {(['minimum','quorum'] as const).map(key=><label key={key} className="form-row">
        {key==='minimum'?'Минимальный состав':'Кворум'} *
        <input required autoFocus={key==='minimum'} type="number" min={1} step={1} {...group.props(key)}
          max={key==='quorum'?cmd.value.minimum:undefined} value={cmd.value[key] || ''}
          onChange={e=>set({...cmd,value:{...cmd.value,[key]:Number(e.target.value)}})} />{group.hint(key)}</label>)}
    </div>}
    <div className="request-actions">
      <button className="new-request-button" type="submit">Сохранить</button>
      <button className="back-button" type="button" onClick={cancel}>Отмена</button>
    </div>
  </form>;
}
