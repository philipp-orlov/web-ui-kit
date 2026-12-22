# presentation

Slides in one tag, with a panel or a ribbon of controls and a full-screen show. It reads and writes `.pptx` files in the
browser, with no server and no third-party library.

```html
<ui-presentation style="height: 100vh" [(presentation)]="deck" [(fileName)]="name" (opened)="onOpened($event)" />
```

```ts
import { PresentationComponent, createDeck, createSlide, shape } from '@web-ui-kit/angular/presentation';

deck = signal(createDeck(d => [
  createSlide(d, 'title', ['Results', 'The year in ten minutes']),
  createSlide(d, 'obj', ['Plan', 'First\n\tOne level down\nSecond'], [
    shape('rightArrow', 600, 300, 200, 80, { fill: 'accent1', text: 'Next' }),
  ]),
], 'Ocean'));
```

The element fills its box: give it a height. The icons need the Material Icons font, as the other components do.

| Member | What it does |
| --- | --- |
| `presentation` (two-way) | The slides with their theme, a `Deck`. It is plain data: keep it as JSON if you like. Every edit sets a new object. |
| `fileName` (two-way) | The name that the file is saved under. |
| `controls` | `'panel'` (the default) or `'ribbon'`. See below. |
| `readonly` | Shows the slides without the controls. They can be searched and played. |
| `save` | What Save does with `{ name, bytes }`. The default downloads the file. Return a promise to send it to a server; a rejection is shown. |
| `opened` | A file was opened. `warnings` name the content that the presentation does not keep. |
| `open(data, name?)` | Shows a `.pptx` file (a `Blob` or bytes). Rejects with a sentence for the person. |
| `toPptx()` | A promise of the presentation as the bytes of a `.pptx` file. |
| `goTo(slide)` | Shows a slide by its number, from 1. Returns false when there is no such slide. |
| `play(from?)` | Starts the show at a slide, by its number. The default is the first slide. Call it from a click: browsers allow the full screen only then. |

Lengths are in points (1/72 inch). A wide slide is 960 × 540, a standard one 720 × 540.

## Slides in code

`createSlide(deck, layout, texts, more?, rest?)` fills the places of a layout in their order. `null` leaves a place out. A tab at the
start of a line puts it one level down.

| Layout | Its places |
| --- | --- |
| `title`, `secHead` | Title, subtitle |
| `obj` | Title, text |
| `twoObj` | Title, text on the left, text on the right |
| `titleOnly` | Title |
| `blank` | None |

A color is `'#rrggbb'` or the name of a theme color: `text`, `background`, `text2`, `background2`, `accent1` to `accent6`. A theme color
follows the theme. The themes are Paper, Ink, Ocean, Forest, Sunset and Slate.

## Controls

```html
<ui-presentation controls="ribbon" />
```

| `controls` | What stands around the slide |
| --- | --- |
| `'panel'` | A toolbar, and a panel beside the slide. **Format** has the style, the text and the place of what is selected. **Design** has the theme, the layout, the background and the transition. A second click on the button hides the panel. |
| `'ribbon'` | A ribbon with the tabs Home, Insert, Design, Transitions and Slide show, and one more for the selected object. |

Both edit the same presentation in the same way, and can be exchanged at any time. The column of slides stands on the left, the
notes for the speaker below the slide.

## What it can do

- Text: fonts, sizes, colors, highlight, alignment, line spacing, lists with levels, links. It shrinks to fit, or its box grows.
- Shapes, lines and connectors: fill, gradient, border, shadow, arrowheads. Drag, size, turn, flip, align, distribute, group, order.
- Pictures: insert, paste or drop; cut off the sides, round the corners, opacity, border.
- Tables: rows, columns, merged cells, fills, lines.
- Charts: column, bar, line, area, pie and donut, with their numbers in a grid that takes formulas. The file holds them as real charts.
- Design: six themes, six layouts, backgrounds, slide numbers, 16:9 and 4:3.
- Show: the whole screen, four transitions, links, hidden slides.
- Find and replace on all slides, undo and redo, zoom, print (or PDF).

| Keys (⌘ on a Mac) | |
| --- | --- |
| Enter, F2, or typing | Change the text of the selected object, or the numbers of a chart |
| Escape | Leave the text; then select nothing |
| Tab; with Shift | Next object, the one before; in a list one level down, up |
| Arrows; with Shift | Move the object by 1 point, by 10 |
| Ctrl+A, D, G; Ctrl+Shift+G | Select all, duplicate, group; ungroup |
| Ctrl+], [; with Shift | Forward, backward; to the front, to the back |
| Ctrl+B, I, U | Bold, italic, underline |
| Ctrl+Z, Y, F, S | Undo, redo, find, save |
| Ctrl+Enter; with Shift | Play from this slide; from the first |

| Keys in the show | |
| --- | --- |
| Arrows, Space, Page Down, or a click | Next slide, the one before |
| A number and Enter | To that slide |
| B, W | A black, a white screen |
| Escape | End the show |

## With the mouse

| To do this | Do this |
| --- | --- |
| Change a text or a cell | Double-click it. |
| Move, size or turn | Drag the object, a handle at its edge, or the handle above it. Lines show when edges and centers line up. |
| Select several objects | Drag a frame around them, or click them with Shift. |
| Copy an object | Drag it with Alt. |
| Put slides in another order | Drag them in the column on the left. |
| Everything else | Right-click an object, a cell or a slide. |

## What it does not do

WARNING: Saving over a file that was opened loses the content below. The presentation names what it found in a notice, and
`opened` passes the same sentences on.

- Animations of single objects, comments, sound, video, diagrams, equations and embedded objects are left out.
- Charts of other kinds are left out. Vertical text becomes horizontal.
- Some shapes are replaced with similar ones.

There is no separate view for the speaker. Layouts cannot be edited; those of an opened file are kept.

## Using the parts

`@web-ui-kit/core/slides` holds everything but the controls, without a framework: the `Deck`, every edit as a function from one
`DeckState` to the next, `readPptx` and `writePptx`, and `DeckEditor` with `Stage`, `SlideList` and `present`, which work in any element.

## Demo

`npm run demo` in `angular/` serves a page with this component, the text editor and the spreadsheet: http://localhost:4200.
