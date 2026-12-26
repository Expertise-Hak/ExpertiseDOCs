import { useEffect, useState } from 'react';
import { apiRequest } from '../api/client';

const labels = {
  ready: 'Готов принять новые заявки',
  busy: 'Загружен, новые заявки не принимаю',
  business_trip: 'В командировке',
  vacation: 'В отпуске',
  unavailable: 'Временно недоступен',
};

type Availability = {
  availability: keyof typeof labels;
  accepts_urgent: boolean;
  reserve_only: boolean;
};

type Profile = Availability & { directions: string[]; can_be_assigned: boolean };
const path = '/expert/me/availability';

export function ExpertAvailability() {
  const [profile, setProfile] = useState<Profile>();
  const [draft, setDraft] = useState<Availability>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [saved, setSaved] = useState(false);

  useEffect(() => {
    const controller = new AbortController();
    apiRequest<Profile>(path, { signal: controller.signal }).then(result => {
      setProfile(result);
      setDraft(result);
    }).catch(error => {
      if (!controller.signal.aborted) setError(error instanceof Error ? error.message : 'Не удалось прочитать статус.');
    });
    return () => controller.abort();
  }, []);

  function change(next: Availability) {
    setDraft(next);
    setSaved(false);
  }

  async function save() {
    if (!draft || busy) return;
    setBusy(true);
    setError('');
    try {
      const { availability, accepts_urgent, reserve_only } = draft;
      const result = await apiRequest<Profile>(path, {
        method: 'PUT', body: JSON.stringify({ availability, accepts_urgent, reserve_only }),
      });
      setProfile(result);
      setDraft(result);
      setSaved(true);
    } catch (error) {
      setError(error instanceof Error ? error.message : 'Не удалось сохранить статус.');
    } finally {
      setBusy(false);
    }
  }

  return <section className="request-card">
    <h2>Доступность для новых заявок</h2>
    {error && <p role="alert" className="error">{error}</p>}
    {!profile && !error && <p role="status">Загружаем статус…</p>}
    {profile && draft && <fieldset disabled={busy}>
      <p>Направления: {profile.directions.join(', ') || 'администратор пока не назначил направления'}</p>
      <label className="form-row">Текущий статус
        <select value={draft.availability} onChange={event => change({
          availability: event.target.value as Availability['availability'], accepts_urgent: false, reserve_only: false,
        })}>
          {Object.entries(labels).map(([code, label]) => <option key={code} value={code}>{label}</option>)}
        </select>
      </label>
      {draft.availability === 'ready' && <>
        <label className="sec-check"><input type="checkbox" checked={draft.accepts_urgent}
          onChange={event => change({ ...draft, accepts_urgent: event.target.checked, reserve_only: false })} />
          Готов принять срочные заявки
        </label>
        <label className="sec-check"><input type="checkbox" checked={draft.reserve_only}
          onChange={event => change({ ...draft, reserve_only: event.target.checked, accepts_urgent: false })} />
          Могу работать в резерве
        </label>
      </>}
      {!profile.can_be_assigned && profile.availability === 'ready' &&
        <p>Назначения ограничены настройками администратора.</p>}
      <button type="button" className="save-draft-button" onClick={() => void save()}>Сохранить доступность</button>
      {saved && <p role="status">Доступность сохранена.</p>}
    </fieldset>}
  </section>;
}
