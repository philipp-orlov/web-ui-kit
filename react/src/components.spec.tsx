// Copyright (c) 2026 Philipp Orlov

import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { useState } from 'react';

import { BarList, ColumnChart, LineChart, MatrixChart, PartsBar, RidgeChart, TrendLine } from './charts';
import { Segmented, Slider, Switch, Tabs, TextField } from './controls';
import { DataGrid } from './data-grid';
import { GraphView, GraphViewNode } from './graph';
import { Split } from './split';
import { ThemeToggle, usePlotColors } from './theme';

/** jsdom has no layout and no canvas: a fixed size, and a context that records the texts. */
const texts: string[] = [];
beforeAll(() => {
  Object.defineProperty(HTMLElement.prototype, 'clientWidth', { configurable: true, get: () => 400 });
  Object.defineProperty(HTMLElement.prototype, 'clientHeight', { configurable: true, get: () => 300 });
  HTMLCanvasElement.prototype.getContext = (() =>
    new Proxy({} as Record<string, unknown>, {
      get: (target, name: string) =>
        name in target ? target[name] : name === 'measureText' ? (t: string) => ({ width: t.length * 6 }) : name === 'fillText' ? (t: string) => texts.push(t) : () => undefined,
      set: (target, name: string, value) => ((target[name] = value), true),
    })) as never;
  Element.prototype.setPointerCapture = () => undefined;
  // Node's own localStorage, which needs a file, hides the one of jsdom
  const stored = new Map<string, string>();
  vi.stubGlobal('localStorage', {
    getItem: (k: string) => stored.get(k) ?? null,
    setItem: (k: string, v: string) => void stored.set(k, v),
    removeItem: (k: string) => void stored.delete(k),
    clear: () => stored.clear(),
  });
  // jsdom has no PointerEvent with coordinates
  window.PointerEvent = MouseEvent as never;
});
beforeEach(() => void (texts.length = 0));
afterEach(() => {
  cleanup();
  localStorage.clear();
  document.documentElement.removeAttribute('data-theme');
});

const line = { key: 'a', label: 'loss', color: '#257de0', x: [0, 50, 100], y: [3, 2, 1] };

describe('LineChart', () => {
  it('shows the values at the crosshair, by pointer and by keyboard', () => {
    render(<LineChart label="Loss" series={[line]} xName="step" />);
    const canvas = screen.getByRole('img', { name: /Loss.*loss: 1/ });
    fireEvent.pointerMove(canvas, { clientX: 215, clientY: 50 });
    expect(screen.getByRole('status').textContent).toBe('step 502loss');
    fireEvent.pointerLeave(canvas);
    expect(screen.queryByRole('status')).toBeNull();
    fireEvent.keyDown(canvas, { key: 'ArrowLeft' });
    expect(screen.getByRole('status').textContent).toBe('step 1001loss');
  });
  it('zooms to the dragged range, and back with a double click', () => {
    const zoom = vi.fn();
    render(<LineChart label="Loss" series={[line]} onZoom={zoom} />);
    const canvas = screen.getByRole('img');
    fireEvent.pointerDown(canvas, { clientX: 100, clientY: 50, button: 0 });
    fireEvent.pointerMove(canvas, { clientX: 200, clientY: 50 });
    fireEvent.pointerUp(canvas);
    const [low, high] = zoom.mock.calls[0][0];
    expect(high - low).toBeGreaterThan(20);
    fireEvent.pointerDown(canvas, { clientX: 100, clientY: 50, button: 0 });
    fireEvent.pointerUp(canvas); // a click is not a zoom
    expect(zoom).toHaveBeenCalledTimes(1);
    fireEvent.doubleClick(canvas);
    expect(zoom).toHaveBeenLastCalledWith(null);
  });
  it('has a legend for two series, and a table', () => {
    const two = [line, { ...line, key: 'b', label: 'val', x: [50], y: [9] }];
    const { rerender, container } = render(<LineChart label="Loss" series={two} />);
    expect(container.querySelectorAll('.wk-legend li').length).toBe(2);
    rerender(<LineChart label="Loss" series={two} table xName="step" />);
    expect([...container.querySelectorAll('tbody tr')].map(r => r.textContent)).toEqual(['03', '5029', '1001']);
  });
  it('reads out the smoothed value', () => {
    render(<LineChart label="Loss" series={[line]} smoothing={0.5} />);
    const canvas = screen.getByRole('img');
    fireEvent.keyDown(canvas, { key: 'ArrowLeft' });
    expect(screen.getByRole('status').textContent).toContain('1.571');
  });
});

describe('other charts', () => {
  it('MatrixChart shows a cell and reports a click on it', () => {
    const select = vi.fn();
    render(<MatrixChart label="Confusion" rows={['a', 'b']} columns={['a', 'b']} values={[1, 2, 3, 4]} text={String} tooltip={(r, c) => `cell ${r} ${c}`} onSelect={select} />);
    expect(texts).toContain('4');
    const canvas = screen.getByRole('img');
    fireEvent.pointerMove(canvas, { clientX: 380, clientY: 20 });
    expect(screen.getByRole('status').textContent).toBe('cell 0 1');
    fireEvent.click(canvas);
    expect(select).toHaveBeenCalledWith(0, 1);
    fireEvent.keyDown(canvas, { key: 'ArrowDown' });
    expect(screen.getByRole('status').textContent).toBe('cell 1 1');
  });
  it('RidgeChart, bars, columns, parts and trend draw their data', () => {
    const select = vi.fn();
    const { container } = render(
      <>
        <RidgeChart label="Weights" items={[{ step: 1, low: -1, high: 1, counts: [1, 2, 1] }]} />
        <BarList label="Bars" bars={[{ key: 'x', label: 'cats', value: 5 }]} onSelect={select} />
        <ColumnChart label="Columns" columns={[{ key: '0', label: '0', value: 2, target: 1 }]} />
        <PartsBar label="Parts" parts={[{ key: 'p', label: 'right', value: 3 }, { key: 'q', label: 'wrong', value: 1 }]} />
        <TrendLine label="Trend" values={[1, NaN, 3]} />
      </>,
    );
    fireEvent.pointerMove(screen.getByRole('img', { name: 'Weights' }), { clientX: 50, clientY: 100 });
    expect(screen.getByRole('status').textContent).toContain('median');
    expect(container.querySelector('.wk-bars')?.textContent).toBe('cats5');
    fireEvent.click(screen.getByRole('button', { name: 'cats' }));
    expect(select).toHaveBeenCalledWith('x');
    expect(container.querySelector('.wk-parts')?.textContent).toContain('75.0 %');
    expect(container.querySelector('.wk-trend polyline')).not.toBeNull();
  });
});

describe('DataGrid', () => {
  interface Row { name: string; n: number }
  const rows: Row[] = Array.from({ length: 5000 }, (_, i) => ({ name: `row ${i}`, n: (i * 7) % 5000 }));
  const columns = [{ field: 'name', title: 'Name' }, { field: 'n', title: 'N', align: 'right' as const }];
  it('draws only the rows in view and sorts by a header', () => {
    const click = vi.fn();
    const { container } = render(<DataGrid label="Rows" rows={rows} columns={columns} rowKey={r => r.name} onRowClick={click} />);
    const body = (): string[] => [...container.querySelectorAll('tbody tr:not([aria-hidden])')].map(r => r.textContent ?? '');
    expect(body().length).toBeLessThan(60);
    fireEvent.click(screen.getByRole('button', { name: /N$/ }));
    expect(body()[0]).toMatch(/4999$/);
    fireEvent.click(container.querySelector('tbody tr')!);
    expect(click.mock.calls[0][0].n).toBe(4999);
    fireEvent.click(screen.getByRole('button', { name: /^N(?!ame)/ }));
    fireEvent.click(screen.getByRole('button', { name: /^N(?!ame)/ }));
    expect(body()[0]).toBe('row 00');
  });
  it('filters', () => {
    const { container } = render(<DataGrid label="Rows" rows={rows} columns={columns} rowKey={r => r.name} filter={{ name: 'row 499' }} />);
    expect(container.querySelectorAll('tbody tr').length).toBe(11);
  });
});

describe('GraphView', () => {
  const nodes: GraphViewNode[] = [
    { id: 'image', blocks: [{ title: 'image' }] },
    { id: 'conv', blocks: [{ title: 'Conv', color: '#257de0', lines: [{ name: 'W', value: '16×3×3×3' }] }, { title: 'SiLU', color: '#f47230' }], toggle: 'open' },
    { id: 'out', blocks: [{ title: 'boxes' }] },
  ];
  const edges = [
    { from: 'image', to: 'conv', label: '1×64×64×3' },
    { from: 'conv', to: 'out' },
    { from: 'image', to: 'out', label: '1×64×64×3' },
  ];
  it('draws the nodes with their parts, and one label for the edges of a node', () => {
    const { container } = render(<GraphView label="Model" nodes={nodes} edges={edges} selected="conv" />);
    expect(screen.getByRole('button', { name: 'Conv' }).textContent).toBe('ConvW16×3×3×3SiLU');
    expect(container.querySelectorAll('.edges path').length).toBe(3);
    expect(container.querySelectorAll('.labels text').length).toBe(1);
    expect(container.querySelectorAll('.selection path').length).toBe(2);
  });
  it('selects by a click and by the arrow keys, but not at the end of a drag', () => {
    const select = vi.fn();
    render(<GraphView label="Model" nodes={nodes} edges={edges} selected="conv" onSelect={select} />);
    const graph = screen.getByRole('group', { name: 'Model' });
    fireEvent.click(screen.getByRole('button', { name: 'boxes' }));
    fireEvent.keyDown(graph, { key: 'ArrowUp' });
    fireEvent.keyDown(graph, { key: 'ArrowDown' });
    fireEvent.click(graph);
    expect(select.mock.calls.map(c => c[0])).toEqual(['out', 'image', 'out', null]);
    fireEvent.pointerDown(graph, { clientX: 10, clientY: 10, button: 0 });
    fireEvent.pointerMove(graph, { clientX: 60, clientY: 10 });
    fireEvent.pointerUp(graph);
    fireEvent.click(graph);
    expect(select).toHaveBeenCalledTimes(4);
  });
  it('moves with a drag and zooms with its buttons', () => {
    const { container } = render(<GraphView label="Model" nodes={nodes} edges={edges} />);
    const numbers = (): number[] => container.querySelector('svg > g')!.getAttribute('transform')!.match(/-?[\d.]+/g)!.map(Number);
    const graph = screen.getByRole('group', { name: 'Model' });
    const [x, , scale] = numbers();
    fireEvent.pointerDown(graph, { clientX: 10, clientY: 10, button: 0 });
    fireEvent.pointerMove(graph, { clientX: 60, clientY: 10 });
    fireEvent.pointerUp(graph);
    expect(numbers()[0]).toBeCloseTo(x + 50);
    fireEvent.click(screen.getByRole('button', { name: 'Zoom in' }));
    expect(numbers()[2]).toBeCloseTo(scale * 1.4);
  });
  it('opens a node with its button, and draws a container around its contents', () => {
    const toggle = vi.fn();
    const { rerender, container } = render(<GraphView label="Model" nodes={nodes} edges={edges} onToggle={toggle} />);
    fireEvent.click(screen.getByRole('button', { name: 'Open Conv' }));
    expect(toggle).toHaveBeenCalledWith('conv');
    const open: GraphViewNode[] = [nodes[0], { ...nodes[1], toggle: 'close' }, { id: 'op', parent: 'conv', blocks: [{ title: 'Conv2d' }] }, nodes[2]];
    rerender(<GraphView label="Model" nodes={open} edges={[{ from: 'image', to: 'op' }, { from: 'op', to: 'out' }]} onToggle={toggle} />);
    expect(container.querySelector('.container')?.getAttribute('data-node')).toBe('conv');
    expect(screen.getByRole('button', { name: 'Close Conv' })).toBeTruthy();
    // the node that opened stays at its place on the screen
    const place = (): number[] => {
      const [x, y, scale] = container.querySelector('svg > g')!.getAttribute('transform')!.match(/-?[\d.]+/g)!.map(Number);
      const [nx, ny] = container.querySelector('[data-node=conv]')!.getAttribute('transform')!.match(/-?[\d.]+/g)!.map(Number);
      return [x + nx * scale, y + ny * scale];
    };
    const [, top] = place();
    fireEvent.click(screen.getByRole('button', { name: 'Close Conv' }));
    rerender(<GraphView label="Model" nodes={nodes} edges={edges} onToggle={toggle} />);
    expect(place()[1]).toBeCloseTo(top);
  });
});

describe('controls', () => {
  it('report their changes', () => {
    const changed = vi.fn();
    render(
      <>
        <Tabs label="Views" value="a" tabs={[{ value: 'a', label: 'A' }, { value: 'b', label: 'B' }]} onChange={changed} />
        <Switch label="Log" checked={false} onChange={changed} />
        <Slider label="Smoothing" value={0.5} min={0} max={1} step={0.1} onChange={changed} />
        <Segmented label="Axis" value="step" options={[{ value: 'step', label: 'Step' }, { value: 'time', label: 'Time' }]} onChange={changed} />
        <TextField label="Filter" value="x" onChange={changed} error="no" />
      </>,
    );
    expect(screen.getByRole('radiogroup', { name: 'Axis' })).toBeTruthy();
    fireEvent.keyDown(screen.getByRole('tab', { name: 'A' }), { key: 'ArrowRight' });
    fireEvent.click(screen.getByRole('switch'));
    fireEvent.change(screen.getByRole('slider'), { target: { value: '0.7' } });
    fireEvent.click(screen.getByRole('radio', { name: 'Time' }));
    fireEvent.click(screen.getByRole('button', { name: 'Clear Filter' }));
    expect(changed.mock.calls.map(c => c[0])).toEqual(['b', true, 0.7, 'time', '']);
  });
  it('TextField says what is typed into it', () => {
    render(
      <>
        <TextField label="Name" value="" onChange={() => undefined} />
        <TextField label="Password" type="password" value="" onChange={() => undefined} />
      </>,
    );
    expect(screen.getByLabelText('Name').getAttribute('type')).toBe('text');
    expect(screen.getByLabelText('Password').getAttribute('type')).toBe('password');
  });
  it('Split moves its sash by keyboard and pointer, within the minimums', () => {
    render(<Split size={150} minFirst={100} minSecond={100}>{[<p key="1">one</p>, <p key="2">two</p>]}</Split>);
    const sash = screen.getByRole('separator');
    fireEvent.keyDown(sash, { key: 'ArrowRight' });
    expect(sash.getAttribute('aria-valuenow')).toBe('166');
    fireEvent.pointerDown(sash, { clientX: 166 });
    fireEvent.pointerMove(sash, { clientX: 900 });
    fireEvent.pointerUp(sash);
    expect(sash.getAttribute('aria-valuenow')).toBe('300');
  });
  it('ThemeToggle changes the page and the plot colors', async () => {
    function Surface() {
      const [n] = useState(1);
      return <output>{usePlotColors().surface + n}</output>;
    }
    render(<><ThemeToggle /><Surface /></>);
    const button = screen.getByRole('button');
    fireEvent.click(button);
    fireEvent.click(button);
    await act(async () => undefined); // the observer of the attribute
    expect(document.documentElement.getAttribute('data-theme')).toBe('dark');
    expect(screen.getByRole('status').textContent).toBe('#1a1b1f1');
  });
});
