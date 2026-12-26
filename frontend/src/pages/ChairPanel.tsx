import type { Assignment } from '../api/expert.interface';

export function ChairPanel({ item, approve }: { item: Assignment; approve: (version: number) => void }) {
  const review = item.commission;
  if (!review) return null;
  const { members, problems } = review;
  const final = item.final;
  return <section className="request-card chair-panel" aria-labelledby="chair-title">
    <h2 id="chair-title" tabIndex={-1}>Председатель КВЭК · проверка комиссии</h2>
    <p>Подача v{item.form.version} · раунд {item.round} · участников {members.length}, минимум {review.minimum}</p>
    <div className="sec-notice">
      <strong>Кворум {review.hasQuorum ? 'достигнут' : 'не достигнут'}</strong>
      <p>Действительных мнений {review.count} из {members.length}. Для кворума нужно {review.quorum}.</p>
      <p>{review.unanimous ? 'Все мнения согласованы.' : 'Единое решение не подтверждено.'}</p>
      {final && <p>Подписи ЭЗ v{final.version} · {review.signatures} из {members.length}</p>}
    </div>
    {members.map(m => <div key={m.id} className="sec-divider">
      <strong>{m.name}{m.chair && ' · председатель'}</strong>
      {m.opinion ? <>
        <p>Мнение · подача v{m.opinion.version} · раунд {m.opinion.round} · {new Date(m.opinion.signed).toLocaleString('ru')}</p>
        <p className="opinion-text">{m.opinion.text}</p>
      </> : <p>Нет действующего подписанного мнения</p>}
      {final && <p className={m.mark && !m.mark.agree ? 'critical' : undefined}>
        ЭЗ v{final.version} · {m.mark ? (m.mark.agree ? 'подписано' : 'несогласие — ' + m.mark.reason) +
          ' · ' + new Date(m.mark.at).toLocaleString('ru') : 'подписи нет'}
      </p>}
    </div>)}
    {review.external.map((e,i) => <div key={i} className="sec-divider">
      <strong>Внешняя экспертиза · {i + 1}</strong>
      <p>{e.reason}</p>
      <p>{e.result ? 'Результат — ' + e.result : e.sent ? 'Ожидается ответ' : 'Ожидается отправка'}</p>
    </div>)}
    {review.result && <p><strong>Решение комиссии</strong> · {review.result}</p>}
    <small>В демо для утверждения требуются отдельные отметки всех участников на одной версии ЭЗ. Утверждение сохраняет решение комиссии и его ограничения.</small>
    {problems.length > 0 && <div>
      <strong>Утверждение недоступно</strong>
      <ul>{problems.map(reason => <li key={reason}>{reason}</li>)}</ul>
    </div>}
    {final && <button className="new-request-button" disabled={!!problems.length}
      onClick={() => approve(final.version)}>Утвердить ЭЗ №{final.number} · v{final.version}</button>}
  </section>;
}
