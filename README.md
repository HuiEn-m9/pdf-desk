# PDF Desk

A browser-only demo that replaces existing selectable PDF words, adds new text, and exports a new PDF. Nothing is uploaded. Share PDF uses native sharing when available or downloads a copy. The only included document is a fictional project brief.

## Local build

```sh
npm ci
npm run build
```

Open `dist/index.html` directly. The default **Match PDF font** uses the selected word’s style for replacements and nearby text for additions. Recognized fonts are matched directly; other fonts use the closest available family, weight, and slant. A blank area uses Helvetica. You can still choose a font and color manually. The menu includes 20 options, including Lato, Poppins, PT Serif, Fira Mono and Pacifico. Replacements keep the original word color by default; choosing a color overrides it. The Try it card hides after the first successful sample edit or when you close it. Show tips brings it back, and the browser remembers your choice where local storage is available. The sample can replace one horizontal Latin word at a time on an unrotated page; it does not support scanned text, signed/password-protected PDFs, perfect matches for every embedded font, paragraph reflow, server storage or email delivery.

## Move or delete added text

In **Add text** mode, type and click the page to place text. Drag the added text to move it, or select it and click **Delete selected text**. Arrow keys also move selected text, and **Undo edit** reverses your move or deletion. History copies retain editable notes. Downloaded PDFs contain ordinary PDF text rather than PDF Desk drag handles.

## History

Opened PDFs and their edits are automatically saved in **History** in this browser. Open a recent PDF to keep editing, or download its latest copy. The logo returns to the home screen. Practice samples are not automatically saved. You can pause automatic saving, remove an individual PDF, or clear History. Existing My documents copies appear in History. There is no account, upload, or device sync. Clearing browser site data removes these copies. Storage is limited to 12 PDFs and 48 MB total; download important work to keep a copy outside the browser.

## Cloudflare Pages

- Use a Pages Git integration project with this repository only.
- Production branch: `main`. Framework preset: None. Root directory: repository root.
- Build command: `npm run build`. Build output: `dist`. No secrets or environment variables are required.
- Check the production deployment on the returned `.pages.dev` hostname. The editor is entirely static.
- Do not enable public distribution of this build until the MuPDF distribution terms are addressed. MuPDF.js is AGPL-3.0-or-later or commercially licensed. Review [Artifex’s release and licensing information](https://mupdf.com/releases). pdf-lib is MIT. The private repository is not an offer of source to public recipients.

## Verification

`test_browser.py` checks offline browser editing, PDF output, pagination, upload, undo, and the share fallback. `check_hosted.py` tests HTTP serving with the deployment headers and narrow mobile layout. Both use Playwright, Chromium and PyMuPDF. Set `CHROMIUM` to the browser binary path. For a hosted smoke test set `TEST_URL` to the published URL.

## Bundled fonts

The unchanged font binaries and their SIL Open Font License notices are in `fonts/`. `google-fonts.commit` pins the [Google Fonts source](https://github.com/google/fonts); `SHA256SUMS` verifies the assets. The browser build is self-contained and embeds a font subset into the edited PDF when a bundled face is selected.
