# Development

```sh
npm install
npm start   # run the app
npm test    # run the unit tests
```

The tests use the Node.js test runner and cover the parts without a UI: the recipe model and its migration, ingredient line parsing, units, the page-break algorithm, paper sizes and two-per-sheet geometry, CUPS media names, the card style, baking value formatting and the translations.

Pull requests and pushes to `main` run the tests and a syntax check of every file in `src` (`.github/workflows/test.yml`). A pushed tag like `v0.2.0` builds the Linux packages and attaches them to a draft release (`.github/workflows/release.yml`).

## Code layout

```
src/main/          Electron main process: window, menu, IPC, settings, recipe folder, printing
src/preload.cjs    Bridge between the windows and the main process
src/renderer/      Interface (app.js, ui/), card renderer (lib/render.js, card.css) and the print page
src/shared/        Logic used by both processes and the tests
src/assets/        App icon and mark
examples/          The four recipes of the Word template, also loaded by "Load the example recipes"
input/             The Word template and its PDFs, kept locally as the design reference (ignored by git)
test/              Unit tests
scripts/           Maintenance scripts, such as the icon render (npm run icon)
```

## How a card is made

`src/renderer/lib/render.js` turns a recipe into page elements in four steps:

1. Every part of the card becomes a block: the title, the details line, one baking stage, a heading, one ingredient row, one step, one tips paragraph.
2. The blocks go into a hidden card of the real content width, and their heights are measured.
3. `paginate()` in `src/shared/layout.js` decides where pages break. Headings carry `keepWithNext`, manual breaks carry `breakBefore`, and the gap above a block disappears at the top of a page.
4. The blocks move into page elements of the paper size, with the running title and page numbers on longer recipes.

The preview and the print page both use this code and `card.css`. The print page runs in a hidden window, places the pages on sheets, and Chromium writes the PDF or hands it to CUPS (`src/main/printing.js`). That is why the PDF matches the preview.

Spacing between blocks in `card.css` is always `padding-top`, never a margin, so the measured heights add up. The values were measured from PDFs made with the Word template.

## Recipe files

A recipe file is JSON with `"version": 1`. `normalizeRecipe()` in `src/shared/model.js` reads any older or partial file and fills in defaults, so the app never crashes on a hand-edited file. A file the app cannot parse is skipped and logged.
