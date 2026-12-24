import type { Form } from '../types';
import { expertName, routeFor } from './secretaryRules';

// Added once to the same database, also on upgrade from the author-only demo.
export function addSecretaryExamples(forms: Form[]) {
  const example = forms.find(f => f.id === 4);
  if (!example) return;
  const members = [11,12,14];
  const base = (f: Form) => ({
    route: routeFor(f.field_name ?? ''),
    teams: [{ members, chair: 11, minimum: 3, quorum: 2, at: f.updated_at }],
    round: 1,
  });
  const signed = (id: number, decision: string, text: string) => ({
    expert: id, version: 1, round: 1, decision, text, signed: '2026-12-09T12:00:00Z',
  });
  const regular = (id: number) => signed(id, 'А', 'Нет сведений, подлежащих засекречиванию.');
  example.office = { ...base(example), opinions: [regular(11)] };
  const existing = forms.find(f => f.id === 6);
  if (existing?.status === 'external') {
    existing.office = { ...base(existing), external: [{
      reason: 'Необходима дополнительная экспертиза', recipient: 'author@example.com',
      notified: existing.updated_at,
    }] };
  }
  for (const f of forms.filter(x => [5,7].includes(x.id) && x.conclusion?.status === 'confirmed')) {
    f.office = {
      registration: { version: f.conclusion!.version, number: 'ЭЗ-2026/' + f.id, date: '2026-10-14', signatures: members.map(expertName) },
      ...(f.status === 'archived' ? { archive: { at: '2026-10-16T12:00:00Z', until: '2029-10-16T12:00:00Z', version: 1 } } : {}),
    };
  }
  function add(title: string, disagreement: boolean) {
    const f = structuredClone(example!);
    f.id = Math.max(...forms.map(row => row.id)) + 1;
    f.title = title;
    f.contact = 'author@example.com';
    f.status = disagreement ? 'under_review' : 'collected';
    f.updated_at = '2026-12-09T12:00:00Z';
    f.office = { ...base(f), opinions: members.map(regular) };
    if (disagreement) f.office.opinions![2] = signed(14, 'Д', 'Нужна дополнительная внешняя экспертиза.');
    f.history?.push({ action: disagreement ? 'Комиссия зафиксировала разногласие' : 'Заключения собраны',
      created_at: f.updated_at });
    forms.push(f);
  }
  add('Сезонная динамика • согласованные мнения', false);
  add('Методы наблюдения • разногласие', true);
}
