from html import escape
from io import BytesIO

from docx import Document
from reportlab.lib.styles import ParagraphStyle
from reportlab.pdfbase import pdfmetrics
from reportlab.pdfbase.ttfonts import TTFont
from reportlab.platypus import Paragraph, SimpleDocTemplate

from app.certificate_service import _find_cyrillic_font


def render(content, fmt):
    output = BytesIO()
    title, *lines = content.splitlines()
    if fmt == "docx":
        doc = Document()
        doc.add_heading(title, level=1)
        for line in lines:
            doc.add_paragraph(line)
        doc.save(output)
        return output.getvalue(), "application/vnd.openxmlformats-officedocument.wordprocessingml.document"
    font = "ConclusionCyrillic"
    if font not in pdfmetrics.getRegisteredFontNames():
        pdfmetrics.registerFont(TTFont(font, _find_cyrillic_font()))
    body = ParagraphStyle("body", fontName=font, fontSize=11, leading=16, spaceAfter=8)
    heading = ParagraphStyle("heading", parent=body, fontSize=16, leading=22, spaceAfter=16)
    SimpleDocTemplate(output).build([Paragraph(escape(title), heading)] +
                                    [Paragraph(escape(line), body) for line in lines])
    return output.getvalue(), "application/pdf"
