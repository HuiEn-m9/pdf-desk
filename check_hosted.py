from http.server import SimpleHTTPRequestHandler,ThreadingHTTPServer
from threading import Thread
from pathlib import Path
from playwright.sync_api import sync_playwright,expect
import os
class Static(SimpleHTTPRequestHandler):
  def __init__(self,*args,**kw): super().__init__(*args,directory='dist',**kw)
  def end_headers(self):
    self.send_header('Content-Security-Policy',"default-src 'none'; script-src 'unsafe-inline' 'wasm-unsafe-eval'; style-src 'unsafe-inline'; img-src blob:; base-uri 'none'; form-action 'none'; frame-ancestors 'none'")
    super().end_headers()
server=ThreadingHTTPServer(('127.0.0.1',0),Static)
Thread(target=server.serve_forever,daemon=True).start()
try:
  with sync_playwright() as p:
    b=p.chromium.launch(executable_path=os.environ['CHROMIUM'],args=['--no-sandbox'])
    d=b.new_page(viewport={'width':1320,'height':920})
    d.goto(f'http://127.0.0.1:{server.server_port}/')
    d.get_by_role('button',name='Open sample PDF',exact=True).click()
    expect(d.locator('#count')).to_have_text('Page 1 of 2')
    d.get_by_role('button',name='Replace Draft',exact=True).wait_for()
    d.screenshot(path='design-preview.png')
    c=b.new_context(offline=True,viewport={'width':390,'height':844},is_mobile=True,has_touch=True)
    t=c.new_page()
    t.goto((Path.cwd()/'dist/index.html').as_uri())
    t.get_by_role('button',name='Open sample PDF',exact=True).click()
    expect(t.locator('#count')).to_have_text('Page 1 of 2')
    assert t.evaluate('document.documentElement.scrollWidth===innerWidth')
    t.get_by_role('button',name='PDF Desk home',exact=True).tap()
    expect(t.get_by_role('heading',name='Edit a PDF')).to_be_visible()
    t.get_by_role('button',name='History',exact=True).tap()
    expect(t.get_by_role('dialog',name='History')).to_be_visible()
    assert t.locator('#documentsDialog').evaluate('(d) => d.scrollWidth === d.clientWidth')
    print('PASS: browser over HTTP with production header, offline file mode, mobile no horizontal overflow')
finally:
  server.shutdown()
  server.server_close()
