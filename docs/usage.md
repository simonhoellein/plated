# Usage guide

## The first start

On the first start, plated shows a welcome screen with two steps. The first sets the app language. The second sets where the recipes are kept: the local folder, or a folder on your Nextcloud or another WebDAV server. The second step has the same controls as **Settings → Storage**. Escape closes the screen and keeps the defaults. You can change both later in **Settings**.

## The recipe folder

plated keeps every recipe as one file in a folder, `~/Documents/plated` unless you pick another one in **Settings → Storage**. The file is named after the title, for example `Rezept.plated.json`, and gets renamed when the title changes. If two recipes share a title, the second file becomes `Rezept 2.plated.json`.

The categories, units and card style are stored in the folder as well, in `plated-library.json`. Whoever opens the folder, for example through Syncthing, gets the same ones. On the first start after an update, plated writes your current ones there.

The app watches the folder. A recipe added or changed by Syncthing, Nextcloud or a text editor shows up right away. If the recipe you have open changes on disk while you have no unsaved edits, plated loads the new version and tells you.

Instead of a local folder, plated can also work on a folder on your Nextcloud or another WebDAV server, so several people can edit the same recipes. [Nextcloud and WebDAV](nextcloud.md) explains how to connect, how conflicts work and how the login is protected.

plated saves on its own, shortly after you stop typing and when you switch recipes or close the window. The top bar shows "Edited" until the save is done. A new recipe nobody has typed into is not saved at all.

**Delete** moves the file to the system trash. Where there is no trash, for example on some network drives, the file goes to a hidden `.deleted` folder inside the recipe folder.

The library footer has buttons to import `.plated.json` files from elsewhere and to open the folder in your file manager. An empty library also offers to load the example recipes. If an imported file names a category this library doesn't have, plated uses a category with the same name or adds it.

## The library

The list on the left groups recipes by category, in the order the categories have in Settings. Each group shows the category colour, and each recipe has a bar in that colour. Recipes without a category come last. The search box looks at titles, ingredient names and group titles; press Enter to open the first match. The switch below it filters cooking or baking recipes, and the menu filters one category.

The button next to the title hides the list to give the editor more room. The same button in the editor brings it back.

### Context menu

Right-click a recipe in the list, or press the menu key or Shift+F10 on it, for these actions. They work on that recipe whether it is open or not:

| Action | What it does |
| --- | --- |
| Open | opens the recipe in the editor (only shown for recipes that are not open) |
| Rename | turns the row into a text field; Enter or clicking elsewhere keeps the new title, Escape cancels. The file is renamed too. |
| Category | moves the recipe to another category, or to none |
| Type | switches between cooking and baking |
| Duplicate | saves a copy with "(2)" after the title and opens it |
| Print … | opens the Print panel with only this recipe selected |
| Add to print / Remove from print | adds the recipe to the Print panel's selection or takes it out, to collect several recipes for one print |
| Export as PDF … | saves this recipe as a PDF with the current print settings |
| Export as plated file … | saves this recipe as a `.plated.json` file, with its category name and colour, for someone else to import. File → Export Recipe File… does the same for the open recipe. |
| Copy share link | copies a link to the [web viewer](#sharing-recipes) that shows this recipe |
| Show in file manager | opens the recipe folder with the file selected |
| Delete … | moves the file to the trash after asking |

Changes to the open recipe go through undo like edits in the editor. In the list, F2 renames the focused recipe, Delete deletes it, and the arrow keys move between recipes.

## Writing a recipe

### Title, category and portions

The switch at the top makes the recipe a cooking or a baking recipe. Next to it is the owner, the person who created the recipe; the menu changes it to you or to anyone else who owns a recipe in the library. The card prints the owner when **Author** is on in the style. The category menu lists your categories, with the colour of the chosen one next to it; its last entry opens the Settings to edit them.

A title too long for one line gets smaller on the card until it fits, down to 12 pt. The button next to the title field switches this recipe to wrapping instead: the title keeps its full size and breaks onto more lines. A title that does not fit on one line even at 12 pt wraps in either mode, and the preview says so.

Portions have an amount and a label. Without a label the card says "4 Portionen". With a label you can write "12 Stücke" or "1 Springform Ø 26 cm". A label without an amount prints on its own.

### Baking stages

Baking recipes have a Baking section. Each stage has:

- a heat mode, picked from the oven symbols: Ober-/Unterhitze, Umluft, Heißluft, Oberhitze, Unterhitze, Grill, Umluft-Grill, Pizzastufe and Dampf
- a temperature in °C
- a duration in minutes or hours. A range like `35-40` prints as "35–40 min".
- the rack: top, middle or bottom
- preheating
- a short note, for example "pro Schicht, bis goldbraun"

**Baking stage** adds another one, for recipes that start hot and finish lower. The card shows one line per stage and numbers them when there are several. A stage without temperature, time, rack or note stays off the card.

### Ingredients

**With amounts** shows an amount, a unit and a name per row, like the table in the Word template. **Bullet list** shows only the name.

Switching to a bullet list asks for confirmation and removes all amounts and units. Ingredient names and groups stay unchanged. Undo restores the previous layout and values.

- Enter adds a row below and Backspace in an empty row removes it. The arrow keys move between rows.
- The unit field suggests the units from Settings and every unit used in your recipes. Type to filter them, or use the arrow to open the list. Use the arrow keys and Enter to choose a suggestion. Anything else can be typed in, such as "Stangen" or "Zweige". An empty unit is fine ("2 Karotten").
- Drag a row by its handle on the left to move it, also into another group.
- **Group** adds a group with its own subheading, such as "Teig" and "Füllung". On the card the subheading is in the primary colour, starts at the left edge of the text and has a dotted line under the whole row.
- **Paste as text** takes a whole list. Each line like "250 g Butter" or "1 Prise Salz" becomes a row with amount, unit and name, and a line ending in a colon ("Teig:") starts a group. Pasting several lines straight into a row does the same.

Empty rows never reach the card. A recipe without ingredients has no Zutaten section.

### Steps

Each step is one text field. Enter starts a new step at the cursor, Shift+Enter starts a new line inside the step. Backspace at the start of a step joins it with the one before. Pasting a numbered list into an empty step makes one step per line and drops the numbers. A pasted line ending in a colon ("Für die Creme:") becomes a subheading.

**Group** adds a subheading to the steps, such as "Für die Creme" and "Für die Sauce". It looks like an ingredient group on the card. The step numbers run on across subheadings. The numbering symbol next to a subheading starts the steps below it again at 1. A subheading without a step below it does not print.

The page symbol next to a step or subheading starts it on a new page.

### Tips

Text in the Tips field prints under "Tipps:" in a smaller, lighter type. A blank line starts a new paragraph.

### Page breaks

Recipes that do not fit on one page continue on the next one. plated keeps a heading together with its first row and never ends a page with a subheading. Every page of a longer recipe shows the page number, and the pages after the first one carry the title at the top.

Under **Page breaks** you can start the ingredients, the method or the tips on a new page.

### Undo

Ctrl+Z and Ctrl+Shift+Z undo and redo edits of the open recipe. Typing in one field counts as one step until you pause or move to another field.

## Style

The Style panel sets how every card looks. The recipes contain no styling, so a change here changes all cards. While no recipe is open, the preview shows a sample recipe.

- **Paper**: the card size and the margins in mm. The defaults are A5 with the margins of the Word template, except the bottom margin, which is 14 mm instead of 20 mm to leave room for the baking line.
- **Type and colours**: the font (Absans, Inter, Space Grotesk or the name of any installed font) and the three colours: text, the title rule with the details line and the group subheadings, and the amounts with the step numbers.
- **Font sizes**: title, details line, headings, text and tips, in pt. The amount column is 20 mm wide and grows by itself for long amounts like "4 Stangen".
- **Card header**: the category tag and the details under the title (portions, date, author), and the card language, German or English. The category appears as a tag in its colour in the upper right corner of the first page, in the top margin above the title. The author name comes from Settings, the date is the day the recipe was created.

**Reset to the template** brings back the values of the Word template.

## Sharing recipes

**Copy share link** in a recipe's context menu copies a link to the [plated web viewer](https://github.com/simonhoellein/plated-web). Anyone can open the link in a browser without installing plated. They can read the recipe on a phone, print it as a card in the default plated style, or download the `.plated.json` file and import it.

The whole recipe, plus the name and colour of its category, is compressed into the part of the link after `#`. Browsers do not send that part to the server, so the recipe is not stored or seen anywhere except in the link. Because of that the link grows with the recipe. A typical recipe makes a link of 1 to 3 KB. plated warns when a link gets so long that some messengers might cut it off.

To use your own viewer, for example one you host with Docker, enter its address under **Settings → General → Web viewer for links**.

## Settings

The settings have three tabs.

**General**

- **App language**: German or English. The card language is separate and lives in Style.
- **Author**: your name for the card header and the owner of new recipes. With a Nextcloud library it comes from your Nextcloud account and cannot be edited in plated.
- **Web viewer for links**: the address that share links point to, see [Sharing recipes](#sharing-recipes). Leave it empty to use the default viewer.
- **About plated**: the version, whether a newer one is out, and **Look for new versions at start**. **Check for updates** asks right away, **Update …** opens the update dialog (when a newer version is out and plated can install it, the button reads **Update now** and starts right away), see [Updates](#updates).

**Storage**

- The switch between the local folder and a Nextcloud or WebDAV server, see [Nextcloud and WebDAV](nextcloud.md). With the local folder, it shows where the recipe files live. With the server active, it shows the sync status and any conflicts, with buttons to sync now, to copy local recipes to the server, to match up categories and units between the two folders, and to remove the server.

**Categories & units**

- **Categories**: these, the units and the style belong to the recipe folder, so they change when you switch folders. Rename them in place, pick a colour with the round swatch, change the order with the arrows or add new ones. A new category gets the next unused colour. Removing a category that recipes use asks where those recipes should go. The default colours all have at least 4.6:1 contrast to the white text of the card tag; keep new colours dark enough for that too. **Edit categories …** in the editor's category menu opens this tab.
- **Units**: the unit suggestions for the ingredient table. **Restore defaults** brings back g, kg, ml, l, TL, EL, Prise, Stk and Pck.

## Updates

A few seconds after the start, and then once a day while it runs, plated asks GitHub for the number of the latest release. Drafts and pre-releases do not count. When a newer version is out, a note in the lower right corner says so and an **Update** button appears in the top bar. Both open **Update plated**, which knows how plated was installed (pacman, deb or rpm package, AppImage, macOS build or source folder).

**Update now** installs the new version for you and shows the progress:

- **Linux packages** (pacman, deb, rpm, openSUSE): plated downloads the package, checks it against the release's `SHA256SUMS.txt` and installs it with your package manager. Your system asks for an administrator password through polkit (`pkexec`), which desktop systems ship. Which password that is depends on the system's polkit rules: usually your own, on some systems root's. If you can only become root with `sudo`, update by hand.
- **AppImage**: plated downloads the new AppImage next to the old one, checks it and makes it executable. After the restart the new version deletes the old file. The folder has to be writable.
- **From source**: plated runs `git fetch --tags`, `git checkout v<version>` and `npm ci` in its source folder. Uncommitted changes to tracked files stop the update, so nothing is lost.
- **macOS build**: the same in the source folder the app was built from, then `npm run dist:mac:app`. On restart the new `plated.app` replaces the old one. Apps built before this feature do not know their source folder; **Choose source folder …** asks for it once.

When everything is in place, **Restart now** starts the new version. If you close the dialog meanwhile, the update carries on and a note tells you when it is ready or failed. When something goes wrong, the dialog shows what happened together with **Update by hand**, the steps and command for your system with buttons to copy the command, download the new file and open the release page. Downloads that are left over from an update are removed at the next start.

The **Help** menu has **Update plated…** and **Check for Updates…**, which also says when plated is up to date or the check failed, and links to the release notes, this guide and the issue tracker.

Switch the check off in **Settings → General**, or with `PLATED_NO_UPDATE_CHECK=1`. The Help menu and **Check for updates** still work then.

## Keyboard shortcuts

| Keys | Action |
| --- | --- |
| Ctrl+N | New recipe |
| F2 | Rename the recipe focused in the list |
| Delete | Delete the recipe focused in the list |
| Menu key or Shift+F10 | Context menu of the recipe focused in the list |
| Ctrl+D | Duplicate the recipe |
| Ctrl+F | Search the recipes |
| Ctrl+Z / Ctrl+Shift+Z | Undo / redo |
| Ctrl+E | Export a PDF |
| Ctrl+P | Open the Print panel |
| Ctrl+1, 2, 3 | Recipes, Style, Print |
| Ctrl+, | Settings |

On macOS use Cmd instead of Ctrl.
