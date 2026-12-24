// Run from the login screen on a disposable Vite origin, like chair-ui.browser.js.
import { USE_MOCK } from '../src/api/client';
import { demoSignIn, logout } from '../src/api/auth';

const sizes = [[1920,1080],[1440,900],[1366,768],[1280,720],[1024,768],[768,1024],[375,812],[640,360,2],[320,480]];
const pause = () => new Promise(resolve => setTimeout(resolve,35));

export async function testLayout() {
  if (!USE_MOCK || (await indexedDB.databases()).length) throw Error('Use an empty mock test origin');
  const frame = document.createElement('iframe');
  frame.title = 'Проверка адаптивности';
  frame.style.cssText = 'position:fixed;inset:0;border:0;background:white';
  document.body.append(frame);
  const doc = () => frame.contentDocument;
  const one = selector => doc().querySelector(selector);
  const all = selector => Array.from(doc().querySelectorAll(selector));
  const assert = (ok,msg) => { if (!ok) throw Error(msg); };
  async function until(fn,label) {
    for(let i=0;i<120;i++) {
      await pause();
      if(fn()) return;
    }
    throw Error('timeout '+label);
  }
  async function size([width,height,zoom=1]) {
    frame.style.width = width+'px';
    frame.style.height = height+'px';
    frame.style.zoom = zoom;
    await pause();
    assert(frame.contentWindow.innerWidth===width,'viewport '+width);
  }
  async function open(who,selector) {
    await size(sizes[1]);
    if(who) await demoSignIn(who+'@example.com');
    frame.src = '/index.html?layout='+who;
    await until(()=>one(selector),selector);
    await doc().fonts.ready;
  }
  async function click(label) {
    const find = () => all('button:enabled').find(b => b.offsetWidth && b.textContent.includes(label));
    await until(find,label);
    find().click();
    await pause();
  }
  async function type(input,value) {
    Object.getOwnPropertyDescriptor(Object.getPrototypeOf(input),'value').set.call(input,value);
    input.dispatchEvent(new frame.contentWindow.Event('input',{bubbles:true}));
    await pause();
  }
  const pages = [];
  let shift = 0;
  async function check(name,selector,verify) {
    await until(()=>one(selector),name);
    await doc().fonts.ready;
    assert(doc().fonts.check('600 14px Montserrat','Экспертиза'),'font');
    for(const viewport of sizes) {
      await size(viewport);
      const root = doc().documentElement;
      const label = name+' '+viewport[0];
      if(verify) await verify(viewport[0]);
      const over = all('input:not([type=date]),textarea,select,button,table,.field-error,h1,h2,.request-card').find(el=>{
        const r = el.getBoundingClientRect();
        return r.width && (r.left < -1 || r.right > root.clientWidth+1);
      });
      assert(!over,label+' overflow '+over?.outerHTML.slice(0,120));
      assert(root.scrollWidth<=root.clientWidth,label+' page overflow '+root.scrollWidth);
    }
    pages.push(name);
    await size(sizes[1]);
  }
  async function invalid(input,text) {
    input.focus();
    await type(input,text);
    input.blur();
    await pause();
    assert(doc().getElementById(input.getAttribute('aria-describedby'))?.textContent,'message '+text);
  }
  try {
    await open('','.login-card');
    await invalid(one('#email'),'not-an-email');
    await check('login','.field-error');
    const email = one('#email');
    email.focus();
    assert(email.matches(':focus-visible') && parseFloat(frame.contentWindow.getComputedStyle(email).outlineWidth)>=2,'focus ring');
    await click('Войти');
    assert(one('#password').getAttribute('aria-invalid')==='true','empty password');
    await open('author','.request-row');
    const title = one('.request-title');
    title.textContent = 'ДлинноеНазвание'.repeat(60);
    await check('author','.request-row');
    await type(one('input[type=search]'),'несуществующееназвание');
    await check('empty','.empty-state');
    await click('Сбросить');
    await until(()=>one('.request-row'),'reset');
    await click('Новая заявка');
    await until(()=>one('[data-date]'),'wizard');
    const [first,second] = all('[data-date]');
    first.focus();
    await type(first,'31.02');
    assert(!one('.field-error'),'premature validation');
    first.blur();
    await pause();
    assert(one('.field-error').textContent==='Укажите дату полностью','unfinished');
    await type(first,'31.02.2027');
    assert(one('.field-error').textContent==='Такой даты не существует','invalid date');
    await type(first,'29.02.2032');
    assert(!one('.field-error'),'correction');
    const top = el => el.getBoundingClientRect().top + frame.contentWindow.scrollY;
    await check('wizard','[data-date]',async width=>{
      const before = top(second);
      await type(first,'01.01.2000');
      const error = one('.field-error');
      assert(error && top(error)>=top(first)+first.offsetHeight,'error position');
      if(width>=768) {
        shift = Math.max(shift,Math.abs(top(second)-before),Math.abs(top(first)-top(second)));
        assert(shift<1 && first.offsetHeight===second.offsetHeight,'date shift '+shift);
      } else assert(top(second)>=top(error)+error.offsetHeight,'overlapping message');
      await type(first,'29022032');
      assert(!one('.field-error'),'8 digits');
    });
    const [publication,disclosure] = all('input[type=date]');
    assert(publication.min && disclosure.min===publication.min && disclosure.max==='2032-02-29','picker boundaries');
    await type(publication,'2032-03-01');
    assert(first.value==='01.03.2032' && disclosure.max==='2032-03-01','calendar selection');
    await click('Далее');
    await check('wizard errors','.field-error',width=>{
      const [a,b] = all('.author-grid select');
      if(width>=768) assert(top(a)===top(b),'select alignment');
      assert(a.getAttribute('aria-invalid')==='true','required select');
    });
    await click('Авторская справка');
    await check('certificate','.certificate-card');
    await open('secretary','.request-row');
    await check('registry','.request-row');
    await click('№1');
    await check('inspection','.sec-check');
    await open('expert12','.request-row');
    await check('assignments','.request-row');
    await click('Модели роста');
    await check('opinion','.request-card');
    await open('expert11','.request-row');
    await click('Сезонная динамика');
    await check('chair','.chair-panel');
    await open('admin','table');
    await check('users','table');
    await click('Добавить пользователя');
    await invalid(one('form input[type=email]'),'bad');
    await check('create user','.field-error',width=>{
      const [a,b] = all('form input');
      if(width>=768) assert(top(a)===top(b),'email alignment');
    });
    await click('Эксперты');
    await check('experts','table');
    await click('Изменить');
    const absence = all('form select').find(el=>el.textContent.includes('Командировка'));
    absence.value = 'Отпуск';
    absence.dispatchEvent(new frame.contentWindow.Event('change',{bubbles:true}));
    await until(()=>one('form [data-date]'),'vacation dates');
    const [from,untilDate] = all('form [data-date]');
    await type(from,'20.03.2032');
    await invalid(untilDate,'19.03.2032');
    await check('absence','.field-error',width=>{
      if(width>=768) assert(top(from)===top(untilDate),'absence alignment');
    });
    await click('Справочники');
    await check('directories','table');
    await click('Маршруты');
    await check('routes','table');
    await size([375,812]);
    await click('Меню');
    assert(one('dialog[open]').contains(doc().activeElement),'drawer focus');
    await click('Журнал аудита');
    assert(!one('dialog[open]'),'drawer close');
    await invalid(one('[data-date]'),'31.04.2027');
    await check('audit','.field-error');
    await click('Сбросить');
    assert(!one('.field-error') && one('table'),'reset audit');
    return {pages:pages.length,sizes:sizes.length,shift};
  } finally { frame.remove(); await logout(); }
}
