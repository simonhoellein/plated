# Development

```sh
npm install
npm start   # run the app
npm test    # run the unit tests
```

The tests use the Node.js test runner and cover the parts without a UI: the recipe model and its migration, ingredient line parsing, units, the page-break algorithm, paper sizes and two-per-sheet geometry, CUPS media names, the card style, baking value formatting, the translations, version comparison, the update commands, the package install commands and checksum parsing, and the network library. Those tests run the WebDAV client, Nextcloud Login Flow v2 and the sync engine against a small fake Nextcloud in `test/helpers/fakeDav.js`, including the conflict cases and a hostile server.

Pull requests and pushes to `main` run the tests and a syntax check of every file in `src` (`.github/workflows/test.yml`). A pushed tag like `v0.2.0` builds the Linux packages and attaches them to a draft release (`.github/workflows/release.yml`). Publishing a release that is not a pre-release tells the [web viewer](https://github.com/simonhoellein/plated-web) about it (`.github/workflows/plated-web.yml`). plated-web then opens a pull request that pins the release and copies the files it vendors from plated. This needs the secret `PLATED_WEB_TOKEN`, a fine-grained token for `simonhoellein/plated-web` with *Contents: Read and write*.

## Code layout

```
src/main/          Electron main process: window, menu, IPC, settings, printing, update check and installer
src/main/storage/  The recipe library: local folder, WebDAV/Nextcloud client, sync engine, keyring
src/preload.cjs    Bridge between the windows and the main process
src/renderer/      Interface (app.js, ui/), card renderer (lib/render.js, card.css) and the print page
src/shared/        Logic used by both processes and the tests
src/assets/        App icon and mark
input/             The Word template and its PDFs, kept locally as the design reference (ignored by git)
test/              Unit tests
scripts/           Maintenance scripts, such as the icon render (npm run icon) and emptying dist/ before builds
```

## How a card is made

`src/renderer/lib/render.js` turns a recipe into page elements in four steps:

1. Every part of the card becomes a block: the title, the details line, one baking stage, a heading, one ingredient row, one step, one tips paragraph.
2. The blocks go into a hidden card of the real content width, and their heights are measured.
3. `paginate()` in `src/shared/layout.js` decides where pages break. Headings carry `keepWithNext`, manual breaks carry `breakBefore`, and the gap above a block disappears at the top of a page.
4. The blocks move into page elements of the paper size, with the running title and page numbers on longer recipes.

The preview and the print page both use this code and `card.css`. The print page runs in a hidden window, places the pages on sheets, and Chromium writes the PDF or hands it to CUPS (`src/main/printing.js`). That is why the PDF matches the preview.

Spacing between blocks in `card.css` is always `padding-top`, never a margin, so the measured heights add up. The values were measured from PDFs made with the Word template.

## Where the library lives

`src/main/storage/index.js` opens either the local folder or a server folder. Both are a `FolderLibrary` (`folder.js`). For a server it works on a cache folder in the settings folder, and a `SyncEngine` (`sync.js`) keeps that in step with the server. The engine compares three states per file: the index of the last sync, the cache and the server listing. Offline edits need no queue. Writes to the server use `If-Match`/`If-None-Match`, so a change by somebody else turns into a conflict instead of being overwritten. `plated-library.json` is merged instead (`mergeLibraryConfig()` in `src/shared/libraryConfig.js`).

`webdav.js`, `nextcloud.js` and `sync.js` do not import Electron. Main passes them Electron's `net.fetch` in a cookie-less session; the tests pass Node's `fetch`. The password only exists in the main process (`credentials.js`, Electron `safeStorage`).

## Recipe files

A recipe file is JSON with `"version": 1`. `normalizeRecipe()` in `src/shared/model.js` reads any older or partial file and fills in defaults, so the app never crashes on a hand-edited file. A file the app cannot parse is skipped and logged.
