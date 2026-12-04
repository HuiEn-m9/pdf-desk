"""Ensure protected files get a clear warning before they can be edited or saved."""
import os
from pathlib import Path
from tempfile import TemporaryDirectory

import pymupdf as pdf
from playwright.sync_api import expect, sync_playwright

root=Path(__file__).resolve().parent
with TemporaryDirectory() as tmp, sync_playwright() as p:
    locked=Path(tmp)/"viewable-but-protected.pdf"
    password=Path(tmp)/"needs-password.pdf"
    for path,user_password in [(locked,""),(password,"open-password")]:
        with pdf.open(root/"sample.pdf") as doc:
            doc.save(path,encryption=pdf.PDF_ENCRYPT_AES_256,owner_pw="owner-password",
                     user_pw=user_password,permissions=pdf.PDF_PERM_PRINT|pdf.PDF_PERM_MODIFY)
    with pdf.open(locked) as doc:
        assert not doc.needs_pass and doc.page_count==2
    b=p.chromium.launch(executable_path=os.getenv("CHROMIUM","/usr/bin/chromium"),args=["--no-sandbox"])
    page=b.new_page(viewport={"width":390,"height":844},is_mobile=True,has_touch=True)
    button=lambda label:page.get_by_role("button",name=label,exact=True)
    warnings=page.get_by_role("alert")
    page.goto(os.getenv("TEST_URL",(root/"dist/index.html").as_uri()))
    expect(button("Open PDF")).to_be_enabled()
    for path in (locked,password):
        page.locator("#file").set_input_files(path)
        expect(warnings).to_be_visible()
        expect(warnings).to_contain_text("This PDF is protected")
        expect(warnings).to_contain_text("Ask the person who sent it for an unprotected copy")
        expect(page.get_by_role("heading",name="Edit a PDF")).to_be_visible()
        expect(button("Save PDF")).to_be_hidden()
        button("History").tap()
        expect(page.locator("#documentsEmpty")).to_be_visible()
        button("Close History").tap()
    page.locator("#file").set_input_files(root/"sample.pdf")
    expect(page.locator("#name")).to_have_text("sample.pdf")
    expect(warnings).to_be_hidden()
    page.locator("#file").set_input_files(locked)
    expect(warnings).to_be_visible()
    expect(page.locator("#name")).to_have_text("sample.pdf")
    expect(button("Save PDF")).to_be_enabled()
    print("PASS: encrypted PDFs detected at open with or without an opening password; safe warning, empty History, and unrestricted PDF recovery.")
