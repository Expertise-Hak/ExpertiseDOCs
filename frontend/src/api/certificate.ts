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

// Кэш base64 шрифта
let cachedFontBase64: string | null = null;

async function loadRobotoBase64(): Promise<string> {
  if (cachedFontBase64) return cachedFontBase64;

  // Берём обычный TTF Roboto с CDN (поддерживает кириллицу)
  const url = 'https://cdn.jsdelivr.net/npm/@fontsource/roboto@5.0.8/files/roboto-cyrillic-400-normal.woff';
  // jsPDF ждёт TTF, поэтому возьмём TTF с GitHub (или другой источник)
  // Используем надёжный CDN с TTF:
  const ttfUrl = 'https://cdn.jsdelivr.net/gh/googlefonts/roboto@main/src/hinted/Roboto-Regular.ttf';

  const resp = await fetch(ttfUrl);
  const arrayBuffer = await resp.arrayBuffer();

  // Конвертируем ArrayBuffer в base64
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

  // Шапка
  doc.setFontSize(9);
  doc.setTextColor(138, 148, 166);
  doc.text('Научно-технологический университет «Сириус»', pageWidth / 2, y, { align: 'center' });
  y += 10;

  // Заголовок
  doc.setFontSize(16);
  doc.setTextColor(26, 26, 46);
  doc.text('АВТОРСКАЯ СПРАВКА', pageWidth / 2, y, { align: 'center' });
  y += 4;

  // Линия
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

  // Авторы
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

  // Подвал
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