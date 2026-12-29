# DESIGN.md — worship-app

The visual system of the whole app (29 December 2026): "Foaia cu versuri și markerul", a lyric
sheet marked with a highlighter. Adrian chose it from two mocked-up directions. It replaces the
dark amber "stage" look and Home's "Standard" card.

## Idea
The team sings from the words and needs one more thing: the key a song starts in. So the page is
a clean sheet, the key stands in front of every title on a yellow marker, and nothing else is
yellow except what is on now and small counts.

## Colour (tokens in `public/styles.css`, both themes; never a literal colour elsewhere)
| Token | Light | Dark | Role |
|---|---|---|---|
| `--background` | white | deep green | the sheet |
| `--surface` | pale green-grey | green | secondary buttons, fields, the menu, the section on now |
| `--text` / `--text-muted` | ink green | near white | words / hints, labels |
| `--accent-fill` / `--on-accent` | yellow / ink | yellow / ink | the marker: keys, what is on now, counts |
| `--action-fill` / `--on-action` | ink / white | near white / ink | the one primary action |
| `--select-fill` / `--on-select` | grey-green / ink | mid green / white | the selected option, the current row |
| `--accent-line` | ink | yellow | the line round what is picked or dragged |
| `--live-fill` | red | red | LIVE |

Every text pair is in `scripts/check-contrast.js` (WCAG AA in both themes). The projector never
changes: black, white text, the system font.

## Type
Atkinson Hyperlegible Next (SIL OFL 1.1), served by the app (`public/fonts`), so it works offline.
Titles 800, row titles 700, lyrics 1.375 rem (1.75 rem for the section on now). No capitals as
decoration.

## Components
- **Key mark** (`PAGE.keyMark`; `.key-tile`, `.item-key`, `.now-item-key`): before the title in
  every list; `.key-start` is the large one, by the title of the open song.
- **Row**: no box; `[key] title`, what is not a song says so in small muted text. Hover fills it.
- **Programme strip** (`public/programme-strip.js`): live and the console; one segment per item,
  the current one wider and on the marker. It only shows, it cannot be tapped.
- **Song page**: title, key, lyrics; everything else in the "⋯" panel (`#song-more`).
- **Panels, dialogs, menus**: the sheet's colour with a 1 px border.

## Layout
Phone first. On phones, live puts the strip and the words first; who has the projector and
"Încheie evenimentul" come after them.

## Motion
What a finger moves (the follow page's slide, its "Aa" sheet) uses the spring in
`public/spring.js`: from where it is, at the speed it has, no bounce, and it can be caught at any
moment. It leaves the way it came. With reduced motion things fade instead. Nothing else moves
on its own: the page is read while singing.
