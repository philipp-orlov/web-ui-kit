import { EditorState, autoList, applyFormat, applyTextStyle, countText, deleteBackward, deleteForward, deleteRange, editTable, indent, insertFragment, insertPageBreak, insertTable, insertText, moveSelection, moveToCell, selectAll, selectedFragment, selectionInfo, setLink, setStyle, splitParagraph, startState, toggleList, toggleText, restartNumbering, moveTable, selectCells, sizeCells } from './commands';
import { findAll, replaceMatches } from './find';
import { plainText } from './inline';
import { listMarkers } from './lists';
import { Block, Table, createDocument, paragraph, safeLink, text } from './model';
import { Path, leaves } from './position';
import { createTable } from './table';

const state = (blocks: Block[], from: [Path, number], to = from): EditorState => ({
  doc: createDocument(blocks),
  selection: { anchor: { path: from[0], offset: from[1] }, focus: { path: to[0], offset: to[1] } },
});
const lines = (s: EditorState): string[] => [...leaves(s.doc)].map(l => plainText(l.paragraph.content));

describe('word commands: text', () => {
  it('types over a selection that runs through several paragraphs', () => {
    const next = insertText(state([paragraph('first'), paragraph('second'), paragraph('third')], [[0], 2], [[2], 3]), 'X');
    expect(lines(next)).toEqual(['fiXrd']);
    expect(next.selection.focus).toEqual({ path: [0], offset: 3 });
  });

  it('leaves the document it was given alone', () => {
    const before = state([paragraph('abc')], [[0], 1], [[0], 2]);
    const copy = JSON.stringify(before);
    toggleText(before, 'bold');
    deleteRange(before);
    expect(JSON.stringify(before)).toBe(copy);
  });

  it('goes on in the style before the caret, but does not make a link longer', () => {
    const bold = insertText(state([paragraph([text('ab', { bold: true }), text('c')])], [[0], 2]), 'X');
    expect(bold.doc.blocks[0]).toMatchObject({ content: [{ text: 'abX', style: { bold: true } }, { text: 'c' }] });
    const link = insertText(state([paragraph([text('ab', { link: 'https://a.b' })])], [[0], 2]), 'X');
    expect(link.doc.blocks[0]).toMatchObject({ content: [{ text: 'ab' }, { text: 'X' }] });
  });

  it('starts body text after a heading, and splits a heading in two', () => {
    const after = splitParagraph(state([paragraph('Title', 'Heading1')], [[0], 5]));
    expect(after.doc.blocks.map(b => (b as { style: string }).style)).toEqual(['Heading1', 'Normal']);
    const inside = splitParagraph(state([paragraph('Title', 'Heading1')], [[0], 2]));
    expect(inside.doc.blocks.map(b => (b as { style: string }).style)).toEqual(['Heading1', 'Heading1']);
  });

  it('deletes a whole emoji, not half of it', () => {
    expect(lines(deleteBackward(state([paragraph('a👩‍👩‍👧')], [[0], 9]))!)).toEqual(['a']);
    expect(lines(deleteForward(state([paragraph('👍🏽b')], [[0], 0]))!)).toEqual(['b']);
  });

  it('takes the list away first, then joins the paragraphs', () => {
    const list = toggleList(state([paragraph('a'), paragraph('b')], [[1], 0]), 'bullet');
    const plain = deleteBackward(list)!;
    expect(plain.doc.blocks[1]).not.toHaveProperty('list');
    expect(lines(deleteBackward(plain)!)).toEqual(['ab']);
  });

  it('empties the cells but keeps the table when a selection crosses its edge', () => {
    const table = createTable(1, 2, 100);
    table.rows[0].cells[0].blocks = [paragraph('one')];
    table.rows[0].cells[1].blocks = [paragraph('two')];
    const next = deleteRange(state([paragraph('before'), table, paragraph('after')], [[0], 3], [[1, 0, 1, 0], 1]));
    expect(lines(next)).toEqual(['bef', '', 'wo', 'after']);
  });

  it('deletes everything, a table at the start too', () => {
    expect(deleteRange(selectAll(startState(createDocument([createTable(2, 2, 100)])))).doc.blocks).toEqual([paragraph()]);
  });

  it('moves the selected text forward and back', () => {
    expect(lines(moveSelection(state([paragraph('one two')], [[0], 0], [[0], 4]), { path: [0], offset: 7 })!)).toEqual(['twoone ']);
    expect(lines(moveSelection(state([paragraph('one two')], [[0], 4], [[0], 7]), { path: [0], offset: 0 })!)).toEqual(['twoone ']);
  });

  it('pastes paragraphs into the middle of one', () => {
    const source = state([paragraph('one'), paragraph('two'), paragraph('three')], [[0], 1], [[2], 2]);
    const next = insertFragment(state([paragraph('[]')], [[0], 1]), selectedFragment(source));
    expect(lines(next)).toEqual(['[ne', 'two', 'th]']);
    expect(next.selection.focus).toEqual({ path: [2], offset: 2 });
  });
});

describe('word commands: looks', () => {
  it('turns bold on for a mixed selection and off for a bold one', () => {
    const mixed = state([paragraph([text('a', { bold: true }), text('b')])], [[0], 0], [[0], 2]);
    const bold = toggleText(mixed, 'bold');
    expect(bold.doc.blocks[0]).toMatchObject({ content: [{ text: 'ab', style: { bold: true } }] });
    expect(toggleText(bold, 'bold').doc.blocks[0]).toEqual(paragraph('ab'));
  });

  it('does not repeat what the paragraph style says', () => {
    const next = applyTextStyle(state([paragraph('ab')], [[0], 0], [[0], 2]), { font: 'Calibri', size: 14 });
    expect(next.doc.blocks[0]).toEqual(paragraph([text('ab', { size: 14 })]));
  });

  it('remembers a style chosen with nothing selected for the next text', () => {
    const next = insertText(toggleText(state([paragraph('a')], [[0], 1]), 'italic'), 'b');
    expect(next.doc.blocks[0]).toMatchObject({ content: [{ text: 'a' }, { text: 'b', style: { italic: true } }] });
  });

  it('says what the selection has in common', () => {
    const info = selectionInfo(state([paragraph([text('a', { bold: true, size: 20 }), text('b', { bold: true })]), paragraph('c', 'Quote')], [[0], 0], [[0], 2]));
    expect(info.text).toMatchObject({ bold: true, font: 'Calibri' });
    expect(info.text.size).toBeUndefined();
    expect(info.style).toBe('Normal');
  });

  it('links a selection, edits the link around the caret and removes it', () => {
    const linked = setLink(state([paragraph('go here')], [[0], 3], [[0], 7]), 'https://a.example');
    const caretInside = { ...linked, selection: { anchor: { path: [0], offset: 5 }, focus: { path: [0], offset: 5 } } };
    expect(selectedFragment(setLink(caretInside, 'https://b.example')).blocks).toMatchObject([{ content: [{ text: 'here', style: { link: 'https://b.example' } }] }]);
    expect(setLink(caretInside, null).doc.blocks[0]).toEqual(paragraph('go here'));
  });

  it('puts a link in when only the end of a paragraph is selected', () => {
    const next = setLink(state([paragraph('a'), paragraph('b')], [[0], 1], [[1], 0]), 'https://a.example', 'site');
    expect(lines(next)).toEqual(['asite', 'b']);
  });

  it('takes only addresses that are safe to follow', () => {
    expect(safeLink('example.com/a')).toBe('https://example.com/a');
    expect(safeLink('me@example.com')).toBe('mailto:me@example.com');
    expect(safeLink(' javascript:alert(1)')).toBeNull();
    expect(safeLink('data:text/html,x')).toBeNull();
  });

  it('stores only a difference from the style, and no difference is no format', () => {
    const centered = applyFormat(state([paragraph('a')], [[0], 0]), { align: 'center' });
    expect(centered.doc.blocks[0]).toMatchObject({ format: { align: 'center' } });
    expect(applyFormat(centered, { align: undefined }).doc.blocks[0]).toEqual(paragraph('a'));
    expect(setStyle(centered, 'Heading2').doc.blocks[0]).toEqual(paragraph('a', 'Heading2'));
  });
});

describe('word commands: lists', () => {
  const items = (n: number): Block[] => Array.from({ length: n }, (_, i) => paragraph(`item ${i}`));

  it('counts levels, and starts the lower ones again', () => {
    let s = toggleList(state(items(5), [[0], 0], [[4], 1]), 'outline');
    for (const i of [1, 2, 4]) s = indent({ ...s, selection: { anchor: { path: [i], offset: 0 }, focus: { path: [i], offset: 0 } } }, 1);
    expect(listMarkers(s.doc)).toEqual(['1.', '1.1', '1.2', '2.', '2.1']);
  });

  it('goes on with the list next to it, over a paragraph in between only when told', () => {
    const first = toggleList(state(items(3), [[0], 0]), 'number');
    const second = toggleList({ ...first, selection: { anchor: { path: [1], offset: 0 }, focus: { path: [1], offset: 0 } } }, 'number');
    expect(listMarkers(second.doc)).toEqual(['1.', '2.', '']);
    expect(listMarkers(restartNumbering(second)!.doc)).toEqual(['1.', '1.', '']);
  });

  it('ends at an empty item', () => {
    const s = splitParagraph(toggleList(state([paragraph('a')], [[0], 1]), 'bullet'));
    expect(s.doc.blocks[1]).toHaveProperty('list');
    const ended = splitParagraph(s);
    expect(ended.doc.blocks).toHaveLength(2);
    expect(ended.doc.blocks[1]).toEqual(paragraph());
  });

  it('starts from "1. " typed at the start of a paragraph', () => {
    const s = autoList(insertText(insertText(startState(createDocument()), '1.'), ' '))!;
    expect(listMarkers(s.doc)).toEqual(['1.']);
    expect(lines(s)).toEqual(['']);
  });
});

describe('word commands: tables and pages', () => {
  const grid = (s: EditorState): Table => s.doc.blocks.find(b => b.type === 'table')!;

  it('puts a table at the caret with a paragraph after it', () => {
    const s = insertTable(state([paragraph('ab')], [[0], 1]), 2, 3)!;
    expect(s.doc.blocks.map(b => b.type)).toEqual(['paragraph', 'table', 'paragraph']);
    expect(s.selection.focus.path).toEqual([1, 0, 0, 0]);
  });

  it('merges cells, keeps the merged cell whole when a row and a column go in, and splits it', () => {
    let s = insertTable(startState(createDocument()), 3, 3)!;
    s = insertText(s, 'x');
    s = { ...s, selection: { anchor: { path: [0, 0, 0, 0], offset: 0 }, focus: { path: [0, 1, 1, 0], offset: 0 } } };
    s = editTable(s, 'merge')!;
    expect(grid(s).rows.map(r => r.cells.length)).toEqual([2, 1, 3]);
    expect(grid(s).rows[0].cells[0]).toMatchObject({ colSpan: 2, rowSpan: 2 });
    const inside = { ...s, selection: { anchor: { path: [0, 1, 0, 0], offset: 0 }, focus: { path: [0, 1, 0, 0], offset: 0 } } };
    const taller = editTable(inside, 'rowAbove')!;
    expect(grid(taller).rows[0].cells[0]).toMatchObject({ colSpan: 2, rowSpan: 3 });
    const split = editTable(s, 'split')!;
    expect(grid(split).rows.map(r => r.cells.length)).toEqual([3, 3, 3]);
    expect(lines(split).filter(Boolean)).toEqual(['x']);
  });

  it('keeps the width of the table when a column goes in', () => {
    const s = editTable(insertTable(startState(createDocument()), 1, 2)!, 'columnRight')!;
    expect(grid(s).columns.reduce((a, b) => a + b)).toBeCloseTo(468);
    expect(grid(s).columns).toHaveLength(3);
  });

  /** A 3 by 3 table of the letters a to i, after a paragraph, with the cells of a rectangle selected. */
  const picked = (top: number, left: number, bottom: number, right: number): EditorState => {
    const table = createTable(3, 3, 300);
    table.rows.forEach((row, r) => row.cells.forEach((cell, c) => (cell.blocks = [paragraph('abcdefghi'[r * 3 + c])])));
    return selectCells(state([paragraph('top'), table, paragraph('end')], [[0], 0]), 1, { top, left, bottom, right });
  };
  const bold = (s: EditorState): string =>
    [...leaves(s.doc)].filter(l => l.paragraph.content.some(r => 'text' in r && r.style?.bold)).map(l => plainText(l.paragraph.content)).join('');

  it('changes only the selected cells, not those that lie between them in the text', () => {
    expect(bold(toggleText(picked(0, 1, 2, 1), 'bold'))).toBe('beh');
    expect(bold(toggleText(picked(1, 1, 2, 2), 'bold'))).toBe('efhi');
    expect(lines(deleteRange(picked(0, 1, 1, 1)))).toEqual(['top', 'a', '', 'c', 'd', '', 'f', 'g', 'h', 'i', 'end']);
  });

  it('takes whole rows, columns and tables away with Backspace, and only the text of other cells', () => {
    expect(lines(deleteBackward(picked(1, 0, 1, 2))!)).toEqual(['top', 'a', 'b', 'c', 'g', 'h', 'i', 'end']);
    expect(lines(deleteBackward(picked(0, 0, 2, 0))!)).toEqual(['top', 'b', 'c', 'e', 'f', 'h', 'i', 'end']);
    expect(lines(deleteBackward(picked(0, 0, 2, 2))!)).toEqual(['top', 'end']);
    expect(lines(deleteBackward(picked(0, 0, 0, 1))!).slice(0, 5)).toEqual(['top', '', '', 'c', 'd']);
  });

  it('moves a table before and after the text around it', () => {
    const types = (s: EditorState | null): string[] | undefined => s?.doc.blocks.map(b => b.type);
    const s = picked(0, 0, 0, 0);
    expect(types(moveTable(s, 1, 0))).toEqual(['table', 'paragraph', 'paragraph']);
    expect(types(moveTable(s, 1, 3))).toEqual(['paragraph', 'paragraph', 'table', 'paragraph']);
    expect(moveTable(s, 1, 2)).toBeNull();
  });

  it('sets the size of the selected rows and columns', () => {
    const s = sizeCells(sizeCells(picked(1, 0, 1, 1), { width: 50 })!, { height: 30 })!;
    expect(grid(s).columns).toEqual([50, 50, 100]);
    expect(grid(s).rows.map(r => r.height)).toEqual([undefined, 30, undefined]);
    expect(grid(sizeCells(s, { height: 0 })!).rows[1].height).toBeUndefined();
  });

  it('gives the selected columns the same width', () => {
    const s = picked(0, 0, 0, 1);
    (s.doc.blocks[1] as Table).columns = [40, 160, 100];
    expect(grid(editTable(s, 'evenColumns')!).columns).toEqual([100, 100, 100]);
  });

  it('deletes rows, and the table with its last one', () => {
    const s = insertTable(startState(createDocument()), 2, 2)!;
    const one = editTable(s, 'deleteRows')!;
    expect(grid(one).rows).toHaveLength(1);
    expect(editTable(one, 'deleteRows')!.doc.blocks).toEqual([paragraph()]);
  });

  it('adds a row on Tab in the last cell', () => {
    let s = insertTable(startState(createDocument()), 1, 2)!;
    s = moveToCell(s, 1)!;
    expect(s.selection.focus.path).toEqual([0, 0, 1, 0]);
    s = moveToCell(s, 1)!;
    expect(s.selection.focus.path).toEqual([0, 1, 0, 0]);
  });

  it('starts a page in the middle of a paragraph', () => {
    const s = insertPageBreak(state([paragraph('ab')], [[0], 1]))!;
    expect(lines(s)).toEqual(['a', 'b']);
    expect(s.doc.blocks[1]).toHaveProperty('pageBreakBefore', true);
    expect(deleteBackward(s)!.doc.blocks[1]).toHaveProperty('pageBreakBefore', undefined);
  });
});

describe('find and replace', () => {
  const doc = createDocument([paragraph([text('Cat, '), text('cat', { bold: true }), text(' concatenate (a.b)')])]);

  it('finds by case and whole words, and takes signs literally', () => {
    expect(findAll(doc, 'cat')).toHaveLength(3);
    expect(findAll(doc, 'cat', { matchCase: true })).toHaveLength(2);
    expect(findAll(doc, 'cat', { wholeWords: true })).toHaveLength(2);
    expect(findAll(doc, '(a.b)')).toHaveLength(1);
    expect(findAll(doc, 'a?b')).toHaveLength(0);
  });

  it('replaces every match in its own style', () => {
    const next = replaceMatches(startState(doc), findAll(doc, 'cat', { wholeWords: true }), 'dog$&')!;
    expect(next.doc.blocks[0]).toMatchObject({ content: [{ text: 'dog$&, ' }, { text: 'dog$&', style: { bold: true } }, { text: ' concatenate (a.b)' }] });
  });

  it('counts words', () => {
    expect(countText(doc)).toEqual({ words: 4, characters: 26 });
  });
});
