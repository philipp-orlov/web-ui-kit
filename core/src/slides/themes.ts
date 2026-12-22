// Copyright (c) 2026 Philipp Orlov

// The themes that a presentation can start from, and the layouts of their slides.

import { Deck, Fill, Layout, LookOf, Role, ShapeElement, Slide, SlideElement, StyleName, Theme, WIDE, createSlide, numbered, shape } from './model';

type Colors = [text: string, background: string, text2: string, background2: string, ...accents: [string, string, string, string, string, string]];

interface Design {
  name: string;
  colors: Colors;
  head: string;
  body: string;
  boldTitle?: boolean;
  /** The background of title and section slides, and what stands on all slides. */
  cover: Fill;
  coverText?: string;
  decor: (cover: boolean) => SlideElement[];
}

const bar = (x: number, y: number, width: number, height: number, fill: Fill): SlideElement => shape('rect', x, y, width, height, { fill });

const DESIGNS: Design[] = [
  { name: 'Paper', colors: ['#202124', '#ffffff', '#44546a', '#eef1f5', '#2f6fde', '#f28e2b', '#59a14f', '#e15759', '#8a63d2', '#2aa5a0'], head: 'Calibri Light', body: 'Calibri', cover: 'background', decor: cover => (cover ? [bar(72, 322, 96, 4, 'accent1')] : []) },
  { name: 'Ink', colors: ['#f5f5f7', '#16181d', '#a8b0bd', '#262a33', '#4ea1ff', '#ffb454', '#5fd38d', '#ff7a85', '#b794f6', '#4fd1c5'], head: 'Calibri', body: 'Calibri', boldTitle: true, cover: { stops: [{ color: '#16181d', at: 0 }, { color: '#2b3245', at: 1 }], angle: 45 }, decor: () => [bar(0, 0, 8, 540, 'accent1')] },
  { name: 'Ocean', colors: ['#12344d', '#ffffff', '#1f6f8b', '#e6f3f7', '#1f8ab0', '#16a596', '#f6ae2d', '#f26419', '#2f4858', '#86bbd8'], head: 'Trebuchet MS', body: 'Trebuchet MS', boldTitle: true, cover: { stops: [{ color: '#0f3b57', at: 0 }, { color: '#1f8ab0', at: 1 }], angle: 30 }, coverText: 'background', decor: cover => (cover ? [] : [bar(0, 528, 960, 12, 'accent1')]) },
  { name: 'Forest', colors: ['#22301f', '#fbfaf5', '#4b6043', '#e9eddc', '#4f7942', '#c08a2d', '#87986a', '#a44a3f', '#5b7f95', '#7a5c3e'], head: 'Georgia', body: 'Georgia', cover: 'background2', decor: cover => [bar(0, 0, cover ? 960 : 24, cover ? 24 : 540, 'accent1')] },
  { name: 'Sunset', colors: ['#3b1f2b', '#fffaf5', '#8c3a4b', '#fdebdf', '#e4572e', '#f3a712', '#a23b72', '#6b4e71', '#2e86ab', '#c0a062'], head: 'Georgia', body: 'Calibri', boldTitle: true, cover: { stops: [{ color: '#a23b72', at: 0 }, { color: '#e4572e', at: 0.6 }, { color: '#f3a712', at: 1 }], angle: 35 }, coverText: 'background', decor: cover => (cover ? [] : [bar(0, 0, 960, 8, { stops: [{ color: 'accent3', at: 0 }, { color: 'accent1', at: 0.6 }, { color: 'accent2', at: 1 }], angle: 0 })]) },
  { name: 'Slate', colors: ['#1f2933', '#f7f8fa', '#52606d', '#e4e7eb', '#334e68', '#d64545', '#f0b429', '#3ebd93', '#627d98', '#829ab1'], head: 'Arial', body: 'Arial', boldTitle: true, cover: 'accent1', coverText: 'background', decor: cover => (cover ? [bar(72, 322, 96, 4, 'accent3')] : [bar(48, 112, 48, 3, 'accent2')]) },
];

const look = (size: number, rest: LookOf['text'] = {}, format: LookOf['format'] = {}): LookOf => ({ text: { size, color: 'text', ...rest }, format });

function stylesOf(boldTitle = false): Record<StyleName, LookOf> {
  const body = (size: number, spaceBefore: number): LookOf => look(size, {}, { lineHeight: 0.95, spaceBefore });
  return {
    Title: look(38, boldTitle ? { bold: true } : {}, { lineHeight: 0.9 }), Subtitle: look(22, { color: 'text2' }, { lineHeight: 1 }),
    Body: body(26, 10), Body2: body(22, 6), Body3: body(19, 5), Body4: body(17, 5), Body5: body(17, 5),
    Text: look(18), Shape: look(18, { color: 'background' }, { align: 'center' }), Cell: look(18), CellHead: look(18, { bold: true, color: 'background' }),
  };
}

const place = (id: string, role: Role, x: number, y: number, width: number, height: number, valign?: 'middle' | 'bottom'): ShapeElement =>
  ({ id, type: 'shape', shape: 'rect', x, y, width, height, role, text: { blocks: [], fit: 'shrink', ...(valign && { valign }) } });

function layoutsFor({ cover, coverText, decor }: Design): Layout[] {
  const title = place('title', 'title', 48, 30, 864, 78, 'middle');
  const on = coverText ? { color: coverText } : {};
  const layout = (id: string, name: string, places: ShapeElement[], rest: Partial<Layout> = {}): Layout => ({ id, name, kind: id, decor: numbered(decor(false)), places, ...rest });
  const covers = (size: number): Partial<Layout> => ({ ...(cover !== 'background' && { background: cover }), decor: numbered(decor(true)), styles: { Title: { text: { size, ...on } }, ...(coverText && { Subtitle: { text: on } }) } });
  return [
    layout('title', 'Title', [place('title', 'title', 72, 130, 816, 180, 'bottom'), place('subtitle', 'subtitle', 72, 340, 816, 90)], covers(54)),
    layout('obj', 'Title and content', [title, place('body', 'body', 48, 126, 864, 360)]),
    layout('twoObj', 'Two columns', [title, place('body', 'body', 48, 126, 420, 360), place('body2', 'body', 492, 126, 420, 360)]),
    layout('secHead', 'Section', [place('title', 'title', 72, 160, 816, 150, 'bottom'), place('subtitle', 'subtitle', 72, 340, 816, 70)], covers(46)),
    layout('titleOnly', 'Title only', [title]),
    layout('blank', 'Blank', []),
  ];
}

/** A theme with its layouts. */
export interface Look {
  theme: Theme;
  layouts: Layout[];
}

export const LOOKS: Look[] = DESIGNS.map(design => {
  const [text, background, text2, background2, accent1, accent2, accent3, accent4, accent5, accent6] = design.colors;
  return {
    theme: { name: design.name, colors: { text, background, text2, background2, accent1, accent2, accent3, accent4, accent5, accent6 }, headFont: design.head, bodyFont: design.body, styles: stylesOf(design.boldTitle) },
    layouts: layoutsFor(design),
  };
});

/** A presentation of these slides; without any, of one title slide. The function gets the layouts: `createDeck(d => [createSlide(d, 'title', ['Hello'])])`. */
export function createDeck(slides?: (deck: Pick<Deck, 'layouts'>) => Slide[], look = 'Paper'): Deck {
  const { theme, layouts } = LOOKS.find(l => l.theme.name === look) ?? LOOKS[0];
  const list = slides?.({ layouts }) ?? [];
  return { ...WIDE, theme, layouts, slides: (list.length ? list : [createSlide({ layouts }, 'title')]).map((s, i) => ({ ...s, id: `s${i + 1}` })) };
}
