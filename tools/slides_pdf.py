"""Draws LinkedIn carousel slides, 1080x1350. Reads JSON on stdin: python3 tools/slides_pdf.py out.pdf"""
import json, sys
from html import escape
from reportlab.lib.colors import HexColor
from reportlab.lib.styles import ParagraphStyle
from reportlab.pdfbase import pdfmetrics
from reportlab.pdfbase.ttfonts import TTFont
from reportlab.pdfgen.canvas import Canvas
from reportlab.platypus import Paragraph

F = "/System/Library/Fonts/Supplemental/"
pdfmetrics.registerFont(TTFont("A", F + "Arial.ttf")); pdfmetrics.registerFont(TTFont("AB", F + "Arial Bold.ttf"))
W, H, M = 1080, 1350, 100
d = json.load(sys.stdin); slides = d["slides"]
c = Canvas(sys.argv[1], pagesize=(W, H)); c.setTitle(slides[0]["title"])


def fit(text, font, size, colour, room):
    while True:
        p = Paragraph(escape(text).replace("\n", "<br/>"), ParagraphStyle("s", fontName=font, fontSize=size, leading=size * 1.25, textColor=HexColor(colour)))
        h = p.wrap(W - 2 * M, H)[1]
        if h <= room or size <= 28:
            return p, h
        size -= 4


for n, s in enumerate(slides, 1):
    cover = n == 1
    c.setFillColor(HexColor("#0b3d2e" if cover else "#f7f8f7")); c.rect(0, 0, W, H, stroke=0, fill=1)
    ink, soft = ("#ffffff", "#cfe6dc") if cover else ("#1b2420", "#3c4a43")
    t, th = fit(s["title"], "AB", 104 if cover else 72, ink, 560)
    b, bh = fit(s.get("body", ""), "A", 46, soft, 520)
    y = (H + th + bh + 50) / 2
    t.drawOn(c, M, y - th); b.drawOn(c, M, y - th - 50 - bh)
    c.setFillColor(HexColor(soft)); c.setFont("A", 30); c.drawString(M, 70, d["name"]); c.drawRightString(W - M, 70, f"{n}/{len(slides)}")
    c.showPage()
c.save()
