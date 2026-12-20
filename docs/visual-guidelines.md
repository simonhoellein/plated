# Visual guidelines

plated shares the dark interface and the icon construction of [Inlay](https://github.com/simonhoellein/inlay). Its own accent is mint instead of amber, so the two apps look related but never get mixed up.

## Name

Write "plated" in lowercase everywhere, in running text too. It is a word, not a brand shout. The command and the packages are `plated`.

## Logo

The logo is the app icon followed by the lowercase wordmark.

| File | Use on |
| --- | --- |
| [`brand/logo-on-dark.svg`](brand/logo-on-dark.svg) | dark backgrounds (wordmark `#f3f3f6`) |
| [`brand/logo-on-light.svg`](brand/logo-on-light.svg) | light backgrounds (wordmark `#17171c`) |

- The wordmark is Space Grotesk Bold, lowercase, letter spacing -0.01 em, set as outlines so it looks the same without the font. Do not retype it in another font.
- The gap between icon and wordmark is about a quarter of the icon height, like in Inlay's logo.
- Keep a clear space of half the icon height around the logo.
- Below 24 px height, use the icon or the mark on its own.
- Do not recolour, stretch, rotate or outline the logo, and do not add shadows or glows.

## App icon

[`src/assets/icon.svg`](../src/assets/icon.svg) is the source. `src/assets/icon.png` is a 1024 × 1024 render with a transparent background, used for the Linux packages, macOS and the Linux icon theme.

The icon is a recipe card with a whisk lying across it. The card shows a small version of the printed card: black title, blue rule, orange amounts with grey ingredient lines and orange step dots. On the 1024 px grid it is built from these layers, bottom to top:

| Layer | Geometry | Colour |
| --- | --- | --- |
| Tile | 880 × 880 at (72, 72), corner radius 200 | linear gradient `#2d2d39` (top left) to `#121217` (bottom right), as in Inlay |
| Card | 420 × 600 at (240, 206), corner radius 40, turned -8° around (460, 512) | linear gradient `#fffdf8` to `#ece5d6`, drop shadow 14/10 px offset, 18 px blur, black at 38 % |
| Title | 236 × 44 at (296, 268), round ends | `#17171d` |
| Rule | 308 × 6 at (296, 338) | `#156082`, the primary colour of the cards |
| Amounts and step dots | 20 px high bars and 10 px dots | `#e97132`, the accent colour of the cards |
| Ingredient and step lines | 20 px high bars, round ends | `#17171d` at 42 % |
| Whisk | three wires 18 px wide (outer loop, inner loop, centre), ferrule 64 × 58, handle 52 × 236, turned 30° around (676, 560) | wires `#8ff2d6` to `#1fb48f`, ferrule `#0f8f73`, handle `#8ff2d6` to `#12a383` with a white highlight at 35 %, same drop shadow as the card |
| Sheen | whole tile | white at 10 % fading out by the middle |

The 72 px transparent margin keeps the icon in line with others in the macOS Dock and Linux launchers.

## Mark

[`src/assets/mark.svg`](../src/assets/mark.svg) is a flat version for small sizes: the card in `#e9e9ee` with the title cut out, and the whisk in the mint gradient with two wires. The card is cut back around the whisk, so the two shapes stay apart at 18 px.

- Use it below 32 px and inside the app. The top bar shows it at 18 px height next to the wordmark set in Space Grotesk.
- Use it on dark backgrounds only. On light backgrounds the card disappears, so use the full icon there.

## Colours

### Brand

| Name | Value | Use |
| --- | --- | --- |
| Mint | `#3dd6b0` | accent colour, buttons, selection |
| Mint light | `#8ff2d6` | start of the whisk gradient |
| Mint deep | `#12a383` | end of the whisk gradient |
| Ink | `#06201a` | text on mint |
| Paper | `#e9e9ee` | card in the mark |

### Card colours

The printed cards keep the colours of the Word template and are set in Style. The icon borrows them so it points to the cards.

| Name | Value | Use on the card |
| --- | --- | --- |
| Primary | `#156082` | title rule, details line, group subheadings and their dotted rule, oven symbols |
| Accent | `#e97132` | amounts, step numbers, bullets |
| Text | `#000000` | everything else |

### Category colours

Each category has a colour, set in Settings. It shows as a dot and a bar in the app and as the background of the category tag on the card. The defaults and the palette for new categories are mid-dark tones with at least 4.6:1 contrast to white, so the white tag text stays readable in print:

| Category | Colour |
| --- | --- |
| Vorspeisen | `#946d13` |
| Salate | `#46813e` |
| Suppen | `#aa5f2f` |
| Hauptgerichte | `#b23f38` |
| Beilagen | `#6d782d` |
| Saucen & Fonds | `#7a4b2a` |
| Desserts | `#b94d7e` |
| Gebäck | `#8e5fb5` |
| Brot | `#936d41` |
| Getränke | `#2e7bab` |

For a lighter colour the tag switches to near-black text (`src/shared/colors.js`).

### Interface

The app UI is dark only. Its tokens live at the top of `src/renderer/styles.css` in three layers, as in Inlay: primitives hold raw values (`--gray-900`, `--mint-400`), semantic tokens say what a value is for (`--ui-panel`, `--ui-accent`), and component tokens size single controls (`--control-h`, `--editor-w`). Rules use semantic and component tokens only.

| Token | Value | Use |
| --- | --- | --- |
| `--ui-canvas` | `#0e0e12` | preview area behind the cards |
| `--ui-bg` | `#131317` | window background, editor column |
| `--ui-panel` | `#18181d` | top bar, rail, side panel, dialogs |
| `--ui-panel-2` | `#1f1f25` | buttons, cards, list rows |
| `--ui-hover` | `#27272e` | hover and the selected segment |
| `--ui-input` | `#111115` | inputs and segmented controls |
| `--ui-border` | `#2e2e36` | borders of controls and cards |
| `--ui-text` | `#ececf1` | text |
| `--ui-muted` | `#a1a1ae` | labels, hints and secondary text |
| `--ui-accent` | `#3dd6b0` | primary buttons, the active panel, focus |
| `--ui-accent-soft` | mint at 14 % | background of active and highlighted items |
| `--ui-accent-text` | `#06201a` | text on the accent |
| `--ui-danger` | `#ff7676` | errors and destructive actions |
| `--ui-success` | `#a6dc6a` | saved state, success messages. Lime, so it does not read as the accent. |

Every text pair meets WCAG AA (4.5:1). Text on the panel is 15.0:1, muted text on a button 6.4:1, mint on the panel 9.6:1, ink on mint 9.3:1 and lime on the panel 11.0:1. The amounts in the editor (`#f5a37a` on an input) reach 9.3:1. Check new pairs against the same limit.

Amounts and step numbers in the editor use `#f5a37a`, a lighter version of the card accent, so the form echoes the card without the dark orange losing contrast on the dark background.

## Interface layout

- The top bar holds the logo, the recipe title with its save state, the recipe actions as icon buttons and one primary **Print** button. Icon-only buttons have a `title` and an `aria-label`.
- The logo is centered over the rail icons and the **Print** button ends where the zoom box below it does. The title is centered on the window; its save and sync state sit to the right of it, so a changing state never moves the title.
- The rail on the left lists Recipes, Style and Print, then Settings after a divider. The side panel next to it shows one of them.
- In Recipes, the library, the editor and the preview sit side by side. The library can be hidden.
- Mint marks the one main action of an area. Everything else uses neutral buttons.
- Dropdowns open a list in the style of the context menu, not the system one (`src/renderer/ui/select.js` does this for every `<select>`). The list opens at the chosen item, marks it with a mint check and can be searched by typing. Options that stand for a category show its colour dot, an empty ring means no category. Other options can carry an icon (`data-icon`); actions such as "Edit categories" sit below a divider (`data-action`).
- Long panels group their settings into collapsible sections that remember whether they were open. Settings splits into tabs (General, Storage, Categories & units) instead.
- Status updates rewrite text in place. A panel is only rebuilt when its layout has to change, so a background sync never makes it flash or jump.

## Typography

| Role | Font |
| --- | --- |
| Wordmark | Space Grotesk Bold (700), lowercase |
| Interface | Inter, 13 px with 1.45 line height, weights 400, 500, 600 and 700 |
| Cards | Absans, the font of the Word template. Bold is drawn by the browser from the regular weight, like Word did. |

All fonts ship with the app through Fontsource under the SIL Open Font License.

## Updating the assets

1. Edit `src/assets/icon.svg`.
2. Run `npm run icon` to render `src/assets/icon.png`. The script uses Electron's Chromium, which draws the gradients and the shadow correctly.
3. Both logo files contain a copy of the icon in a nested `<svg>` with ids prefixed `icon-`. Copy the change there too.
4. If the card or whisk shape changes, update `src/assets/mark.svg` to match.
