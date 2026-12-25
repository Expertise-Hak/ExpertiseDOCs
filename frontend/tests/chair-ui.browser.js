// Run from the login screen on a disposable Vite origin. Only the fixture files are generated in code.
import { secretaryApi } from '../src/api/secretary';
import { USE_MOCK } from '../src/api/client';
import { generateConclusionDOCX, generateConclusionPDFAsync } from '../src/api/certificate';

export async function testChairUI(withAdmin = false) {
  if (!USE_MOCK || (await indexedDB.databases()).length || !document.querySelector('.login-card'))
    throw Error('Use an empty mock test origin');
  const title = 'Учебная заявка КВЭК';
  const pause = () => new Promise(resolve => setTimeout(resolve, 40));
  const all = selector => [...document.querySelectorAll(selector)];
  const visible = text => document.body.innerText.includes(text);
  async function until(fn, label) {
    for (let i=0;i<200;i++) {
      await pause();
      const result = fn();
      if (result) return result;
    }
    throw Error('UI timeout — ' + label);
  }
  const expect = text => until(()=>visible(text),text);
  async function click(text) {
    const button = await until(()=>all('button:enabled').find(b=>b.textContent.includes(text)),text);
    button.click();
    await pause();
  }
  async function fill(selector,value,index=0) {
    const field = await until(()=>all(selector)[index],selector);
    Object.getOwnPropertyDescriptor(Object.getPrototypeOf(field),'value').set.call(field,value);
    field.dispatchEvent(new Event(field.tagName==='SELECT'?'change':'input',{bubbles:true}));
    await pause();
  }
  async function upload(index,blob,name) {
    const field = await until(()=>all('input[type=file]:enabled')[index],name);
    const files = new DataTransfer();
    files.items.add(new File([blob],name));
    field.files = files.files;
    field.dispatchEvent(new Event('change',{bubbles:true}));
    await expect(name);
  }
  const login = async account => { await click('выбрать аккаунт'); await click(account+'@example.com'); };
  const logout = async () => { await click('Выйти'); await expect('Вход в систему'); };
  const open = async account => { await login(account); await click(title); };
  const tick = async (index=0) => {
    const el = await until(()=>all('input[type=checkbox]:enabled')[index],'checkbox');
    el.click();
    await pause();
  };
  const confirm = window.confirm;
  let consent = true;
  window.confirm = () => consent;
  try {
    if (withAdmin) {
      await login('admin');
      await click('Добавить пользователя');
      await fill('form input[type=email]','bad');
      await click('Сохранить');
      await expect('Укажите ФИО');
      await expect('Введите адрес');
      await fill('form input[required]','Иванов Семён');
      await fill('form input[type=email]','new@example.com');
      if (all('form [aria-invalid=true]').length) throw Error('validation not cleared');
      await click('Сохранить');
      await expect('new@example.com');
      await fill('input[type=search]','new@');
      if (all('tbody tr').length!==1) throw Error('search');
      await click('Изменить');
      await fill('form select','expert');
      await click('Сохранить');
      await expect('Изменения сохранены');
      await click('Маршруты');
      await click('Изменить');
      await fill('form input[type=number]','4',1);
      await click('Сохранить');
      await expect('Кворум должен быть целым');
      await fill('form input[type=number]','3',1);
      await click('Сохранить');
      await expect('минимум 3, кворум 3');
      await click('Справочники');
      await fill('select','template');
      await expect('Маршрут А');
      await click('Изменить');
      await fill('form textarea','Новый вводный текст для маршрута А');
      await click('Сохранить');
      await expect('Новый вводный текст');
      await logout();
      await login('new');
      await expect('Эксперт');
      await logout();
    }
    const data = {form_id:0,version:1,content:'Учебный пример',field:'Демо',title,
      confirmed_by:'Учебный пользователь',confirmed_at:new Date().toISOString()};
    const word = await generateConclusionDOCX(data);
    const scan = await generateConclusionPDFAsync(data);
    await login('author');
    await click('Новая заявка');
    await fill('select','article');
    await fill('input[placeholder="Название материала"]',title);
    await fill('select','Математическая робототехника',2);
    await fill('input[inputmode=decimal]','1.5');
    await fill('input[placeholder^="Журнал"]','Учебный журнал');
    await fill('[data-date]','15.04.2032');
    await fill('input[type=email]','test@sirius.ru');
    await click('Далее');
    await upload(0,word,'example.docx');
    await click('Сформировать справку');
    await until(()=>document.querySelector('.certificate-preview[src^="blob:"]'),'certificate PDF preview');
    for (const extension of ['PDF', 'DOCX']) {
      if (!all('.certificate-actions button').some(b => b.textContent === 'Скачать ' + extension))
        throw Error('Missing certificate download: ' + extension);
    }
    await tick();
    await click('Зафиксировать подписание');
    await upload(1,scan,'example.pdf');
    await click('Далее');
    await expect('Проверка и отправка');
    if (all('.wizard-step').length !== 3 || !visible('Отправить заявку') || visible('Далее →'))
      throw Error('Expected the combined final step');
    await click('Изменить авторов');
    await until(()=>document.activeElement?.textContent === 'Автор и соавторы', 'authors focus');
    if (all('[placeholder="Название материала"]')[0].value !== title) throw Error('Lost review data');
    await click('Далее');
    await expect('example.pdf');
    await click('Далее');
    await expect('Проверка и отправка');
    await until(()=>document.querySelector('.review-confirm input:enabled'),'confirmation');
    await tick();
    await click('Отправить заявку');
    await expect('На проверке');
    await logout();
    await open('secretary');
    await expect('Проверка комплекта');
    const accept = () => all('button').find(b => b.textContent==='Принять заявку');
    const boxes = () => all('.sec-check:not(.sec-divider) input');
    const note = () => document.querySelector('.request-card textarea');
    await tick();
    await fill('.request-card textarea','Начата проверка');
    if (!accept().disabled) throw Error('partial checklist accepted');
    await click('Сохранить проверку');
    await expect('Сохранена проверка');
    await logout();
    await open('secretary');
    await expect('Проверка комплекта');
    if (!boxes()[0].checked || note().value!=='Начата проверка') throw Error('partial not restored');
    for (const box of boxes().slice(1)) { box.click(); await pause(); }
    if (accept().disabled) throw Error('manual save or paper required');
    await tick();
    if (!accept().disabled) throw Error('unchecked item allowed');
    await tick();
    await fill('.request-card textarea','Готово к приёму');
    const execute = secretaryApi.execute;
    let attempts = 0;
    try {
      secretaryApi.execute = async () => {
        attempts++;
        await pause();
        throw Error('Тестовый сбой приёма');
      };
      consent = false;
      await click('Принять заявку');
      if (attempts) throw Error('confirmation bypassed');
      consent = true;
      accept().click();
      accept().click();
      await expect('Тестовый сбой приёма');
      if (attempts!==1 || visible('Принята заявка') || note().value!=='Готово к приёму' ||
        boxes().some(box=>!box.checked)) throw Error('duplicate or lost input after failure');
    } finally { secretaryApi.execute = execute; }
    if (!withAdmin) {
      // The original two-step path must reuse the saved check without duplicating it.
      await click('Сохранить проверку');
      await expect('Сохранена проверка');
      await tick();
      if (!accept().disabled) throw Error('saved check overrides unchecked item');
      await tick();
    }
    await click('Принять заявку');
    await expect('Принята заявка');
    const history = all('details').filter(el => el.querySelector('summary')?.textContent.startsWith('Проверка v'));
    if (history.length!==2 || !history.at(-1).textContent.includes('Готово к приёму')) throw Error('inspection history');
    await click('Подтвердить маршрут');
    if (withAdmin) {
      await expect('кворум 3');
      await logout();
      await login('admin');
      await click('Справочники');
      await fill('select','field');
      await click('Изменить');
      await fill('form textarea','Математическая робототехника КВЭК');
      await click('Сохранить');
      await expect('Изменения сохранены');
      await logout();
      await open('secretary');
      await expect('Подтвердить маршрут');
      if (visible('Назначить комиссию')) throw Error('unconfirmed direction');
      await click('Подтвердить маршрут');
      await expect('кворум 3');
    }
    await click('Назначить комиссию');
    await expect('Мнения комиссии');
    await logout();
    for (const id of [11,12,14]) {
      await open('expert'+id);
      await expect('Мотивированное мнение');
      if (!!document.querySelector('.chair-panel') !== (id===11)) throw Error('chair permission');
      await click('example.docx');
      await until(()=>document.querySelector('.word-preview'),'preview');
      await tick(2);
      await fill('select','В');
      await fill('textarea','Учебное обоснование ограничения');
      [...document.querySelectorAll('label.sec-check')]
        .find(label => label.textContent.includes('Я проверил разметку')).querySelector('input').click();
      await click('Подписать мнение');
      await expect('Ваше подписанное мнение');
      await logout();
    }
    await open('secretary');
    await expect('Регистрация экспертного заключения');
    await fill('input[maxlength="50"]','UI-31');
    await fill('[data-date]','31.02.2027');
    await click('Сформировать PDF и DOCX');
    await expect('Такой даты не существует');
    const number = document.querySelector('input[maxlength="50"]');
    const date = document.querySelector('[data-date]').closest('.date-control');
    const numberBox = number.getBoundingClientRect();
    const dateBox = date.getBoundingClientRect();
    if (number.value!=='UI-31' || (innerWidth>=768 && (numberBox.top!==dateBox.top || numberBox.bottom!==dateBox.bottom)))
      throw Error('registration alignment or number');
    await fill('[data-date]','23.12.2026');
    await fill('textarea','Публикация запрещена');
    await click('Сформировать PDF и DOCX');
    await expect('Подписание ЭЗ');
    await logout();
    await open('author');
    await expect('На подписании');
    if (visible('Скачать PDF')) throw Error('premature approved copy');
    await logout();
    for (const id of [11,12,14]) {
      await open('expert'+id);
      await expect('Подписать ЭЗ');
      if (withAdmin) await expect('Новый вводный текст для маршрута А');
      if (id===11 && !document.querySelector('.chair-panel button:disabled')) throw Error('missing signature guard');
      await click('Подписать ЭЗ');
      await expect('Ваша подпись');
      await logout();
    }
    await open('expert11');
    await expect('Подписи ЭЗ v1 · 3 из 3');
    await expect('Кворум достигнут');
    consent = false;
    await click('Утвердить ЭЗ');
    await expect('На подписании');
    consent = true;
    await click('Утвердить ЭЗ');
    await expect('утверждено');
    await logout();
    await open('author');
    await expect('Завершена');
    await expect('Запретить публикацию');
    await expect('Скачать PDF');
    await logout();
    await open('secretary');
    await click('Ручная выдача');
    await expect('Выдачу отметил');
    await logout();
    await open('author');
    await expect('Ручная выдача');
    if (withAdmin) {
      await logout();
      await login('admin');
      await click('Журнал аудита');
      await expect('Утверждено ЭЗ');
      await expect('Ручная выдача');
      if (visible(title) || visible('Учебное обоснование')) throw Error('material in audit');
      await logout();
      await open('author');
      await expect('Ручная выдача');
    }
    return 'UI passed — submission, appointment, opinions, registration, signatures, cancellation, approval, restriction and delivery';
  } finally { window.confirm = confirm; }
}
