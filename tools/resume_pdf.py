"""Draws one resume as a one-page PDF. Reads JSON on stdin: python3 tools/resume_pdf.py out.pdf"""
import io, json, re, sys
from html import escape
from reportlab.lib.colors import HexColor
from reportlab.lib.styles import ParagraphStyle as Style
from reportlab.pdfbase import pdfmetrics
from reportlab.pdfbase.ttfonts import TTFont
from reportlab.platypus import HRFlowable, Paragraph, SimpleDocTemplate, Table

F = "/System/Library/Fonts/Supplemental/"
for name, file in (("A", "Arial"), ("AB", "Arial Bold"), ("AI", "Arial Italic"), ("AX", "Arial Bold Italic")):
    pdfmetrics.registerFont(TTFont(name, F + file + ".ttf"))
pdfmetrics.registerFontFamily("A", normal="A", bold="AB", italic="AI", boldItalic="AX")
WIDTH = 612 - 88 - 12


def draw(r, size):
    b = Style("b", fontName="A", fontSize=size, leading=size * 1.28)
    dot = Style("dot", parent=b, leftIndent=12, bulletIndent=3, spaceAfter=0.8)
    right, centre = Style("r", parent=b, alignment=2), Style("c", parent=b, alignment=1)
    name = Style("n", fontName="AB", fontSize=19, leading=24, alignment=1)
    head = Style("h", fontName="AB", fontSize=10.8, leading=13, spaceBefore=6)
    out = []

    def section(t):
        out.extend([Paragraph(t, head), HRFlowable(width="100%", thickness=.6, color=HexColor("#444444"), spaceBefore=1, spaceAfter=3)])

    def row(left, date):
        out.append(Table([[Paragraph(left, b), Paragraph(date, right)]], colWidths=[WIDTH - 125, 125], style=[
            ("LEFTPADDING", (0, 0), (-1, -1), 0), ("RIGHTPADDING", (0, 0), (-1, -1), 0), ("TOPPADDING", (0, 0), (-1, -1), 3),
            ("BOTTOMPADDING", (0, 0), (-1, -1), 2), ("VALIGN", (0, 0), (-1, -1), "TOP")]))

    def items(rows):
        for i in rows:
            title, _, rest = i["heading"].partition(", ") if not i.get("tech") else (i["heading"], "", "")
            left = f"<b>{escape(title)}</b>" + (f", {escape(rest)}" if rest else "") + (f" | <i>{escape(i['tech'])}</i>" if i.get("tech") else "")
            row(left, f'<a href="{escape(i["link"])}">{escape(i["right"])}</a>' if i.get("link") else escape(i["right"]))
            out.extend(Paragraph(escape(x["text"]), dot, bulletText="•") for x in i.get("bullets", []))

    def url(u):
        return f'<a href="{escape(u)}">{escape(re.sub(r"^https?://(www[.])?|/$", "", u))}</a>'

    out += [Paragraph(escape(r["name"].upper()), name), Paragraph(" | ".join([escape(r["phone"]), f'<a href="mailto:{escape(r["email"])}">{escape(r["email"])}</a>', url(r["linkedin"]), url(r["github"])]), centre)]
    section("SUMMARY"); out.append(Paragraph(escape(r["summary"]), b))
    section("TECHNICAL SKILLS"); out.extend(Paragraph(f"<b>{escape(k)}:</b> {escape(', '.join(v))}", b) for k, v in r["skills"].items())
    blocks = {"projects": ("PROJECTS", r["projects"]), "experience": ("EXPERIENCE", r["experience"])}
    for key in r.get("order", ["projects", "experience"]):
        section(blocks[key][0]); items(blocks[key][1])
    section("EDUCATION"); items(r["education"])
    if r.get("leadership"):
        section("LEADERSHIP"); out.extend(Paragraph(escape(x), dot, bulletText="•") for x in r["leadership"])
    buf = io.BytesIO()
    doc = SimpleDocTemplate(buf, pagesize=(612, 792), leftMargin=44, rightMargin=44, topMargin=28, bottomMargin=24, title=f"{r['name']} - Resume", author=r["name"])
    doc.build(out)
    return buf.getvalue(), doc.page


resume = json.load(sys.stdin)
for size in (9.8, 9.5, 9.2, 8.9, 8.6, 8.3):
    data, pages = draw(resume, size)
    if pages == 1:
        break
else:
    sys.exit("The resume does not fit on one page.")
with open(sys.argv[1], "wb") as fh:
    fh.write(data)
