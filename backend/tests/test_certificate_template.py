from decimal import Decimal
from io import BytesIO
from time import perf_counter
from types import SimpleNamespace

from docx import Document
from pypdf import PdfReader

from app.certificate_service import build_certificate_docx, build_certificate_pdf


def certificate_texts(*, students, sheets):
    form = SimpleNamespace(title="Optics & Materials <2026>", author_organization="Университет «Сириус»",
                           publication_place="журнале «Наука»")
    author = SimpleNamespace(full_name="Иванова Анна Сергеевна")
    coauthors = [SimpleNamespace(full_name="Петров Николай", organization="Институт оптики")]
    data = SimpleNamespace(material_type="article", print_sheets=Decimal(sheets),
                           russian_title="Оптика и материалы", all_authors_are_students=students,
                           supervisor_full_name="Смирнова Елена Викторовна")
    start = perf_counter()
    word = build_certificate_docx(form, author, coauthors, data)
    pdf = build_certificate_pdf(form, author, coauthors, data)
    assert perf_counter() - start < 2
    document = Document(BytesIO(word))
    paragraphs = [p.text for p in document.paragraphs]
    cells = [c.text for t in document.tables for row in t.rows for c in row.cells]
    reader = PdfReader(BytesIO(pdf))
    assert len(reader.pages) == 1
    return [" ".join(text.split()) for text in (" ".join(paragraphs + cells), reader.pages[0].extract_text())]


def test_certificate_declaration_and_signature_fields():
    for text in certificate_texts(students=True, sheets="2.50"):
        assert text.startswith("АВТОРСКАЯ СПРАВКА")
        for field in ("Иванова Анна Сергеевна", "Петров Николай", "Институт оптики",
                      "Optics & Materials <2026>", "Оптика и материалы", "статья", "в количестве 2,5 листов",
                      "журнале «Наука»", "государственную тайну", "персональной ответственности",
                      "незащищенным объектам", "безвозмездно", "Научный руководитель",
                      "________________", "«___»__________________20___ г."):
            assert field in text
        assert text.count("Личная подпись") == 2


def test_certificate_keeps_integer_volume_and_does_not_add_unrelated_names():
    for text in certificate_texts(students=False, sheets="10"):
        assert "в количестве 10 листов" in text
        assert "Смирнова" not in text
        assert "Петров Николай" in text and "Институт оптики" in text
        assert text.count("Личная подпись") == 1
        assert "Научный руководитель" not in text
