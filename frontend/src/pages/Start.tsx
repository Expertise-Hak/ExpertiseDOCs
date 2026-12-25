import type { ReactNode } from 'react';
import './start.css';

const stages = [
  ['Подайте заявку', 'Укажите авторов, сведения о материале и дату первого раскрытия. Приложите документы.'],
  ['Следите за проверкой', 'Секретарь проверит комплект. Если потребуются исправления, вы увидите причину в заявке.'],
  ['Узнайте решение', 'После экспертизы проверьте статус заявки и условия публикации в заключении комиссии.'],
];

function Wave() {
  return <svg className="start-wave" viewBox="0 0 1440 280" preserveAspectRatio="none" aria-hidden="true">
    <defs>
      <linearGradient id="wave-ink">
        <stop stopColor="#297eb5" /><stop offset=".35" stopColor="#26b8c6" />
        <stop offset=".65" stopColor="#267db5" /><stop offset="1" stopColor="#30b6cb" />
      </linearGradient>
    </defs>
    <g fill="none" stroke="url(#wave-ink)" strokeWidth="1.1">
      {Array.from({ length: 42 }, (_, i) =>
        <path key={i} d={`M-20 ${35+i*4} C245 ${55+i*6} 320 ${315-i*6} 630 ${180-i*2.7} S1050 ${-80+i*9} 1460 ${135-i*3}`} />)}
    </g>
  </svg>;
}

function goToSection(id: string) {
  const section = document.getElementById(id);
  section?.focus({ preventScroll: true });
  section?.scrollIntoView({ block: 'start' });
}

export function Start({ children }: { children: ReactNode }) {
  return <main className="start">
    <header className="start-bar start-inner">
      <img width="154" height="57" src="/sirius-university-logo.svg" alt="Научно-технологический университет «Сириус»" />
      <nav aria-label="Информация о подаче">
        <button type="button" onClick={() => goToSection('process')}>Как проходит экспертиза</button>
        <button type="button" onClick={() => goToSection('documents')}>Что подготовить</button>
      </nav>
    </header>
    <div className="start-hero">
      <Wave />
      <div className="start-inner start-layout">
        <div className="start-intro">
          <h1>Экспертиза<br />материалов</h1>
          <p>Подайте статью, тезисы или презентацию на проверку перед открытой публикацией.</p>
          <div className="start-date">
            <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" aria-hidden="true">
              <rect x="3" y="5" width="18" height="16" rx="3"/><path d="M7 3v4m10-4v4M3 10h18m-14 5h3m4 0h3"/>
            </svg>
            <span>Подайте заявку не позднее чем <strong>за 15 рабочих дней</strong><br className="start-break" /> до первого раскрытия материала третьим лицам.</span>
          </div>
        </div>
        <div id="account" tabIndex={-1}>{children}</div>
      </div>
    </div>
    <div className="start-inner start-guide">
      <section id="process" tabIndex={-1}>
        <h2>Как проходит экспертиза</h2>
        <ol>{stages.map(([title, detail], i) => <li key={title}>
          <span aria-hidden="true">0{i+1}</span><h3>{title}</h3><p>{detail}</p>
        </li>)}</ol>
      </section>
      <section id="documents" tabIndex={-1}>
        <h2>Что подготовить</h2>
        <details open><summary>Материал и авторская справка</summary>
          <p>Приложите материал в формате Word (.doc или .docx). Сформируйте авторскую справку в заявке, подпишите её и загрузите скан.</p>
        </details>
        <details><summary>Если материал на иностранном языке</summary>
          <p>Дополнительно приложите реферат на русском языке с переводом названия и инициалами всех авторов.</p>
        </details>
        <button type="button" className="back-button" onClick={() => goToSection('account')}>К форме входа или регистрации ↑</button>
      </section>
    </div>
  </main>;
}
