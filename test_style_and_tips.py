"""Build first, then test this with Python, PyMuPDF, Playwright and Chromium."""
import os
from functools import partial
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from tempfile import TemporaryDirectory
from threading import Thread

import pymupdf
from playwright.sync_api import expect, sync_playwright

root = Path(__file__).resolve().parent
srv = ThreadingHTTPServer(("127.0.0.1", 0), partial(SimpleHTTPRequestHandler, directory=root / "dist"))
Thread(target=srv.serve_forever, daemon=True).start()
home = f"http://127.0.0.1:{srv.server_port}/"

def ready(page):
    page.get_by_role("button",name="Open sample PDF",exact=True).click()
    expect(page.locator("#count")).to_have_text("Page 1 of 2")

try:
    with TemporaryDirectory() as tmp, sync_playwright() as p:
        browser = p.chromium.launch(
            executable_path=os.getenv("CHROMIUM", "/usr/bin/chromium"),
            args=["--no-sandbox"],
        )
        page = browser.new_page(accept_downloads=True, viewport={"width": 1320, "height": 920})
        btn = lambda name: page.get_by_role("button", name=name, exact=True)
        page.goto(home)
        ready(page)
        expect(page.locator("#tips")).to_be_visible()

        # An unsuccessful edit doesn't finish onboarding.
        btn("Replace Draft").click()
        expect(page.locator("#status")).to_contain_text("Enter the new text")
        expect(page.locator("#tips")).to_be_visible()

        # Replace using Times Bold and deep blue, then add a red Courier note.
        page.get_by_label("Font", exact=True).select_option("Times-Bold")
        page.get_by_label("Text color", exact=True).fill("#1456aa")
        expect(page.get_by_label("Keep original word color")).not_to_be_checked()
        page.locator("#text").fill("Final")
        btn("Replace Draft").click()
        expect(page.locator("#status")).to_contain_text("Word replaced")
        expect(page.locator("#tips")).to_be_hidden()
        expect(btn("Show tips")).to_be_visible()

        btn("Add text").click()
        expect(page.get_by_label("Keep original word color")).to_be_hidden()
        page.get_by_label("Font", exact=True).select_option("Courier")
        page.get_by_label("Text color", exact=True).fill("#bf2424")
        page.locator("#text").fill("Approved")
        page.locator("#sheet").click(position={"x":120,"y":415})
        expect(page.locator("#status")).to_contain_text("Text added")
        with page.expect_download() as d:
            btn("Save PDF").click()
        output = Path(tmp) / "styled.pdf"
        d.value.save_as(output)
        with pymupdf.open(output) as doc:
            flat = doc[0].get_text()
            spans = [
                s for block in doc[0].get_text("dict")["blocks"]
                for line in block.get("lines", [])
                for s in line.get("spans", [])
            ]
            final = next(s for s in spans if s["text"] == "Final")
            note = next(s for s in spans if s["text"] == "Approved")
            assert "Draft" not in flat and "Status:" in flat
            assert final["font"] == "Times-Bold" and final["color"] == 0x1456AA, final
            assert note["font"] == "Courier" and note["color"] == 0xBF2424, note

        # Auto-hidden and explicitly restored and dismissed states persist.
        page.reload()
        ready(page)
        expect(page.locator("#tips")).to_be_hidden()
        btn("Show tips").click()
        page.reload()
        ready(page)
        expect(page.locator("#tips")).to_be_visible()
        page.locator("#text").fill("Final")
        btn("Replace Draft").click()
        expect(page.locator("#status")).to_contain_text("Word replaced")
        expect(page.locator("#tips")).to_be_visible()  # explicit preference wins
        btn("Close tips").click()
        expect(btn("Show tips")).to_be_focused()
        page.reload()
        ready(page)
        expect(page.locator("#tips")).to_be_hidden()

        # Editing a user-opened PDF doesn't automatically dismiss the sample card.
        other = browser.new_page()
        other.goto(home)
        ready(other)
        other.locator("#file").set_input_files(root / "sample.pdf")
        expect(other.locator("#name")).to_have_text("sample.pdf")
        other.locator("#text").fill("Final")
        other.get_by_role("button", name="Replace Draft", exact=True).click()
        expect(other.locator("#status")).to_contain_text("Word replaced")
        expect(other.locator("#tips")).to_be_visible()
        print("PASS: exported fonts and colors, default color toggle, failed edits, sample completion, dismissed/restored tips persistence")
finally:
    srv.shutdown()
    srv.server_close()
