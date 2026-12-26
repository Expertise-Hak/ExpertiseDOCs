import type { Form } from '../types';
import { workingDays } from '../api/authorRules';
import { STATUS_LABELS } from './formStatus';

export const clearFilters = { search: '', status: '', field: '', deadline: '' };
type Filters = typeof clearFilters;

function deadlineOf(form: Form) {
  if (form.status === 'approved' || form.status === 'archived') return 'closed';
  const date = form.first_disclosure_date || form.publication_date;
  if (!date) return 'missing';
  if (new Date(date + 'T23:59:59.999') < new Date()) return 'overdue';
  return workingDays(date) <= 15 ? 'urgent' : 'regular';
}

export function filterRegistry(rows: Form[], filters: Filters) {
  const query = filters.search.trim().toLowerCase();
  return rows.filter(form => {
    if (filters.status && form.status !== filters.status) return false;
    if (filters.field && form.field_name !== filters.field) return false;
    if (filters.deadline && deadlineOf(form) !== filters.deadline) return false;
    if (!query) return true;
    const number = form.office?.registration?.number;
    return ['№' + form.id, form.title, form.author_name, form.publication_place, number && '№' + number]
      .some(value => value?.toLowerCase().includes(query));
  });
}

interface Props {
  rows: Form[];
  filters: Filters;
  change: (filters: Filters) => void;
  registry: boolean;
}

export function RegistryFilters({rows, filters, change, registry}: Props) {
  const fields = [...new Set(rows.flatMap(f => f.field_name ? [f.field_name] : []))].sort((a,b) => a.localeCompare(b,'ru'));
  const statuses = [...new Set(rows.map(f => f.status))];
  return <div className="requests-filters" role="search" aria-label="Поиск в реестре">
    <label className="form-row">Поиск по реестру
      <input type="search" aria-label="Поиск заявок" placeholder="Номер, название, автор" value={filters.search}
        onChange={event => change({...filters, search: event.target.value})} />
    </label>
    <label className="form-row">Статус
      <select aria-label="Статус заявки" value={filters.status} onChange={event => change({...filters, status: event.target.value})}>
        <option value="">Все статусы</option>
        {filters.status && !statuses.some(status => status === filters.status) &&
          <option value={filters.status}>{STATUS_LABELS[filters.status as Form['status']]}</option>}
        {statuses.map(status => <option key={status} value={status}>{STATUS_LABELS[status]}</option>)}
      </select>
    </label>
    <label className="form-row">Направление
      <select value={filters.field} onChange={event => change({...filters, field: event.target.value})}>
        <option value="">Все направления</option>
        {filters.field && !fields.includes(filters.field) && <option>{filters.field}</option>}
        {fields.map(name => <option key={name}>{name}</option>)}
      </select>
    </label>
    {!registry && <label className="form-row">До раскрытия
      <select value={filters.deadline} onChange={event => change({...filters, deadline: event.target.value})}>
        <option value="">Все сроки</option>
        <option value="overdue">Просрочено</option>
        <option value="urgent">До 15 рабочих дней</option>
        <option value="regular">Более 15 рабочих дней</option>
        <option value="missing">Срок не указан</option>
      </select>
    </label>}
  </div>;
}
