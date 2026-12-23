<h1>
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/brand/logo-on-dark.svg">
    <img alt="plated" src="docs/brand/logo-on-light.svg" height="72">
  </picture>
</h1>

[![Latest release](https://img.shields.io/github/v/release/simonhoellein/plated?sort=semver)](https://github.com/simonhoellein/plated/releases/latest)
[![Release date](https://img.shields.io/github/release-date/simonhoellein/plated)](https://github.com/simonhoellein/plated/releases/latest)
[![Tests](https://github.com/simonhoellein/plated/actions/workflows/test.yml/badge.svg?branch=main)](https://github.com/simonhoellein/plated/actions/workflows/test.yml)
[![License: MIT](https://img.shields.io/github/license/simonhoellein/plated)](LICENSE)


plated is a desktop app for recipe cards. You write the recipe, plated lays it out in one fixed style and prints it or saves it as a PDF. It replaces my old Word recipe template, and the cards look like the ones that template made: Absans, a blue title rule, orange amounts and step numbers, on A5.

It runs on Linux and macOS and works offline. At start it asks GitHub whether a newer version is out, which you can switch off in the settings.

![The plated editor with the Baumkuchen recipe, its baking stage and the A5 card preview](docs/screenshots/editor.webp)

| Set the card style once | Print two A5 cards on one A4 sheet |
| --- | --- |
| ![The Style panel with paper, margins, font, colours and header fields](docs/screenshots/style.webp) | ![The Print panel with Demi Glace on two A5 pages side by side on A4 landscape](docs/screenshots/print.webp) |

## Features

- Cooking and baking recipes. Baking recipes get oven settings on the card: heat mode as an oven symbol, temperature, time, rack and preheating, with as many stages as the recipe needs.
- Categories you set up yourself (Vorspeisen, Salate, Hauptgerichte, Desserts …), each with its own colour. The library groups recipes by them, and the card shows the category as a coloured tag in the upper right corner.
- Portions with a free label, so "12 Stücke" or "1 Springform Ø 26 cm" work too.
- Ingredients as a table with amount and unit, or as a plain bullet list. Units come from a list you can edit, and any other unit can be typed in. Ingredients can be split into groups such as Teig and Füllung, and the steps can get subheadings the same way.
- Pasting "250 g Butter" lines fills in amount, unit and name.
- Zubereitung and Tipps are optional. A recipe with only Zutaten prints only Zutaten.
- Long recipes continue on the next page, with the title and page numbers on every page. You can also start a section or a step on a new page.
- The style (paper, margins, font, colours, sizes, header fields, card language) lives in one place and applies to every recipe.
- Long titles get smaller until they fit on one line. A switch per recipe lets the title wrap instead.
- Paper sizes A6, A5, A4, US Letter, Half Letter or your own size. Two cards can share one sheet of double size, with cut marks.
- Two-sided printing puts page 2 of a recipe on the back of the same card, also with two cards per sheet. A paper thickness setting tells the printer to expect card stock.
- Print directly at 100 % scale or export a PDF, for one recipe or many.
- Share a recipe as a link. The [plated web viewer](https://github.com/simonhoellein/plated-web) shows it in any browser, and the recipe travels inside the link rather than being stored on a server.
- Every recipe is a `.plated.json` file in a folder you choose, so Syncthing or Nextcloud can sync it. Changes from outside show up in the app.
- Optionally, the recipes can live in a folder on your Nextcloud or another WebDAV server, for cooking together. plated logs in through the browser (single sign-on with authentik works), keeps a copy so it works offline, and asks before anybody's changes get overwritten. A switch in the settings goes back to the local folder at any time, and each recipe shows who created it.
- German and English interface.

The [usage guide](docs/usage.md) describes each feature.

## Install

Download the package for your distribution from the [releases page](https://github.com/simonhoellein/plated/releases):

| System | Install |
| --- | --- |
| Arch, CachyOS, Manjaro | `sudo pacman -U plated-<version>-x64.pacman` |
| Debian, Ubuntu | `sudo apt install ./plated-<version>-amd64.deb` |
| Fedora | `sudo dnf install ./plated-<version>-x86_64.rpm` |
| openSUSE | `sudo zypper install --allow-unsigned-rpm ./plated-<version>-x86_64.rpm` |
| Any distribution | `chmod +x plated-<version>-x86_64.AppImage`, then run the file |

There is no prebuilt macOS package. To run plated from source you need Node.js 20 or newer:

```sh
npm ci
npm start
```

[Installing and building](docs/install.md) covers macOS builds, the Linux packages and [updating](docs/install.md#updating).

## Quick start

1. Start plated. On the first start a welcome screen asks for the app language and where the recipes are kept: a folder on this computer or a Nextcloud or WebDAV server. The recipe list is empty at first. **Load the example recipes** adds four recipes from the old Word template to try things out.
2. Click **New recipe**, type a title and pick Cooking or Baking.
3. Fill in the ingredients and steps. The card on the right updates as you type, and plated saves on its own.
4. Open **Style** once and check paper, margins and colours. The defaults match the Word template.
5. Open **Print**, tick the recipes and print or export a PDF.

## Documentation

- [Usage guide](docs/usage.md): recipes, the editor, styles and settings
- [Printing](docs/printing.md): paper sizes, two cards per sheet, real-size printing and command-line export
- [Nextcloud and WebDAV](docs/nextcloud.md): sharing the recipes on a server, conflicts and how the login is protected
- [Installing and building](docs/install.md): packages, running from source, Linux and macOS builds
- [Development](docs/development.md): tests and code layout
- [Visual guidelines](docs/visual-guidelines.md): logo, app icon, colours and type

## Credits

plated is a sibling of [plated](https://github.com/simonhoellein/plated) and shares its interface design. The fonts come from [Fontsource](https://fontsource.org) under the SIL Open Font License: Absans by Collletttivo for the cards, Inter for the interface and Space Grotesk for the wordmark.
