import type { AuditRow } from './admin.interface';

const quote = (s:string) => '"' + (/^\s*[=+@-]/.test(s) ? "'" : '') + s.replace(/"/g,'""') + '"';
const xml = (s:string) => s.replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g,'')
  .replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;');

export async function exportRows(rows: AuditRow[], format: 'csv'|'xlsx') {
  const table = [['Время (UTC)','Пользователь','Действие','Объект','IP'],
    ...rows.map(r => [r.at,r.user,r.action,r.object,r.ip])];
  if (format === 'csv') return new Blob(['\uFEFF',table.map(row => row.map(quote).join(';')).join('\r\n')],
    {type:'text/csv;charset=utf-8'});
  if (format !== 'xlsx') throw Error('Выберите CSV или XLSX');
  // A single worksheet. All values are literal strings, including user-entered names.
  const { strToU8, zipSync } = await import('fflate');
  const ns = 'http://schemas.openxmlformats.org/';
  const rel = ns+'officeDocument/2006/relationships';
  const main = ns+'spreadsheetml/2006/main';
  const type = 'application/vnd.openxmlformats-officedocument.spreadsheetml.';
  const link = (kind:string, target:string) => strToU8(
    '<Relationships xmlns="'+ns+'package/2006/relationships"><Relationship Id="rId1" Type="'+rel+'/'+kind+
    '" Target="'+target+'"/></Relationships>');
  const data = table.map(row => '<row>'+row.map(value =>
    '<c t="inlineStr"><is><t>'+xml(value)+'</t></is></c>').join('')+'</row>').join('');
  const bytes = zipSync({
    '[Content_Types].xml': strToU8('<Types xmlns="'+ns+'package/2006/content-types">'+
      '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>'+
      '<Override PartName="/xl/workbook.xml" ContentType="'+type+'sheet.main+xml"/>'+
      '<Override PartName="/xl/worksheets/sheet1.xml" ContentType="'+type+'worksheet+xml"/></Types>'),
    '_rels/.rels': link('officeDocument','xl/workbook.xml'),
    'xl/workbook.xml': strToU8('<workbook xmlns="'+main+'" xmlns:r="'+rel+'"><sheets>'+
      '<sheet name="Аудит" sheetId="1" r:id="rId1"/></sheets></workbook>'),
    'xl/_rels/workbook.xml.rels': link('worksheet','worksheets/sheet1.xml'),
    'xl/worksheets/sheet1.xml': strToU8('<worksheet xmlns="'+main+'"><cols>'+
      '<col min="1" max="4" width="38" customWidth="1"/><col min="5" max="5" width="16" customWidth="1"/>'+
      '</cols><sheetData>'+data+'</sheetData></worksheet>'),
  });
  return new Blob([new Uint8Array(bytes)],{type:type+'sheet'});
}
