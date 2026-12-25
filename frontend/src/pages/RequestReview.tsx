import { allStudents, currentCertificate, draftOf, typeLabel, workingDays, AFFILIATION_EN } from '../api/authorRules';
import { fileLabels, fileSize } from '../api/download';
import type { Form } from '../types';

interface Props {
  form: Form;
  author: string;
  issues: string[];
  edit: (step: 0 | 1, focusAuthors?: boolean) => void;
  confirmed: boolean;
  onConfirm: (value: boolean) => void;
}

const displayDate = (date: string) => date.split('-').reverse().join('.');

export function RequestReview({ form, author, issues, edit, confirmed, onConfirm }: Props) {
  const d = draftOf(form);
  const cert = currentCertificate(form);
  const language = d.language === 'ru' ? 'Русский' : d.language === 'en' ? 'Английский' : 'Другой иностранный';
  const date = d.first_disclosure_date || d.publication_date;
  return <div className="request-review">
    {issues.length > 0 && <section className="conclusion-warning" role="status">
      <h2>Что нужно сделать до отправки</h2>
      <ul>{issues.map(issue => <li key={issue}>{issue}</li>)}</ul>
    </section>}
    <section>
      <div className="review-heading">
        <h2>Материал</h2>
        <button type="button" className="back-button" onClick={() => edit(0)}>Изменить данные</button>
      </div>
      <h3>{d.title}</h3>
      {d.language !== 'ru' && <p>{d.russian_title}</p>}
      <dl className="review-data">
        <div><dt>Вид материала</dt><dd>{typeLabel(d.type)}</dd></div>
        <div><dt>Направление</dt><dd>{d.field}</dd></div>
        <div><dt>Язык</dt><dd>{language}</dd></div>
        <div><dt>Печатные листы</dt><dd>{d.print_sheets}</dd></div>
        <div><dt>Место публикации</dt><dd>{d.publication_place}</dd></div>
        <div><dt>Дата публикации</dt><dd>{displayDate(d.publication_date)}</dd></div>
        <div><dt>Первое раскрытие</dt><dd>{displayDate(date)}</dd></div>
        <div><dt>Рабочих дней до раскрытия</dt><dd>{workingDays(date)}</dd></div>
      </dl>
      {d.original_id && <p>Изменения к заявке №{d.original_id} · {d.changes}</p>}
    </section>
    <section>
      <div className="review-heading">
        <h2>Автор и соавторы</h2>
        <button type="button" className="back-button" onClick={() => edit(0, true)}>Изменить авторов</button>
      </div>
      <p><strong>{author}</strong> · {d.student ? 'Обучающийся' : 'Сотрудник'} · {d.contact}</p>
      <p>{d.author_organization}</p>
      {d.language !== 'ru' && <p>{AFFILIATION_EN}</p>}
      {d.coauthors.map((c, i) => <p className="review-coauthor" key={i}>
        <strong>{c.full_name}</strong> · {[c.organization, c.work_position, c.student && 'Обучающийся'].filter(Boolean).join(' · ')}
      </p>)}
      {allStudents(d) && <p>Научный руководитель · {d.supervisor}</p>}
      {d.editor && <p>Редактор · {d.editor}</p>}
    </section>
    <section>
      <div className="review-heading">
        <h2>Документы</h2>
        <button type="button" className="back-button" onClick={() => edit(1)}>Изменить документы</button>
      </div>
      <dl className="review-files">
        {form.files.map(f => <div key={f.id}><dt>{fileLabels[f.type]}</dt><dd>{f.name}{fileSize(f.size)}</dd></div>)}
        <div><dt>Авторская справка</dt><dd>{cert
          ? 'Версия ' + cert.version + (cert.signed_at ? ' · подписание зафиксировано' : ' · ожидает подписания')
          : form.certificates?.length ? 'Требуется новая версия' : 'Не сформирована'}</dd></div>
        <div><dt>Скан справки</dt><dd>{cert?.scan?.name || 'Не загружен'}</dd></div>
      </dl>
    </section>
    <label className="review-confirm">
      <input type="checkbox" required disabled={!!issues.length} checked={confirmed} onChange={e => onConfirm(e.target.checked)} />
      <span>Подтверждаю корректность сведений, комплектность, совпадение названий, аффилиации и наличие необходимых подписей.
        <small>После отправки изменить заявку можно только при возврате на доработку.</small>
      </span>
    </label>
  </div>;
}
