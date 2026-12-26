from io import BytesIO

from reportlab.pdfgen.canvas import Canvas

from app.review_hints import MAX_PAGE_CHARS, LocalModel, analyze


def pdf_with_text(text):
    output = BytesIO()
    canvas = Canvas(output)
    canvas.drawString(50, 780, text)
    canvas.save()
    return output.getvalue()


def test_hints_return_source_quotes_and_ignore_model_fabrications():
    source = "Material mentions top secret, export control, and patents."

    class Model:
        def find(self, pages):
            return [(1, "ip", "патент"), (1, "secrecy", "invented finding")]

    result = analyze(BytesIO(pdf_with_text(source)), Model())
    assert {item["label"] for item in result["hints"]} == {
        "Государственная тайна", "Контролируемые технологии", "Интеллектуальная собственность"}
    assert all(item["quote"] in source for item in result["hints"])
    assert not result["model_failed"] and result["model_chars"] > 0


def test_hint_input_is_bounded_and_local_model_name_is_validated():
    result = analyze(BytesIO(pdf_with_text("A" * (MAX_PAGE_CHARS + 20))))
    assert result["shortened"] and result["readable"] == 1
    try:
        LocalModel("cloud-model")
    except ValueError:
        pass
    else:
        raise AssertionError("cloud model names must be rejected")
