# Printing

## Paper sizes

The card size comes from **Style → Paper**: A6, A5, A4, US Letter, Half Letter or a custom size between 50 and 500 mm. A5 is the default, as in the Word template.

## Printing and exporting

The Print panel lists every recipe. Tick the ones you want; **Current only** selects the open recipe. The preview shows the sheets exactly as they will come out.

- **Copies** repeats each recipe. With two cards per sheet the copies fill the free slots, so two copies of a one-page recipe end up on one sheet.
- **Print** sends the job to the selected printer.
- **Export PDF** writes one PDF with all selected recipes. With **One PDF per recipe** it asks for a folder and writes one file per recipe, named after the title.

## Two cards per sheet

**Two cards per sheet** puts two card pages side by side on a sheet of double size:

| Card | Sheet |
| --- | --- |
| A6 | A5 landscape |
| A5 | A4 landscape |
| Half Letter | US Letter landscape |
| A4 | A3 landscape |

Two A5 pages are 296 mm wide and A4 is 297 mm, so plated centres them with half a millimetre to spare on each side. The pages fill the sheets in order, so both pages of a two-page recipe share one sheet. **Cut marks** draws short lines at the top and bottom edge where the sheet gets cut.

## Two-sided printing

**Two-sided printing** has three settings: off, flip on the long edge and flip on the short edge. Pick the one your printer uses for duplex; plated sends it to the printer and arranges the pages to match.

With two-sided printing on, every recipe starts on the front of a card, page 2 goes on the back of the same card, and a recipe with an odd number of pages gets a blank back. The preview labels each side as front or back.

With two cards per sheet the backs depend on how the sheet turns. Flipping on the short edge turns the landscape sheet like a book, so the back of the left card is on the right half of the back side, and plated swaps the slots. Flipping on the long edge turns it like a calendar and keeps the slots. Either way, page 2 of each recipe lands behind its page 1.

The PDF export uses the same arrangement, with the blank backs, so you can print the PDF two-sided from another program.

Many printers cannot print card stock two-sided. If yours refuses, print the fronts and backs as two one-sided jobs or turn the stack by hand.

## Paper thickness

**Paper thickness** tells the printer what it gets: plain paper up to 105 g/m², heavy paper from 106 to 163 g/m², or card stock from 164 g/m². Printers adjust the paper feed and the fuser temperature for thick paper, and toner rubs off card stock printed on the plain setting.

plated reads the media types the printer driver offers (`lpoptions -l`) and picks the matching one, for example "Thick" or "Cardstock". For driverless printers it sends the IPP media type (`stationery-heavyweight`, `cardstock`). With **Use the system dialog** set it in the dialog instead.

## Real size

On Linux and macOS plated prints through CUPS (`lp`) with `print-scaling=none` and the paper size set, so a 148 mm card stays 148 mm wide. Without CUPS, or with **Use the system dialog**, it uses Chromium's print path with no margins and 100 % scale.

Printers cannot print to the very edge of the paper. Most leave 3 to 5 mm. The default right margin of the card is 6 mm, so the text stays clear of it. If your printer cuts off more, raise the margins in Style.

## PDF page size

Chromium rounds page sizes to its own units. An A5 PDF page measures 420 × 595.9 pt, which is 148.2 × 210.2 mm. The cards themselves keep their exact size; only the paper edge moves by up to 0.2 mm.

## Command-line export

plated can export PDFs without opening a window. It uses the style from your settings:

```sh
plated --export Kaiserschmarrn.plated.json --out kaiserschmarrn.pdf
plated --export a.plated.json --export b.plated.json --two-up --out cards.pdf
plated --export Baumkuchen.plated.json --paper A6
```

| Option | Meaning |
| --- | --- |
| `--export <file>` | a recipe file; repeat it for several recipes |
| `--out <file>` | the PDF to write. Defaults to the first recipe's name with `.pdf`. |
| `--paper <size>` | `A6`, `A5`, `A4`, `Letter`, `HalfLetter` or `custom` instead of the size from the style |
| `--two-up` | two card pages per sheet |
| `--duplex <edge>` | `long` or `short`: arrange the pages for two-sided printing |

From source, run `npx electron . --export …` instead of `plated --export …`.
