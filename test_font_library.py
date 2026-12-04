"""Build first, then run with Chromium, Playwright and PyMuPDF."""
import json
import os
import re
from pathlib import Path
from tempfile import TemporaryDirectory

import pymupdf as pdf
from playwright.sync_api import expect, sync_playwright

root = Path(__file__).resolve().parent
test_url = os.getenv("TEST_URL", (root / "dist" / "index.html").as_uri())
catalog = json.loads((root / "fonts" / "manifest.json").read_text())
expected = {
    "Lato": "Lato-Regular",
    "Lato Bold": "Lato-Bold",
    "Poppins": "Poppins-Regular",
    "Poppins Bold": "Poppins-Bold",
    "PT Serif": "PTSerif-Regular",
    "PT Serif Italic": "PTSerif-Italic",
    "Fira Mono": "FiraMono-Regular",
    "Pacifico": "Pacifico-Regular",
}
with TemporaryDirectory() as tmp, sync_playwright() as p:
    browser = p.chromium.launch(executable_path=os.getenv("CHROMIUM", "/usr/bin/chromium"), args=["--no-sandbox"])
    context = browser.new_context(accept_downloads=True, viewport={"width":1320, "height":950},
                                  offline=test_url.startswith("file:"))
    page = context.new_page()
    page.goto(test_url)
    page.get_by_role("button",name="Open sample PDF",exact=True).click()
    expect(page.locator("#count")).to_have_text("Page 1 of 2")
    assert page.locator("#font option").count() == 21
    assert page.get_by_text("Font licenses", exact=True).count() == 1
    page.get_by_role("button", name="Add text", exact=True).click()
    # Place one separate note per font and verify every embedded face in the same export.
    notes = {}
    for i, font in enumerate(catalog):
        name = font["label"]
        note = f"Note{i+1}"
        notes[note] = expected[name]
        page.get_by_label("Font", exact=True).select_option(name)
        page.locator("#text").fill(note)
        page.locator("#sheet").click(position={"x":80+(i%4)*110, "y":530+(i//4)*29})
        expect(page.locator("#status")).to_contain_text("Text added")
        expect(page.locator("#text")).to_have_value("")
    page.get_by_role("button", name="Replace word", exact=True).click()
    page.get_by_label("Font", exact=True).select_option("Poppins Bold")
    page.get_by_label("Text color", exact=True).fill("#2166a2")
    page.locator("#text").fill("Final")
    page.get_by_role("button", name="Replace Draft", exact=True).click()
    expect(page.locator("#status")).to_contain_text("Word replaced")
    with page.expect_download() as d:
        page.get_by_role("button", name="Save PDF", exact=True).click()
    output = Path(tmp) / "embedded.pdf"
    d.value.save_as(output)
    with pdf.open(output) as doc:
        spans = {s["text"].strip():s for b in doc[0].get_text("dict")["blocks"]
                 for l in b.get("lines",[]) for s in l.get("spans",[])}
        for note, face in notes.items():
            found = re.sub(r"-\d+$", "", spans.get(note, {}).get("font", "").split("+")[-1])
            assert found == face, (note, face, found)
        assert "Draft" not in doc[0].get_text()
        assert re.sub(r"-\d+$", "", spans["Final"]["font"]).endswith("Poppins-Bold")
        assert spans["Final"]["color"] == 0x2166A2
        embedded = [f for f in doc.get_page_fonts(0) if f[1] == "ttf"]
        assert len(embedded) >= 8 and all(doc.extract_font(f[0])[3] for f in embedded), embedded
    print("PASS: 20 font choices, all eight bundled faces embedded, styled replacement, offline operation")
