from __future__ import annotations

from html import escape
from io import BytesIO
from os import environ
from pathlib import Path

from docx import Document
from reportlab.lib import colors
from reportlab.lib.enums import TA_CENTER, TA_LEFT
from reportlab.lib.pagesizes import A4
from reportlab.lib.styles import ParagraphStyle, getSampleStyleSheet
from reportlab.lib.units import mm
from reportlab.pdfbase import pdfmetrics
from reportlab.pdfbase.ttfonts import TTFont
from reportlab.platypus import Paragraph, SimpleDocTemplate, Spacer, Table, TableStyle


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
    """Return surname followed by initials; patronymic is included only when present."""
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
        str(Path(environ.get("WINDIR", "C:/Windows")) / "Fonts" / "arial.ttf"),
    )
    return next((candidate for candidate in candidates if Path(candidate).is_file()), None)


def build_certificate_docx(form, user, coauthors, data) -> bytes:
    document = Document()
    heading = document.add_heading("АВТОРСКАЯ СПРАВКА", level=1)
    heading.alignment = 1
    document.add_paragraph(f"Вид материала: {MATERIAL_LABELS[normalize_material_type(data.material_type)]}")
    document.add_paragraph(f"Название: {form.title}")
    if data.russian_title:
        document.add_paragraph(f"Название на русском языке: {data.russian_title}")
    document.add_paragraph("Авторы:")
    for name, organization in _author_rows(form, user, coauthors):
        suffix = f" — {organization}" if organization else ""
        document.add_paragraph(f"{format_name_with_initials(name)}{suffix}", style="List Bullet")
    document.add_paragraph(f"Объем: {data.print_sheets} печатных листов")
    document.add_paragraph(f"Язык материала: {form.language}")
    document.add_paragraph(f"Место публикации/раскрытия: {form.publication_place or 'Не указано'}")
    if form.first_disclosure_date:
        document.add_paragraph(f"Дата первого раскрытия: {form.first_disclosure_date:%d.%m.%Y}")
    if form.publication_date:
        document.add_paragraph(f"Дата публикации: {form.publication_date:%d.%m.%Y}")
    document.add_paragraph("")
    if data.all_authors_are_students:
        for name, _organization in _author_rows(form, user, coauthors):
            document.add_paragraph(f"Подпись обучающегося {name}: __________________________")
        document.add_paragraph(f"Научный руководитель: {data.supervisor_full_name}")
        document.add_paragraph("Подпись научного руководителя: ______________________")
    else:
        document.add_paragraph("Подписи авторов:")
        for name, _organization in _author_rows(form, user, coauthors):
            document.add_paragraph(f"{name}: __________________________________________")
    document.add_paragraph("Дата подписания: __________________")
    output = BytesIO()
    document.save(output)
    return output.getvalue()


def build_certificate_pdf(form, user, coauthors, data) -> bytes:
    output = BytesIO()
    document = SimpleDocTemplate(
        output,
        pagesize=A4,
        rightMargin=22 * mm,
        leftMargin=22 * mm,
        topMargin=20 * mm,
        bottomMargin=20 * mm,
        title="Авторская справка",
    )

    font_path = _find_cyrillic_font()
    font_name = "Helvetica"
    if font_path:
        try:
            if "CertificateCyrillic" not in pdfmetrics.getRegisteredFontNames():
                pdfmetrics.registerFont(TTFont("CertificateCyrillic", font_path))
            font_name = "CertificateCyrillic"
        except Exception:
            font_name = "Helvetica"

    styles = getSampleStyleSheet()
    title_style = ParagraphStyle("CertificateTitle", parent=styles["Title"], fontName=font_name, fontSize=15, leading=19, alignment=TA_CENTER, spaceAfter=12,)
    body_style = ParagraphStyle("CertificateBody", parent=styles["BodyText"], fontName=font_name,fontSize=10, leading=15, alignment=TA_LEFT, spaceAfter=5,)
    story = [Paragraph("АВТОРСКАЯ СПРАВКА", title_style), Spacer(1, 4 * mm)]
    rows = [("Вид материала", MATERIAL_LABELS[normalize_material_type(data.material_type)]), ("Название", form.title),]
    if data.russian_title:
        rows.append(("Название на русском языке", data.russian_title))
    rows.extend([("Объем", f"{data.print_sheets} печатных листов"), ("Язык материала", form.language), ("Место публикации/раскрытия", form.publication_place or "Не указано")])
    if form.first_disclosure_date:
        rows.append(("Дата первого раскрытия", form.first_disclosure_date.strftime("%d.%m.%Y")))
    if form.publication_date:
        rows.append(("Дата публикации", form.publication_date.strftime("%d.%m.%Y")))

    table_data = [[Paragraph(f"<b>{escape(label)}</b>", body_style), Paragraph(escape(str(value)), body_style)] for label, value in rows]
    table = Table(table_data, colWidths=[55 * mm, 105 * mm], hAlign="LEFT")
    table.setStyle(TableStyle([
        ("VALIGN", (0, 0), (-1, -1), "TOP"),
        ("LINEBELOW", (0, 0), (-1, -1), 0.25, colors.lightgrey),
        ("LEFTPADDING", (0, 0), (-1, -1), 5),
        ("RIGHTPADDING", (0, 0), (-1, -1), 5),
        ("TOPPADDING", (0, 0), (-1, -1), 4),
        ("BOTTOMPADDING", (0, 0), (-1, -1), 4),
    ]))
    story.append(table)
    story.append(Spacer(1, 8 * mm))
    story.append(Paragraph("Авторы:", body_style))
    for name, organization in _author_rows(form, user, coauthors):
        suffix = f" — {escape(organization)}" if organization else ""
        story.append(Paragraph(f"{escape(format_name_with_initials(name))}{suffix}", body_style))
    story.append(Spacer(1, 8 * mm))
    if data.all_authors_are_students:
        for name, _organization in _author_rows(form, user, coauthors):
            story.append(Paragraph(f"Подпись обучающегося {escape(name)}: __________________________", body_style))
        story.append(Paragraph(f"Научный руководитель: {escape(data.supervisor_full_name or '')}", body_style))
        story.append(Paragraph("Подпись научного руководителя: __________________________", body_style))
    else:
        story.append(Paragraph("Подписи авторов:", body_style))
        for name, _organization in _author_rows(form, user, coauthors):
            story.append(Paragraph(f"{escape(name)}: ________________________________________", body_style))
    story.append(Spacer(1, 5 * mm))
    story.append(Paragraph("Дата подписания: __________________", body_style))
    document.build(story)
    return output.getvalue()
