import { jsPDF } from 'jspdf';
import { Document, Packer, Paragraph, TextRun, AlignmentType, Table, TableRow, TableCell, BorderStyle } from 'docx';
import { typeLabel, allStudents, AFFILIATION_EN } from './authorRules';
import type { WizardData } from '../types';

const heading = 'АВТОРСКАЯ СПРАВКА';
const declaration = [
  'не содержится сведения, составляющие государственную тайну, служебную или коммерческую тайну, препятствующих открытой публикации.',
  'Сообщаю, что мне известно о персональной ответственности автора за разглашение сведений составляющих государственную тайну, подлежащих защите законами РФ о защите объектов интеллектуальной собственности.',
  'В предлагаемом к опубликованию тексте нет данных по незащищенным объектам интеллектуальной собственности других авторов.',
  'Согласен на использование результатов своей работы безвозмездно в АНОО ВО «Университет «Сириус»» для учебного процесса (в части, не противоречащей условиям договора или соглашения о предоставлении гранта/субсидии).',
];
const signatureDate = '«___»__________________20___ г.';
const widths = [64, 46, 65];

export interface CertificateData {
  version: number;
  material_type: string;
  title: string;
  title_foreign?: string;
  language: string;
  authors: Array<{ full_name: string; organization: string }>;
  supervisor?: { full_name: string; organization: string };
  printed_sheets: string;
  field: string;
  publication_place: string;
  publication_date: string;
}

export interface ConclusionData {
  form_id: number;
  title: string;
  field: string;
  version: number;
  content: string;
  registration?: string;
  confirmed_by: string;
  confirmed_at: string;
}

function certificateFields(data: CertificateData) {
  const names = data.authors.map(a => a.full_name + (a.organization ? ' (' + a.organization + ')' : ''));
  const titles = [data.title_foreign, data.title].filter(Boolean).map(title => '«' + title + '»').join(' / ');
  const material = typeLabel(data.material_type).toLowerCase();
  const coauthors = names.length > 1 ? '; соавторы — ' + names.slice(1).join('; ') : '';
  const sheets = data.printed_sheets.replace('.', ',').replace(/(,\d*?)0+$/, '$1').replace(/,$/, '');
  const unit = sheets.includes(',') || (sheets.endsWith('1') && !sheets.endsWith('11')) ? 'листа' : 'листов';
  const paragraphs = [
    { text: 'Я, ' + names[0] + ',' },
    { text: '(Ф.И.О.)', hint: true },
    { text: 'автор материала ' + titles + ' (' + material + coauthors + '),' },
    { text: '(наименование материалов (диссертация, автореферат и т.п.)', hint: true },
    { text: 'в количестве ' + sheets + ' ' + unit + ', подтверждаю, что в представленных материалах, ' +
      'предназначенных для опубликования в ' + (data.publication_place || '______________________') + ',' },
    { text: '(опубликования в журнале (указать название журнала и название издательства), сборнике тезисов/материалов конференции (указать полное название конференции), представления к защите в диссертационный совет и т.п.)', hint: true },
    ...declaration.map((text, index) => ({ text, hint: false, indent: index > 0 })),
  ];
  const signatures = [['Автор', '______________', '________________']];
  if (data.supervisor) {
    signatures.push(['Научный руководитель', '______________', '________________']);
  }
  return { paragraphs, signatures };
}

function signatureHints(role: string) {
  return [role === 'Научный руководитель' ? '(в случае, если автор является обучающимся)' : '',
    'Личная подпись', 'Ф.И.О.'];
}

// Кэш base64 шрифта Roboto
let cachedFontBase64: string | null = null;

async function loadRobotoBase64(): Promise<string> {
  if (cachedFontBase64) return cachedFontBase64;

  const resp = await fetch(new URL('../Roboto-Regular.ttf', import.meta.url));
  if (!resp.ok) throw Error('Не удалось загрузить шрифт PDF. Повторите попытку');
  const arrayBuffer = await resp.arrayBuffer();

  let binary = '';
  const bytes = new Uint8Array(arrayBuffer);
  const chunkSize = 0x8000;
  for (let i = 0; i < bytes.length; i += chunkSize) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunkSize));
  }
  cachedFontBase64 = btoa(binary);
  return cachedFontBase64;
}

export async function generatePDFAsync(data: CertificateData): Promise<Blob> {
  const fontBase64 = await loadRobotoBase64();
  const doc = new jsPDF({ unit: 'mm', format: 'a4' });

  doc.addFileToVFS('Roboto-Regular.ttf', fontBase64);
  doc.addFont('Roboto-Regular.ttf', 'Roboto', 'normal');
  doc.setFont('Roboto');

  const { paragraphs, signatures } = certificateFields(data);
  const mid = 107.5;
  doc.setFontSize(14);
  doc.text(heading, mid, 23, { align: 'center' });
  let y = 35;
  function fit(height: number) {
    if (y + height > 282) {
      doc.addPage();
      y = 16;
    }
  }
  for (const paragraph of paragraphs) {
    const indent = 'indent' in paragraph && paragraph.indent ? 12.5 : 0;
    doc.setFontSize(paragraph.hint ? 10 : 12);
    const leading = paragraph.hint ? 4.5 : 5.7;
    const lines: string[] = doc.splitTextToSize(paragraph.text, 175 - indent);
    if (lines.length * leading < 260) fit(lines.length * leading);
    for (const [index, line] of lines.entries()) {
      fit(leading);
      if (paragraph.hint) doc.text(line, mid, y, { align: 'center' });
      else doc.text(line, 20 + (index ? 0 : indent), y);
      y += leading;
    }
    if (paragraph.hint) y += 2;
  }
  for (const row of signatures) {
    const hints = signatureHints(row[0]);
    doc.setFontSize(12);
    const lines = row.map((value, i) => doc.splitTextToSize(value, widths[i] - 3) as string[]);
    doc.setFontSize(10);
    const captions = hints.map((hint, i) => doc.splitTextToSize(hint, widths[i] - 3) as string[]);
    const height = 6 + Math.max(...lines.map((l, i) => l.length * 5 + captions[i].length * 4.5));
    fit(height + (row[0] === 'Научный руководитель' ? 12 : 0));
    let x = 20;
    lines.forEach((value, i) => {
      const anchor = x + (i ? widths[i] / 2 : 0);
      const align = i ? 'center' : 'left';
      doc.setFontSize(12);
      doc.text(value, anchor, y + 6, { align });
      doc.setFontSize(10);
      doc.text(captions[i], anchor, y + 6 + value.length * 5, { align });
      x += widths[i];
    });
    y += height;
  }
  doc.setFontSize(12);
  doc.text(signatureDate, 20, y + 9);

  return doc.output('blob');
}

export async function generateDOCX(data: CertificateData): Promise<Blob> {
  const { paragraphs, signatures } = certificateFields(data);
  const mm = (value: number) => Math.round(value * 1440 / 25.4);
  const run = (text: string, size = 28) => new TextRun({ text, size, font: 'Times New Roman' });
  const none = { style: BorderStyle.NONE, size: 0, color: 'auto' };
  const doc = new Document({
    sections: [{
      properties: { page: {
        size: { width: mm(210), height: mm(297) },
        margin: { left: mm(20), right: mm(15), top: mm(10), bottom: mm(15) },
      } },
      children: [
        new Paragraph({ alignment: AlignmentType.CENTER, children: [run(heading)], spacing: { before: 520, after: 360 } }),
        ...paragraphs.map(p => new Paragraph({
          alignment: p.hint ? AlignmentType.CENTER : AlignmentType.JUSTIFIED,
          children: [run(p.text, p.hint ? 22 : 28)],
          indent: 'indent' in p && p.indent ? { firstLine: mm(12.5) } : undefined,
          spacing: { after: p.hint ? 80 : 0 }, keepLines: true,
        })),
        new Table({
          columnWidths: widths.map(mm),
          borders: { top: none, bottom: none, left: none, right: none, insideHorizontal: none, insideVertical: none },
          rows: signatures.map(row => new TableRow({
            cantSplit: true,
            children: row.map((text, index) => {
              const alignment = index ? AlignmentType.CENTER : AlignmentType.LEFT;
              return new TableCell({ children: [
                new Paragraph({ alignment, children: [run(text, 26)], spacing: { before: 300, after: 0 } }),
                new Paragraph({ alignment, children: [run(signatureHints(row[0])[index], 20)], spacing: { after: 0 } }),
              ] });
            }),
          })),
        }),
        new Paragraph({ children: [run(signatureDate)], spacing: { before: 440 } }),
      ],
    }],
  });

  return Packer.toBlob(doc);
}

// ─── Заключение (AUT-07) ─────────────────────────────────────

export async function generateConclusionPDFAsync(data: ConclusionData): Promise<Blob> {
  const fontBase64 = await loadRobotoBase64();
  const doc = new jsPDF({ unit: 'mm', format: 'a4' });

  doc.addFileToVFS('Roboto-Regular.ttf', fontBase64);
  doc.addFont('Roboto-Regular.ttf', 'Roboto', 'normal');
  doc.setFont('Roboto');

  const pageWidth = doc.internal.pageSize.getWidth();
  let y = 15;

  doc.setFontSize(9);
  doc.setTextColor(138, 148, 166);
  doc.text('Научно-технологический университет «Сириус»', pageWidth / 2, y, { align: 'center' });
  y += 10;

  doc.setFontSize(16);
  doc.setTextColor(26, 26, 46);
  doc.text(data.registration ? 'ЭКСПЕРТНОЕ ЗАКЛЮЧЕНИЕ • ПРОЕКТ' : 'ЭКСПЕРТНОЕ ЗАКЛЮЧЕНИЕ', pageWidth / 2, y, { align: 'center' });
  y += 4;

  doc.setDrawColor(75, 190, 207);
  doc.setLineWidth(0.5);
  doc.line(20, y, pageWidth - 20, y);
  y += 10;

  doc.setFontSize(11);
  doc.setTextColor(26, 26, 46);
  doc.text(`Заявка №${data.form_id}`, 20, y);
  y += 6;
  for (const line of doc.splitTextToSize('Название: ' + data.title, pageWidth - 40)) {
    if (y > 255) { doc.addPage(); y = 20; }
    doc.text(line, 20, y);
    y += 6;
  }
  doc.text(`Направление: ${data.field}`, 20, y);
  y += 6;
  doc.text(`Версия: ${data.version}`, 20, y);
  y += 10;

  const contentLines = doc.splitTextToSize(data.content, pageWidth - 40);
  contentLines.forEach((line: string) => {
    if (y > 270) {
      doc.addPage();
      y = 20;
    }
    doc.text(line, 20, y);
    y += 6;
  });

  if (y > 232) { doc.addPage(); y = 20; }
  y += 10;
  doc.setFontSize(10);
  doc.setTextColor(138, 148, 166);
  doc.text(data.registration ? 'На подписании • ' + data.registration : 'Утверждено: ' + data.confirmed_by, 20, y);
  y += 5;
  if (!data.registration) doc.text(`Дата утверждения: ${new Date(data.confirmed_at).toLocaleString('ru')}`, 20, y);

  y += 10;
  doc.setFontSize(9);
  doc.setTextColor(180, 35, 24);
  const warning =
    'Экспертное заключение о запрете или ограничениях не является разрешением на публикацию.';
  const warningLines = doc.splitTextToSize(warning, pageWidth - 40);
  doc.text(warningLines, 20, y);

  return doc.output('blob');
}

export async function generateConclusionDOCX(data: ConclusionData): Promise<Blob> {
  const doc = new Document({
    sections: [
      {
        children: [
          new Paragraph({
            alignment: AlignmentType.CENTER,
            children: [new TextRun({ text: data.registration ? 'ЭКСПЕРТНОЕ ЗАКЛЮЧЕНИЕ • ПРОЕКТ' : 'ЭКСПЕРТНОЕ ЗАКЛЮЧЕНИЕ', bold: true, size: 32 })],
          }),
          new Paragraph({ text: '' }),
          new Paragraph({ children: [new TextRun({ text: `Заявка №${data.form_id}`, bold: true })] }),
          new Paragraph({ text: `Название: ${data.title}` }),
          new Paragraph({ text: `Направление: ${data.field}` }),
          new Paragraph({ text: `Версия: ${data.version}` }),
          new Paragraph({ text: '' }),
          ...data.content.split('\n').map((line) => new Paragraph({ text: line })),
          new Paragraph({ text: '' }),
          ...(data.registration ? [new Paragraph({ text: 'На подписании • ' + data.registration })] : [
          new Paragraph({ children: [new TextRun({ text: `Утверждено: ${data.confirmed_by}`, italics: true })] }),
          new Paragraph({
            children: [
              new TextRun({
                text: `Дата утверждения: ${new Date(data.confirmed_at).toLocaleString('ru')}`,
                italics: true,
              }),
            ],
          })]),
          new Paragraph({ text: '' }),
          new Paragraph({
            children: [
              new TextRun({
                text: 'Экспертное заключение о запрете или ограничениях не является разрешением на публикацию.',
                color: 'b42318',
                bold: true,
              }),
            ],
          }),
        ],
      },
    ],
  });

  return Packer.toBlob(doc);
}

export function buildCertificateData(
  wizard: WizardData,
  authorFullName: string,
  version: number,
): CertificateData {
  const authors = [
    { full_name: authorFullName, organization: wizard.author_organization + (wizard.language === 'ru' ? '' : ' / ' + AFFILIATION_EN) },
    ...wizard.coauthors.map((c) => ({
      full_name: c.full_name,
      organization: c.organization,
    })),
  ];

  return {
    version,
    supervisor: allStudents(wizard) ? { full_name: wizard.supervisor, organization: wizard.author_organization } : undefined,
    material_type: wizard.type,
    title: wizard.language === 'ru' ? wizard.title : wizard.russian_title,
    title_foreign: wizard.language !== 'ru' ? wizard.title : undefined,
    language: wizard.language,
    authors,
    printed_sheets: wizard.print_sheets,
    field: wizard.field,
    publication_place: wizard.publication_place,
    publication_date: wizard.publication_date,
  };
}
