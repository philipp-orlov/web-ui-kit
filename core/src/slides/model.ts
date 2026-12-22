// Copyright (c) 2026 Philipp Orlov

// A presentation as plain immutable data: every edit makes a new one that shares the parts it did not touch. It can be kept as
// JSON. Lengths are in points (1/72 inch). The text of a shape and the cells of a table are those of the word processor.

import { SheetChartKind } from '../sheet/model';
import { ListLevel, Paragraph, ParagraphFormat, Table, TextStyle, paragraph } from '../word/model';

/** The colors that a theme names. One of these in place of '#rrggbb' follows the theme. */
export const SLOTS = ['text', 'background', 'text2', 'background2', 'accent1', 'accent2', 'accent3', 'accent4', 'accent5', 'accent6'] as const;
export type Slot = (typeof SLOTS)[number];

/** '#rrggbb', '#rrggbbaa', or a Slot. */
export type Color = string;

export interface Gradient {
  /** From 0 to 1. */
  stops: { color: Color; at: number }[];
  /** Degrees, clockwise: 0 runs to the right, 90 down. */
  angle: number;
}

export interface PictureFill {
  /** A data URL. */
  image: string;
}

export type Fill = Color | Gradient | PictureFill;

export interface Line {
  color: Color;
  width: number;
  dash?: 'dash' | 'dot';
  /** Arrowheads, for lines. */
  start?: boolean;
  end?: boolean;
}

/** The paragraph styles of a presentation. Body to Body5 are the levels of a list. */
export type StyleName = 'Title' | 'Subtitle' | 'Body' | 'Body2' | 'Body3' | 'Body4' | 'Body5' | 'Text' | 'Shape' | 'Cell' | 'CellHead';

/** What a layout gives a place for. */
export type Role = 'title' | 'subtitle' | 'body' | 'number' | 'footer' | 'date';

export interface TextBody {
  /** Paragraphs with the names of StyleName as their styles. ‹#› stands for the number of the slide. */
  blocks: Paragraph[];
  /** Lists besides those of LISTS. */
  lists?: Record<string, ListLevel[]>;
  valign?: 'middle' | 'bottom';
  /** The room around the text: left, top, right, bottom. */
  inset?: [number, number, number, number];
  /** 'shrink': smaller text when it does not fit. 'grow': a higher shape. */
  fit?: 'shrink' | 'grow';
  /** How much the text was shrunk, 1 when it was not. Worked out when it is missing. */
  scale?: number;
}

interface Base {
  /** Unique on its slide. */
  id: string;
  x: number;
  y: number;
  width: number;
  height: number;
  /** Degrees, clockwise. */
  rotation?: number;
  /** Elements with the same name are selected and moved together. */
  group?: string;
  /** A description for people who do not see it. */
  alt?: string;
  link?: string;
  role?: Role;
}

export interface ShapeElement extends Base {
  type: 'shape';
  /** A name of SHAPES; 'custom' draws `path`. */
  shape: string;
  /** For 'custom': SVG path data in a box of this size. */
  path?: { width: number; height: number; d: string };
  /** The shape's one setting, from 0 to 1: how round, how pointed. */
  adjust?: number;
  flipX?: boolean;
  flipY?: boolean;
  fill?: Fill;
  line?: Line;
  shadow?: boolean;
  text?: TextBody;
}

export interface ImageElement extends Base {
  type: 'image';
  /** A data URL. */
  image: string;
  /** The parts cut off at the left, top, right and bottom, from 0 to 1. */
  crop?: [number, number, number, number];
  /** The outline: 'roundRect' or 'ellipse'; a rectangle without it. */
  shape?: 'roundRect' | 'ellipse';
  flipX?: boolean;
  flipY?: boolean;
  line?: Line;
  shadow?: boolean;
  opacity?: number;
}

export interface TableElement extends Base {
  type: 'table';
  table: Table;
}

export interface ChartElement extends Base {
  type: 'chart';
  kind: SheetChartKind;
  /** The first row holds the names of the series, the first column those of the categories. */
  rows: (string | number | null)[][];
  title?: string;
  stacked?: boolean;
  labels?: boolean;
}

export type SlideElement = ShapeElement | ImageElement | TableElement | ChartElement;

export type Transition = 'fade' | 'push' | 'wipe' | 'zoom';

export interface Slide {
  id: string;
  /** The id of a Layout. */
  layout: string;
  /** From the back to the front. */
  elements: SlideElement[];
  /** In place of the layout's. */
  background?: Fill;
  transition?: Transition;
  notes?: string;
  /** Left out of the show. */
  hidden?: boolean;
}

export interface LookOf {
  text: TextStyle;
  format: ParagraphFormat;
}

export interface Layout {
  id: string;
  name: string;
  /** 'title', 'obj', 'twoObj', 'secHead', 'titleOnly', 'blank': layouts of one kind take each other's place when the theme changes. */
  kind: string;
  background?: Fill;
  /** Behind the elements of every slide with this layout; not to be edited there. */
  decor: SlideElement[];
  /** The places that a new slide gets. */
  places: ShapeElement[];
  /** What this layout changes in the styles of the theme. */
  styles?: Partial<Record<StyleName, Partial<LookOf>>>;
}

export interface Theme {
  name: string;
  colors: Record<Slot, string>;
  headFont: string;
  bodyFont: string;
  /** Colors may be Slots. Without a font: headFont for Title, bodyFont for the others. */
  styles: Record<StyleName, LookOf>;
}

export interface Deck {
  width: number;
  height: number;
  theme: Theme;
  layouts: Layout[];
  slides: Slide[];
  title?: string;
}

export const WIDE = { width: 960, height: 540 };
export const STANDARD = { width: 720, height: 540 };

/** Where the number of the slide goes. */
export const NUMBER = '‹#›';
export const INSET: [number, number, number, number] = [7.2, 3.6, 7.2, 3.6];

const steps = (make: (i: number) => Pick<ListLevel, 'format' | 'text'>): ListLevel[] => Array.from({ length: 9 }, (_, i) => ({ ...make(i), indent: 18 + 27 * i, hanging: 18 }));

/** The lists that every text may name. The first is that of the body text. */
export const LISTS: Record<string, ListLevel[]> = {
  bullet: steps(i => ({ format: 'bullet', text: ['•', '◦', '▪'][i % 3] })),
  number: steps(i => ({ format: (['decimal', 'lowerLetter', 'lowerRoman'] as const)[i % 3], text: `%${i + 1}.` })),
};

export const isHex = (color: string): boolean => color.startsWith('#');
export const colorOf = (theme: Theme, color: Color): string => theme.colors[color as Slot] ?? color;
export const isGradient = (fill: Fill): fill is Gradient => typeof fill === 'object' && 'stops' in fill;
export const isPicture = (fill: Fill): fill is PictureFill => typeof fill === 'object' && 'image' in fill;

export const layoutOf = (deck: Deck, slide: Slide): Layout => deck.layouts.find(l => l.id === slide.layout) ?? deck.layouts[0];
export const backgroundOf = (deck: Deck, slide: Slide): Fill => slide.background ?? layoutOf(deck, slide).background ?? 'background';

/** The first name of this kind that is not taken: 'e4' after 'e1' to 'e3'. */
export function freeId(prefix: string, taken: Iterable<string | undefined>): string {
  let n = 0;
  for (const id of taken) if (id?.startsWith(prefix)) n = Math.max(n, parseInt(id.slice(prefix.length), 10) || 0);
  return `${prefix}${n + 1}`;
}

/** Whether a shape has no text, or none yet. */
export const isEmptyText = (text: TextBody | undefined): boolean => !text || text.blocks.every(b => b.content.length === 0);

/** The style of the text of an element. */
export const styleFor = (e: SlideElement): StyleName =>
  e.type !== 'shape' ? 'Cell' : e.role === 'title' ? 'Title' : e.role === 'subtitle' ? 'Subtitle' : e.role === 'body' ? 'Body' : e.fill || e.line ? 'Shape' : 'Text';

/** Text of one style from lines, for building presentations in code. A tab at the start of a line of body text means one level deeper. */
export function lines(value: string, style: StyleName = 'Text'): Paragraph[] {
  return value.split('\n').map(line => {
    if (style !== 'Body') return paragraph(line, style);
    const level = /^\t*/.exec(line)![0].length;
    return paragraph(line.slice(level), bodyStyle(level), { list: { id: 'bullet', level } });
  });
}

export const bodyStyle = (level: number): StyleName => (['Body', 'Body2', 'Body3', 'Body4', 'Body5'] as const)[Math.min(level, 4)];

type NewShape = Partial<Omit<ShapeElement, 'type' | 'text'>> & { text?: string | TextBody };

/** A shape for building presentations in code; its text may be a string. It gets its id when it is put on a slide. */
export function shape(name: string, x: number, y: number, width: number, height: number, { text, ...rest }: NewShape = {}): ShapeElement {
  const element: ShapeElement = { id: '', type: 'shape', shape: name, x, y, width, height, ...rest };
  if (typeof text === 'string') return { ...element, text: { blocks: lines(text, styleFor(element)), ...(styleFor(element) === 'Shape' && { valign: 'middle' as const }) } };
  return text ? { ...element, text } : element;
}

/** A box of text without a frame, as high as its text. */
export function textBox(x: number, y: number, width: number, text: string | Paragraph[], rest: Partial<TextBody> = {}): ShapeElement {
  const blocks = typeof text === 'string' ? lines(text) : text;
  return shape('rect', x, y, width, 30, { text: { blocks, fit: 'grow', ...rest } });
}

/** Gives the elements ids. */
export const numbered = (elements: SlideElement[]): SlideElement[] => elements.map((e, i) => ({ ...e, id: `e${i + 1}` }));

const TEXTS: Partial<Record<Role, 'Title' | 'Subtitle' | 'Body'>> = { title: 'Title', subtitle: 'Subtitle', body: 'Body' };

/** A slide of a layout with these texts in its places, in order, and more elements. Places without a text stay, empty. */
export function createSlide(deck: Pick<Deck, 'layouts'>, layout: string, texts: (string | null)[] = [], more: SlideElement[] = [], rest: Partial<Omit<Slide, 'layout' | 'elements'>> = {}): Slide {
  const { places } = deck.layouts.find(l => l.id === layout) ?? deck.layouts[0];
  const filled = places.map((place, i): ShapeElement => ({ ...place, text: { ...place.text!, blocks: texts[i] ? lines(texts[i], TEXTS[place.role!] ?? 'Body') : [] } }));
  // null takes the place away
  return { id: '', layout, ...rest, elements: numbered([...filled.filter((_, i) => texts[i] !== null), ...more]) };
}
