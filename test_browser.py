"""Run app.py in another process, then use Playwright + Chromium."""
from pathlib import Path
import os
import tempfile
import pymupdf as pdf
from playwright.sync_api import sync_playwright, expect

with tempfile.TemporaryDirectory() as tmp, sync_playwright() as p:
    browser=p.chromium.launch(executable_path=os.getenv("CHROMIUM","/usr/bin/chromium"),args=["--no-sandbox"])
    page=browser.new_page(accept_downloads=True,viewport={"width":1200,"height":950})
    page.goto(os.getenv("TEST_URL", (Path.cwd()/"dist/index.html").as_uri()))
    page.get_by_role("button",name="Open sample PDF",exact=True).click()
    expect(page.locator("#count")).to_have_text("Page 1 of 2")
    page.locator("#text").fill("Final")
    page.get_by_role("button",name="Replace Draft",exact=True).first.click()
    expect(page.locator("#status")).to_contain_text("Word replaced")
    page.get_by_role("button",name="Add text",exact=True).click()
    page.locator("#text").fill("Approved by the team")
    page.locator("#sheet").click(position={"x":112,"y":525})
    expect(page.locator("#status")).to_contain_text("Text added")
    page.get_by_role("button",name="Next",exact=True).click()
    expect(page.locator("#count")).to_have_text("Page 2 of 2")
    with page.expect_download() as d: page.get_by_role("button",name="Save PDF").click()
    file=Path(tmp)/"saved.pdf"
    d.value.save_as(file)
    with pdf.open(file) as saved:
        assert len(saved)==2
        line=saved[0].get_text()
        assert "Status:" in line and "Final" in line and "Approved by the team" in line, line
        assert line.count("Draft")==0, line  # replaced text is no longer present
        assert "Appendix" in saved[1].get_text()
    page.evaluate("Object.defineProperty(navigator,'canShare',{value:()=>false,configurable:true})")
    with page.expect_download(): page.get_by_role("button",name="Share PDF").click()
    expect(page.locator("#status")).to_contain_text("Attach the downloaded PDF")
    page.get_by_role("button",name="Undo edit").click()
    expect(page.locator("#status")).to_contain_text("Last edit undone")
    page.once("dialog",lambda modal:modal.accept())
    page.locator("#file").set_input_files(file)
    expect(page.locator("#name")).to_have_text("saved.pdf")
    page.get_by_role("button",name="Replace word",exact=True).click()
    page.locator("#text").fill("a replacement that is too long to fit into the available space for this word")
    page.get_by_role("button",name="Replace Final",exact=True).click()
    expect(page.locator("#status")).to_contain_text("too long")
    print("PASS: editor link, upload, actual text replacement, add text, navigation, PDF export, share fallback, undo, overflow rejection")
