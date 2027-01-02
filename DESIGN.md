# DESIGN.md — worship-app

The visual system of the whole app (31 December 2026): "Bleumarin și auriu cald", a lyric sheet in
dark navy with one warm gold marker. Adrian took the shades from the church's translation page
(Sanctuary Voice), so the two look like one family.

## Idea
The team sings from the words and needs one more thing: the key a song starts in. So the page is
a clean sheet and the key stands in front of every title. A full gold fill is rare: the open song's
key, what is on now and small counts. In a list the keys are gold letters on a quiet fill.

## Colour (tokens in `public/styles.css`, both themes; never a literal colour elsewhere)
| Token | Light | Dark | Role |
|---|---|---|---|
| `--background` | near white, lavender | navy `#15193a` | the sheet |
| `--surface` | pale lavender | indigo navy `#222957` | secondary buttons, fields, the menu, the section on now |
| `--border` | lavender | `#3d4370` | fine lines |
| `--text` / `--text-muted` | navy / slate | white / lavender `#a8aed5` | words / hints, labels |
| `--key-fill` / `--on-key` | lavender / indigo | `#2f2d4b` / gold | a song's key in a list |
| `--accent-fill` / `--on-accent` | gold / navy | gold `#f5b83d` / navy | the marker: the open song's key, what is on now, counts |
| `--action-fill` / `--on-action` | navy / white | pale lavender / navy | the one primary action |
| `--select-fill` / `--on-select` | lavender / navy | mid indigo / white | the selected option |
| `--current-fill` / `--on-current` | lavender / navy | mid indigo / white | the current row, the section on now, the current page in the menu (`--on-menu`: its icon) |
| `--accent-line` | navy | gold | the line round what is picked or dragged |
| `--live-fill` | red | red | LIVE |

Two more shades have the same tokens in both themes: "Neagră" (`[data-palette="black"]`, the black
`#141318` and bright amber `#e8a33d` the app had until 29 December 2026; there the primary action and the
selected option are amber too, as Adrian asked) and "Caldă" (`[data-palette="warm"]`, a black towards brown, honey yellow). Each person
picks one in "Mai mult" → Preferințe, like the theme; the owner sets the church default in Setări.
A new or changed colour token goes into every shade.

Every text pair is in `scripts/check-contrast.js` (WCAG AA in both themes). The projector never
changes: black, white text, the system font.

## Type
Atkinson Hyperlegible Next (SIL OFL 1.1), served by the app (`public/fonts`), so it works offline.
Titles 800, row titles 700, lyrics 1.375 rem (1.75 rem for the section on now). No capitals as
decoration.

## Components
- **Key mark** (`PAGE.keyMark`; `.key-tile`, `.item-key`, `.now-item-key`): before the title in
  every list, quiet; `.key-start` is the large gold one, by the title of the open song.
- **Row**: no box; `[key] title`, what is not a song says so in small muted text. Hover fills it.
- **Programme strip** (`public/programme-strip.js`): live and the console; one segment per item,
  a song with its key and title, the current one wider and on the marker, the rest thin. A tap
  on another song goes there, as in the list; what does not fit scrolls sideways.
- **Song page**: title, key, lyrics; everything else in the "⋯" panel (`#song-more`).
- **Panels, dialogs, menus**: the sheet's colour with a 1 px border.

## Airy and easy to use
Adrian's two goals (2 January 2027), on phones first; Acasă and Biblioteca are the model.
- Side margin 20 px, the page title 2 rem on its own row with at most two round icon actions, 20 px
  under it, 36 px between groups. Space separates first, then a fill; a border is the last choice.
- Acasă starts with three tiles (`.home-tile`, Adrian, 2 Jan 2027): the team, tall, on the left; the next
  days and the songs on the right; each opens its page. Then "Urmează". During a service the live card comes first.
- One card per screen (`.now-card`), for what matters now; lists are plain rows, 64 px (72 px with a
  second line), and the whole row opens the item. On a card, keys and answers stand on `--background`.
- Evenimente, Echipa and "Mai mult" are groups (Adrian, 2 Jan 2027): a small title (`.group-title`), then the
  rows on one `.group-card` with a thin line between them, icon or plate left, value and arrow right. Evenimente
  shows Viitoare (the next event on `.next-card`) or Trecute, never both. A long list starts short, with "Arată toate (N)".
- What can be done with one thing (a person's account) is on its card, not in a "⋯" on every row; choices
  rarely changed fold under a row that says what is on ("Aspect", "Vezi aplicația ca").
- The main action of a page is top right; a round icon button (`.round-action`) only for what
  everybody knows (plus, bell, search, filter), always with a name for a screen reader.
- One search field above a list. Filters open from the icon in it, in a sheet; what is on is said
  above the list, with "Arată toate". From 900 px there is room for them in a row.
- A count stands for names when one tap shows the names (the team on Acasă).
- The live pages, the console and the follow page stay compact: speed comes first there.

## Layout
What a page is for comes first. The head is one bar: back, the title with one line of facts, the
actions, "⋯". Facts that matter less (notes, summaries, the usual state, counts of 0) never push
the main list down: on wide screens they stand in the side column, on phones after the list; the
rare tools are in "⋯". A button is as wide as its words, a tab row too. The event page is the
model (`public/event.html`).

The same on every page: Acasă opens with the next service on its card; Biblioteca and Media with their list (upload
forms behind "Adaugă"); live and the console have one row on top. An explanation is behind the
"i" by its heading (`data-info-tip`), not a paragraph. Never say twice what a button says.

The projector column (the console, live) has the preview, the sources and, while a video is
prepared, its bar; everything chosen rarely (screens, background, clock, key, video, translation)
is a row behind the "⋯" next to "Proiector" (`public/projector-settings.js`).

Phone first. On phones, live and the console put the strip and the words (or the list) first;
who has the projector, the screens and "Încheie evenimentul" come after them.

## Motion
What a finger moves (the follow page's slide, its "Aa" sheet) uses the spring in
`public/spring.js`: from where it is, at the speed it has, no bounce, and it can be caught at any
moment. It leaves the way it came. With reduced motion things fade instead. Nothing else moves
on its own: the page is read while singing.
