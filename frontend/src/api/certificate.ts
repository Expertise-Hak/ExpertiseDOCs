import { jsPDF } from 'jspdf';
import { Document, Packer, Paragraph, TextRun, AlignmentType } from 'docx';
import type { WizardData } from '../types';

const MATERIAL_TYPE_LABELS: Record<string, string> = {
  article: 'Статья',
  thesis: 'Тезисы',
  presentation: 'Презентационный материал',
};

const LANGUAGE_LABELS: Record<string, string> = {
  ru: 'Русский',
  en: 'Английский',
};

export interface CertificateData {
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
  confirmed_by: string;
  confirmed_at: string;
}

function buildLines(data: CertificateData): string[] {
  const lines: string[] = [];
  lines.push('АВТОРСКАЯ СПРАВКА');
  lines.push('');
  lines.push(`Вид материала: ${MATERIAL_TYPE_LABELS[data.material_type] ?? data.material_type}`);
  lines.push(`Название: ${data.title}`);
  if (data.title_foreign) {
    lines.push(`Title (foreign): ${data.title_foreign}`);
  }
  lines.push(`Язык: ${LANGUAGE_LABELS[data.language] ?? data.language}`);
  lines.push(`Направление: ${data.field}`);
  lines.push(`Место публикации: ${data.publication_place}`);
  lines.push(`Дата публикации: ${data.publication_date}`);
  lines.push(`Количество печатных листов: ${data.printed_sheets}`);
  lines.push('');
  lines.push('Авторы:');
  data.authors.forEach((a, i) => {
    lines.push(`  ${i + 1}. ${a.full_name} (${a.organization})`);
  });
  if (data.supervisor) {
    lines.push('');
    lines.push('Научный руководитель:');
    lines.push(`  ${data.supervisor.full_name} (${data.supervisor.organization})`);
  }
  lines.push('');
  lines.push('Подпись автора: _________________');
  if (data.supervisor) {
    lines.push('Подпись научного руководителя: _________________');
  }
  lines.push('');
  lines.push(`Дата формирования: ${new Date().toLocaleString('ru')}`);
  return lines;
}

// Кэш base64 шрифта Roboto
let cachedFontBase64: string | null = null;

async function loadRobotoBase64(): Promise<string> {
  if (cachedFontBase64) return cachedFontBase64;

  const ttfUrl = 'https://cdn.jsdelivr.net/gh/googlefonts/roboto@main/src/hinted/Roboto-Regular.ttf';
  const resp = await fetch(ttfUrl);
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

  const pageWidth = doc.internal.pageSize.getWidth();
  let y = 15;

  doc.setFontSize(9);
  doc.setTextColor(138, 148, 166);
  doc.text('Научно-технологический университет «Сириус»', pageWidth / 2, y, { align: 'center' });
  y += 10;

  doc.setFontSize(16);
  doc.setTextColor(26, 26, 46);
  doc.text('АВТОРСКАЯ СПРАВКА', pageWidth / 2, y, { align: 'center' });
  y += 4;

  doc.setDrawColor(75, 190, 207);
  doc.setLineWidth(0.5);
  doc.line(20, y, pageWidth - 20, y);
  y += 10;

  const fields: Array<[string, string]> = [
    ['Вид материала', MATERIAL_TYPE_LABELS[data.material_type] ?? data.material_type],
    ['Название', data.title],
    ['Язык', LANGUAGE_LABELS[data.language] ?? data.language],
    ['Направление', data.field],
    ['Место публикации', data.publication_place],
    ['Дата публикации', data.publication_date],
    ['Количество печатных листов', data.printed_sheets],
  ];

  fields.forEach(([label, value]) => {
    if (y > 270) {
      doc.addPage();
      y = 20;
    }
    doc.setFontSize(9);
    doc.setTextColor(138, 148, 166);
    doc.text(label + ':', 20, y);

    doc.setFontSize(11);
    doc.setTextColor(26, 26, 46);
    const valueLines = doc.splitTextToSize(value || '—', pageWidth - 20 - 80);
    doc.text(valueLines, 80, y);
    y += Math.max(7, valueLines.length * 5 + 2);
  });

  y += 6;

  doc.setFontSize(12);
  doc.setTextColor(26, 26, 46);
  doc.text('Авторы:', 20, y);
  y += 7;

  data.authors.forEach((a, i) => {
    if (y > 270) {
      doc.addPage();
      y = 20;
    }
    doc.setFontSize(11);
    doc.text(`${i + 1}. ${a.full_name}`, 25, y);
    y += 5;
    doc.setFontSize(9);
    doc.setTextColor(138, 148, 166);
    doc.text(`   ${a.organization}`, 25, y);
    y += 7;
    doc.setTextColor(26, 26, 46);
  });

  if (data.supervisor) {
    if (y > 260) {
      doc.addPage();
      y = 20;
    }
    y += 4;
    doc.setFontSize(12);
    doc.text('Научный руководитель:', 20, y);
    y += 7;
    doc.setFontSize(11);
    doc.text(data.supervisor.full_name, 25, y);
    y += 5;
    doc.setFontSize(9);
    doc.setTextColor(138, 148, 166);
    doc.text(`   ${data.supervisor.organization}`, 25, y);
    y += 7;
    doc.setTextColor(26, 26, 46);
  }

  y += 10;
  doc.setFontSize(11);
  doc.text('Подпись автора: _________________', 20, y);
  y += 8;
  if (data.supervisor) {
    doc.text('Подпись научного руководителя: _________________', 20, y);
  }

  const pageHeight = doc.internal.pageSize.getHeight();
  doc.setFontSize(8);
  doc.setTextColor(160, 170, 184);
  doc.text(`Сформировано: ${new Date().toLocaleString('ru')}`, pageWidth / 2, pageHeight - 10, {
    align: 'center',
  });

  return doc.output('blob');
}

export async function generateDOCX(data: CertificateData): Promise<Blob> {
  const lines = buildLines(data);
  const paragraphs = lines.map(
    (line) =>
      new Paragraph({
        alignment: line.startsWith('АВТОРСКАЯ') ? AlignmentType.CENTER : AlignmentType.LEFT,
        children: [
          new TextRun({
            text: line,
            bold: line.startsWith('АВТОРСКАЯ') || line.endsWith(':'),
            size: line.startsWith('АВТОРСКАЯ') ? 32 : 22,
          }),
        ],
      }),
  );

  const doc = new Document({
    sections: [{ children: paragraphs }],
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
  doc.text('ЭКСПЕРТНОЕ ЗАКЛЮЧЕНИЕ', pageWidth / 2, y, { align: 'center' });
  y += 4;

  doc.setDrawColor(75, 190, 207);
  doc.setLineWidth(0.5);
  doc.line(20, y, pageWidth - 20, y);
  y += 10;

  doc.setFontSize(11);
  doc.setTextColor(26, 26, 46);
  doc.text(`Заявка №${data.form_id}`, 20, y);
  y += 6;
  doc.text(`Название: ${data.title}`, 20, y);
  y += 6;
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

  y += 10;
  doc.setFontSize(10);
  doc.setTextColor(138, 148, 166);
  doc.text(`Утверждено: ${data.confirmed_by}`, 20, y);
  y += 5;
  doc.text(`Дата утверждения: ${new Date(data.confirmed_at).toLocaleString('ru')}`, 20, y);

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
            children: [new TextRun({ text: 'ЭКСПЕРТНОЕ ЗАКЛЮЧЕНИЕ', bold: true, size: 32 })],
          }),
          new Paragraph({ text: '' }),
          new Paragraph({ children: [new TextRun({ text: `Заявка №${data.form_id}`, bold: true })] }),
          new Paragraph({ text: `Название: ${data.title}` }),
          new Paragraph({ text: `Направление: ${data.field}` }),
          new Paragraph({ text: `Версия: ${data.version}` }),
          new Paragraph({ text: '' }),
          ...data.content.split('\n').map((line) => new Paragraph({ text: line })),
          new Paragraph({ text: '' }),
          new Paragraph({ children: [new TextRun({ text: `Утверждено: ${data.confirmed_by}`, italics: true })] }),
          new Paragraph({
            children: [
              new TextRun({
                text: `Дата утверждения: ${new Date(data.confirmed_at).toLocaleString('ru')}`,
                italics: true,
              }),
            ],
          }),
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

export function downloadBlob(blob: Blob, filename: string) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}

export function buildCertificateData(
  wizard: WizardData,
  authorFullName: string,
): CertificateData {
  const authors = [
    { full_name: authorFullName, organization: 'Университет «Сириус»' },
    ...wizard.coauthors.map((c) => ({
      full_name: c.full_name,
      organization: c.organization,
    })),
  ];

  return {
    material_type: wizard.type,
    title: wizard.title,
    title_foreign: wizard.language !== 'ru' ? wizard.title : undefined,
    language: wizard.language,
    authors,
    printed_sheets: wizard.printed_sheets || '—',
    field: wizard.field,
    publication_place: wizard.publication_place,
    publication_date: wizard.publication_date,
  };
}