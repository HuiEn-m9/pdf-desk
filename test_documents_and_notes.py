"""Build first. Tests IndexedDB, note gestures, and independently reads saved PDFs."""
from functools import partial
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from tempfile import TemporaryDirectory
from threading import Thread
import os

import pymupdf
from playwright.sync_api import expect, sync_playwright

root=Path(__file__).resolve().parent
server=ThreadingHTTPServer(("127.0.0.1",0),partial(SimpleHTTPRequestHandler,directory=root/"dist"))
Thread(target=server.serve_forever,daemon=True).start()
url=os.getenv("TEST_URL", f"http://127.0.0.1:{server.server_port}/")

def context_test(browser, tmp):
    page=browser.new_page(accept_downloads=True,viewport={"width":1320,"height":950})
    btn=lambda label:page.get_by_role("button",name=label,exact=True)
    status=page.locator("#status")
    sheet=page.locator("#sheet")
    dialog=page.get_by_role("dialog",name="History")
    def ready(): expect(page.locator("#count")).to_have_text("Page 1 of 2")
    def note(s): return btn("Select added text: "+s)
    def add(s,x,y):
        page.locator("#text").fill(s)
        sheet.click(position={"x":x,"y":y})
        expect(status).to_contain_text("Text added")
        expect(note(s)).to_have_attribute("aria-pressed","true")
    def download(button,name):
        with page.expect_download() as event: button.click()
        target=tmp/name;event.value.save_as(target)
        return target
    def find(path,s):
        with pymupdf.open(path) as pdf:
            return pdf[0].search_for(s)
    def drag(handle,dx,dy):
        handle.scroll_into_view_if_needed()
        bb=handle.bounding_box()
        x=bb["x"]+bb["width"]/2;y=bb["y"]+bb["height"]/2
        page.mouse.move(x,y);page.mouse.down();page.mouse.move(x+dx,y+dy,steps=12);page.mouse.up()
        expect(status).to_contain_text("Text moved")
        expect(handle).to_have_attribute("aria-pressed","true")
    def open_dialog(): btn("History").click();expect(dialog).to_be_visible()
    page.goto(url)
    home=page.get_by_role("heading",name="Edit a PDF")
    logo=btn("PDF Desk home")
    expect(home).to_be_visible()
    btn("Open sample PDF").click();ready()
    logo.click();expect(home).to_be_focused()
    open_dialog()
    expect(page.locator("#documentsEmpty")).to_be_visible()
    btn("Close History").click()

    page.locator("#file").set_input_files(root/"sample.pdf");ready()
    expect(page.locator("#autoStatus")).to_have_text("Saved in History")
    open_dialog()
    expect(btn("Open sample.pdf")).to_be_visible()
    btn("Close History").click()
    btn("Add text").click()
    add("Moving note",90,509)
    add("Delete me",90,570)
    before=download(btn("Save PDF"),"before.pdf")
    a=find(before,"Moving note");assert len(a)==1
    drag(note("Moving note"),155,-36)
    btn("Replace word").click()
    page.locator("#text").fill("Final")
    btn("Replace Draft").click()
    expect(status).to_contain_text("Word replaced")
    btn("Add text").click()

    note("Delete me").click()
    expect(page.locator("#selectedTextValue")).to_have_text("Delete me")
    btn("Delete selected text").click()
    expect(status).to_contain_text("Text deleted")
    expect(note("Delete me")).to_have_count(0)
    btn("Undo edit").click()
    expect(note("Delete me")).to_be_visible()
    note("Delete me").focus(); note("Delete me").press("Delete")
    expect(status).to_contain_text("Text deleted")
    logo.click();expect(home).to_be_visible()
    page.reload();expect(home).to_be_visible();open_dialog()
    name="sample.pdf"
    expect(page.locator("#documentsList")).to_contain_text("Edited ·")
    after=download(btn("Download "+name),"after.pdf")
    moved=find(after,"Moving note")
    assert len(moved)==1 and moved[0].x0>a[0].x0+100 and moved[0].y0<a[0].y0-20, (a,moved)
    assert not find(after,"Delete me") and find(after,"Final") and not find(after,"Draft")
    btn("Open "+name).click()
    expect(dialog).to_be_hidden()
    expect(page.locator("#name")).to_have_text("sample.pdf")
    btn("Add text").click()
    expect(note("Moving note")).to_be_visible()
    note("Moving note").focus();note("Moving note").press("Shift+ArrowRight")
    expect(status).to_contain_text("Text moved")
    expect(note("Moving note")).to_be_focused()
    expect(page.locator("#autoStatus")).to_have_text("Saved in History")
    open_dialog()
    from_history=download(btn("Download "+name),"from-history.pdf")
    assert find(from_history,"Moving note")[0].x0>moved[0].x0+8
    assert not find(from_history,"Delete me")
    page.once("dialog",lambda modal:modal.accept())
    btn("Remove "+name).click()
    expect(page.locator("#documentsEmpty")).to_be_visible()
    btn("Close History").click()
    add("After removal",150,650)
    open_dialog()
    expect(page.locator("#documentsEmpty")).to_be_visible()  # never silently recreate a removed entry
    page.get_by_label("Save PDFs to History automatically").uncheck()
    page.reload();open_dialog()
    expect(page.get_by_label("Save PDFs to History automatically")).not_to_be_checked()
    btn("Close History").click()
    page.locator("#file").set_input_files(root/"sample.pdf");ready()
    expect(page.locator("#autoStatus")).to_have_text("History off")
    open_dialog()
    expect(page.locator("#documentsEmpty")).to_be_visible()
    print("PASS: import and edits saved without download, exact exported PDF content and positions, logo home, restore after reload, editable notes, remove, and persistent History off switch.")

try:
    with TemporaryDirectory() as tmp, sync_playwright() as p:
        browser=p.chromium.launch(executable_path=os.getenv("CHROMIUM","/usr/bin/chromium"),args=["--no-sandbox"])
        context_test(browser,Path(tmp))
finally:
    server.shutdown();server.server_close()
