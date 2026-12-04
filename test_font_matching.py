"""Verify the font, color and size of exported text, not just the editor UI."""
import os
from pathlib import Path
from tempfile import TemporaryDirectory

import pymupdf as pdf
from playwright.sync_api import expect, sync_playwright

root=Path(__file__).resolve().parent
with TemporaryDirectory() as tmp,sync_playwright() as p:
    fixture=Path(tmp)/"styles.pdf"
    with pdf.open() as doc:
        pg=doc.new_page(width=600,height=800)
        pg.insert_text((70,120),"Original",fontname="tibi",fontsize=21,color=(.2,.4,.6))
        pg.insert_text((70,290),"Marker",fontname="cobo",fontsize=16,color=(.6,.2,.1))
        pg.insert_text((70,470),"Bundled",fontname="EmbeddedPoppins",fontfile=root/"fonts/poppins/Poppins-Bold.ttf",fontsize=20,color=(.1,.3,.5))
        doc.save(fixture)
    b=p.chromium.launch(executable_path=os.environ.get("CHROMIUM","/usr/bin/chromium"),args=["--no-sandbox"])
    page=b.new_page(accept_downloads=True,viewport={"width":1320,"height":950})
    button=lambda name: page.get_by_role("button",name=name,exact=True)
    page.goto(os.getenv("TEST_URL",(root/"dist/index.html").as_uri()))
    page.locator("#file").set_input_files(fixture)
    expect(page.locator("#autoStatus")).to_have_text("Saved in History")
    expect(page.locator("#font")).to_have_value("auto")
    page.locator("#text").fill("Revised")
    button("Replace Original").click()
    expect(page.locator("#status")).to_contain_text("Word replaced")

    button("Add text").click()
    sheet=page.locator("#sheet")
    def add(txt,x,y):
        page.locator("#text").fill(txt)
        bounds=sheet.bounding_box()
        sheet.click(position={"x":x*bounds["width"]/600,"y":y*bounds["height"]/800})
        expect(page.locator("#status")).to_contain_text("Text added")
    add("Near Courier",145,290)
    add("Near Poppins",164,470)
    add("To delete",140,315)
    button("Delete selected text").click()
    expect(page.locator("#status")).to_contain_text("Text deleted")
    add("Blank area",320,650)
    note=button("Select added text: Near Courier")
    expect(note).to_be_visible()
    note.focus()
    note.press("Shift+ArrowRight")
    expect(page.locator("#status")).to_contain_text("Text moved")
    page.reload()
    button("History").click()
    button("Open styles.pdf").click()
    expect(page.locator("#name")).to_have_text("styles.pdf")
    with page.expect_download() as event: button("Save PDF").click()
    out=Path(tmp)/"result.pdf"
    event.value.save_as(out)
    with pdf.open(out) as doc:
        spans={s["text"].strip():s for block in doc[0].get_text("dict")["blocks"]
               for line in block.get("lines",[]) for s in line["spans"]}
        expected={"Revised":("Times-BoldItalic",21,0x336699),
                  "Near Courier":("Courier-Bold",16,0x993319),
                  "Near Poppins":("Poppins-Bold",20,0x194c7f),
                  "Blank area":("Helvetica",14,0x1f242e)}
        for text,(face,size,color) in expected.items():
            s=spans[text]
            assert s["font"].split("+")[-1].startswith(face),(text,s["font"],face)
            assert abs(s["size"]-size)<.01,(text,s["size"],size)
            assert all(abs((s["color"]>>shift&255)-(color>>shift&255))<=1 for shift in [0,8,16]),(text,s["color"],color)
        assert "Original" not in spans and "To delete" not in spans
    print("PASS: original replacement style, nearest standard and bundled fonts, blank fallback, stable style after moving/deleting/reopening.")
