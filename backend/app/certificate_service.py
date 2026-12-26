from __future__ import annotations

from html import escape
from io import BytesIO
from os import environ
from pathlib import Path

from docx import Document
from docx.enum.text import WD_ALIGN_PARAGRAPH
from docx.shared import Mm, Pt
from reportlab.lib.enums import TA_CENTER, TA_JUSTIFY, TA_LEFT
from reportlab.lib.pagesizes import A4
from reportlab.lib.styles import ParagraphStyle
from reportlab.lib.units import mm
from reportlab.pdfbase import pdfmetrics
from reportlab.pdfbase.ttfonts import TTFont
from reportlab.platypus import KeepTogether, Paragraph, SimpleDocTemplate, Spacer, Table, TableStyle


MATERIAL_LABELS = {
    "article": "Статья",
    "theses": "Тезисы",
    "presentation": "Презентационный материал",
}


def normalize_material_type(value: str | None) -> str | None:
    if not value:
        return None
    normalized = " ".join(value.casefold().replace("ё", "е").split())
    aliases = {
        "article": "article",
        "статья": "article",
        "theses": "theses",
        "тезисы": "theses",
        "presentation": "presentation",
        "презентация": "presentation",
        "презентационный материал": "presentation",
    }
    return aliases.get(normalized)


def format_name_with_initials(full_name: str) -> str:
    """Return initials followed by surname; patronymic is included only when present."""
    parts = full_name.split()
    if len(parts) < 2:
        return full_name
    surname = parts[0]
    initials = " ".join(f"{part[0].upper()}." for part in parts[1:] if part)
    return f"{initials} {surname}".strip()


def _author_rows(form, user, coauthors):
    rows = [(user.full_name, form.author_organization or "")]
    rows.extend((item.full_name, item.organization or "") for item in coauthors)
    return rows


def _find_cyrillic_font() -> str | None:
    candidates = (
        "/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf",
        "/usr/share/fonts/truetype/liberation/LiberationSans-Regular.ttf",
        "/usr/share/fonts/truetype/noto/NotoSans-Regular.ttf",
        "/System/Library/Fonts/Supplemental/Times New Roman.ttf",
        str(Path(environ.get("WINDIR", "C:/Windows")) / "Fonts" / "arial.ttf"),
    )
    return next((candidate for candidate in candidates if Path(candidate).is_file()), None)


# Verbatim declaration from «Авторская справка.docx». Keep the original phrasing
# in both formats; the paper signature and date must remain blank.
HEADING = "АВТОРСКАЯ СПРАВКА"
DECLARATION = (
    "не содержится сведения, составляющие государственную тайну, служебную или коммерческую тайну, препятствующих открытой публикации.",
    "Сообщаю, что мне известно о персональной ответственности автора за разглашение сведений составляющих государственную тайну, подлежащих защите законами РФ о защите объектов интеллектуальной собственности.",
    "В предлагаемом к опубликованию тексте нет данных по незащищенным объектам интеллектуальной собственности других авторов.",
    "Согласен на использование результатов своей работы безвозмездно в АНОО ВО «Университет «Сириус»» для учебного процесса (в части, не противоречащей условиям договора или соглашения о предоставлении гранта/субсидии).",
)
SIGN_DATE = "«___»__________________20___ г."
SUPERVISOR_NOTE = "(в случае, если автор является обучающимся)"
COLUMN_WIDTHS = (64, 46, 65)


def _certificate_fields(form, user, coauthors, data):
    authors = _author_rows(form, user, coauthors)
    names = [name for name, _ in authors]
    author_details = [f"{name} ({org})" if org else name for name, org in authors]
    material = MATERIAL_LABELS[normalize_material_type(data.material_type)]
    title = f"«{form.title}»"
    if data.russian_title:
        title += f" / «{data.russian_title}»"
    others = "; соавторы — " + "; ".join(author_details[1:]) if len(names) > 1 else ""
    title += f" ({material.lower()}{others})"
    sheets = format(data.print_sheets, "f")
    if "." in sheets:
        sheets = sheets.rstrip("0").rstrip(".").replace(".", ",")
    destination = form.publication_place or "______________________"
    fields = [
        (f"Я, {names[0]},", "(Ф.И.О.)"),
        (f"автор {title},", "(наименование материалов (диссертация, автореферат и т.п.)"),
        (f"в количестве {sheets} листов, подтверждаю, что в представленных материалах, "
         f"предназначенных для опубликования в {destination},", "(опубликования в журнале (указать название журнала и название издательства), сборнике тезисов/материалов конференции (указать полное название конференции), представления к защите в диссертационный совет и т.п.)"),
    ]
    signatures = [("Автор", "________________")]
    if data.all_authors_are_students:
        signatures.append(("Научный руководитель", "________________"))
    return fields, signatures


def build_certificate_docx(form, user, coauthors, data) -> bytes:
    fields, signatures = _certificate_fields(form, user, coauthors, data)
    document = Document()
    section = document.sections[0]
    section.page_width, section.page_height = Mm(210), Mm(297)
    section.left_margin, section.right_margin = Mm(20), Mm(15)
    section.top_margin, section.bottom_margin = Mm(10), Mm(15)
    normal = document.styles["Normal"]
    normal.font.name, normal.font.size = "Times New Roman", Pt(14)
    normal.paragraph_format.space_after = Pt(0)
    normal.paragraph_format.line_spacing = 1.05
    center = WD_ALIGN_PARAGRAPH.CENTER
    heading = document.add_paragraph(HEADING)
    heading.alignment = center
    heading.paragraph_format.space_before = Pt(26)
    heading.paragraph_format.space_after = Pt(18)
    heading.paragraph_format.keep_with_next = True
    for value, hint in fields:
        p = document.add_paragraph(value)
        p.alignment = WD_ALIGN_PARAGRAPH.JUSTIFY
        p.paragraph_format.keep_with_next = True
        caption = document.add_paragraph(hint)
        caption.alignment = center
        caption.runs[0].font.size = Pt(11)
        caption.paragraph_format.space_after = Pt(4)
    for index, text in enumerate(DECLARATION):
        p = document.add_paragraph(text)
        p.alignment = WD_ALIGN_PARAGRAPH.JUSTIFY
        p.paragraph_format.keep_together = True
        if index:
            p.paragraph_format.first_line_indent = Mm(12.5)
    table = document.add_table(rows=0, cols=3)
    table.autofit = False
    for column, width in zip(table.columns, COLUMN_WIDTHS):
        column.width = Mm(width)
    for role, name in signatures:
        cells = table.add_row().cells
        for index, (cell, value, hint) in enumerate(zip(
            cells, (role, "______________", name),
            (SUPERVISOR_NOTE if role == "Научный руководитель" else "", "Личная подпись", "Ф.И.О."),
        )):
            p = cell.paragraphs[0]
            p.alignment = center if index else WD_ALIGN_PARAGRAPH.LEFT
            p.paragraph_format.space_before = Pt(15)
            p.paragraph_format.keep_together = True
            p.add_run(value).font.size = Pt(13)
            if hint:
                label = p.add_run("\n" + hint)
                label.font.size, label.italic = Pt(10), index == 0
    date_line = document.add_paragraph(SIGN_DATE)
    date_line.paragraph_format.space_before = Pt(22)
    output = BytesIO()
    document.save(output)
    return output.getvalue()


def build_certificate_pdf(form, user, coauthors, data) -> bytes:
    fields, signatures = _certificate_fields(form, user, coauthors, data)
    output = BytesIO()
    document = SimpleDocTemplate(output, pagesize=A4, leftMargin=20*mm, rightMargin=15*mm,
                                 topMargin=10*mm, bottomMargin=15*mm, title="Авторская справка")
    font = "CertificateSerif"
    if font not in pdfmetrics.getRegisteredFontNames():
        serif = Path("/usr/share/fonts/truetype/dejavu/DejaVuSerif.ttf")
        pdfmetrics.registerFont(TTFont(font, str(serif) if serif.is_file() else _find_cyrillic_font()))
    body = ParagraphStyle("Body", fontName=font, fontSize=12, leading=16, alignment=TA_JUSTIFY)
    indented = ParagraphStyle("Indented", parent=body, firstLineIndent=12.5*mm)
    title = ParagraphStyle("Title", parent=body, fontSize=14, leading=18, alignment=TA_CENTER)
    caption = ParagraphStyle("Caption", parent=body, fontSize=10, leading=12, alignment=TA_CENTER)
    role_style = ParagraphStyle("Role", parent=body, alignment=TA_LEFT)
    centered = ParagraphStyle("Centered", parent=body, alignment=TA_CENTER)
    story = [Spacer(1, 23), Paragraph(HEADING, title), Spacer(1, 18)]
    for value, hint in fields:
        story.extend([KeepTogether([Paragraph(escape(value), body), Paragraph(hint, caption)]), Spacer(1, 5)])
    for index, text in enumerate(DECLARATION):
        story.append(KeepTogether([Paragraph(text, indented if index else body)]))
    for role, name in signatures:
        note = SUPERVISOR_NOTE if role == "Научный руководитель" else ""
        table = Table([[
            [Paragraph(role, role_style), Paragraph(note, caption)],
            [Paragraph("______________", centered), Paragraph("Личная подпись", caption)],
            [Paragraph(escape(name), centered), Paragraph("Ф.И.О.", caption)],
        ]], colWidths=[(document.width - 12) * width / sum(COLUMN_WIDTHS) for width in COLUMN_WIDTHS],
            style=TableStyle([("VALIGN", (0, 0), (-1, -1), "TOP"),
                              ("TOPPADDING", (0, 0), (-1, -1), 15)]))
        story.append(table)
    story.extend([Spacer(1, 22), Paragraph(SIGN_DATE, role_style)])
    document.build(story)
    return output.getvalue()
