// @vitest-environment jsdom
import { buildZip, readZip } from '../export/zip';
import { readDocx } from './docx-read';
import { writeDocx } from './docx-write';
import { fromHtml, toHtml } from './html';
import { LIST_PRESETS, listMarkers } from './lists';
import { WordDocument, createDocument, paragraph, text } from './model';
import { createTable, mergeCells } from './table';

const PNG = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';

function full(): WordDocument {
  const table = createTable(3, 3, 468);
  table.rows[0].header = true;
  table.rows[1].height = 40;
  table.rows[0].cells[0].shading = '#d9e2f3';
  table.rows[2].cells[2].blocks = [paragraph('last')];
  return createDocument(
    [
      paragraph('Report <1> & "more"', 'Title'),
      paragraph([
        text('plain '), text('bold', { bold: true }), text(' it', { italic: true, underline: true, strike: true }), text('2', { script: 'super' }), text('n', { script: 'sub' }),
        text('look', { color: '#ff0000', highlight: '#ffff00', font: 'Georgia', size: 15.5 }), text('odd', { highlight: '#abcdef' }), text('SM', { caps: 'small' }),
        text('\ttab\nline  two spaces '), text('site', { link: 'https://example.com/?a=1&b=2' }),
      ]),
      paragraph('far', 'Normal', { format: { align: 'justify', indentLeft: 36, indentRight: 18, indentFirst: -18, spaceBefore: 6, spaceAfter: 12, lineHeight: 1.5, shading: '#eeeeee' } }),
      paragraph('bold heading, thin word', 'Heading2'),
      paragraph('one', 'ListParagraph', { list: { id: '1', level: 0 } }),
      paragraph('one a', 'ListParagraph', { list: { id: '1', level: 1 } }),
      paragraph('dot', 'ListParagraph', { list: { id: '2', level: 0 } }),
      paragraph([{ image: PNG, width: 100, height: 50, alt: 'A dot' }]),
      mergeCells(table, { top: 0, left: 1, bottom: 1, right: 2 }),
      paragraph([], 'Normal', { format: { borderBottom: true } }),
      paragraph('next page', 'Normal', { pageBreakBefore: true }),
    ],
    {
      lists: { '1': LIST_PRESETS.number, '2': LIST_PRESETS.bullet },
      page: { width: 841.9, height: 595.3, marginTop: 50, marginRight: 60, marginBottom: 70, marginLeft: 80 },
      header: { text: 'Left\tMiddle\tRight' },
      footer: { text: 'Page {page} of {pages}', align: 'center' },
      title: 'The report',
    },
  );
}

/** A file as Word would write it, from the body and other parts. */
async function docx(body: string, parts: Record<string, string> = {}, relations = ''): Promise<Uint8Array> {
  const ns = 'xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" xmlns:mc="http://schemas.openxmlformats.org/markup-compatibility/2006" xmlns:m="http://schemas.openxmlformats.org/officeDocument/2006/math"';
  const wrap = (tag: string, xml: string): string => `<w:${tag} ${ns}>${xml}</w:${tag}>`;
  const type = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
  const known = Object.keys(parts).map((name, i) => `<Relationship Id="p${i}" Type="${type}/${name}" Target="${name}.xml"/>`).join('');
  return buildZip([
    { name: 'word/document.xml', data: wrap('document', `<w:body>${body}</w:body>`) },
    { name: 'word/_rels/document.xml.rels', data: `<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${known}${relations}</Relationships>` },
    ...Object.entries(parts).map(([name, xml]) => ({ name: `word/${name}.xml`, data: wrap(name === 'header' ? 'hdr' : name, xml) })),
  ]);
}

describe('docx: write and read again', () => {
  it('gives back the document it was given', async () => {
    const doc = full();
    const { document, warnings } = await readDocx(await writeDocx(doc));
    expect(warnings).toEqual([]);
    expect(document.page).toEqual(doc.page);
    expect(document.header).toEqual(doc.header);
    expect(document.footer).toEqual(doc.footer);
    expect(document.title).toBe('The report');
    expect(document.lists).toEqual(doc.lists);
    expect(document.styles).toEqual(doc.styles);
    expect(document.blocks).toEqual(doc.blocks);
  });

  it('writes one picture once, and leaves out lists nobody uses', async () => {
    const image = { image: PNG, width: 10, height: 10 };
    const files = await readZip(await writeDocx(createDocument([paragraph([image, image])], { lists: { '7': LIST_PRESETS.dash } })));
    expect([...files.keys()].filter(k => k.startsWith('word/media/'))).toEqual(['word/media/image1.png']);
    expect(new TextDecoder().decode(files.get('word/numbering.xml'))).not.toContain('abstractNum');
  });
});

describe('docx: files of other programs', () => {
  it('works out styles through their base, the defaults and the theme', async () => {
    const styles = `<w:docDefaults><w:rPrDefault><w:rPr><w:rFonts w:ascii="Arial"/><w:sz w:val="24"/></w:rPr></w:rPrDefault></w:docDefaults>
      <w:style w:type="paragraph" w:default="1" w:styleId="Standard"><w:name w:val="Normal"/></w:style>
      <w:style w:type="paragraph" w:styleId="berschrift1"><w:name w:val="heading 1"/><w:basedOn w:val="Standard"/><w:pPr><w:outlineLvl w:val="0"/></w:pPr><w:rPr><w:b/></w:rPr></w:style>
      <w:style w:type="paragraph" w:styleId="Mine"><w:name w:val="Mine"/><w:basedOn w:val="berschrift1"/><w:rPr><w:b w:val="0"/><w:color w:val="00AA00"/></w:rPr></w:style>`;
    const { document } = await readDocx(await docx(`<w:p><w:pPr><w:pStyle w:val="berschrift1"/></w:pPr><w:r><w:t>H</w:t></w:r></w:p><w:p><w:pPr><w:pStyle w:val="Mine"/></w:pPr><w:r><w:t>M</w:t></w:r></w:p><w:p><w:r><w:t>N</w:t></w:r></w:p>`, { styles }));
    expect(document.blocks.map(b => (b as { style: string }).style)).toEqual(['Heading1', 'Mine', 'Normal']);
    expect(document.styles['Heading1']).toMatchObject({ outline: 1, text: { bold: true, font: 'Arial', size: 12 } });
    expect(document.styles['Mine'].text).toEqual({ font: 'Arial', size: 12, color: '#00aa00' });
  });

  it('counts lists of one definition on, and starts one with an override anew', async () => {
    const numbering = `<w:abstractNum w:abstractNumId="0"><w:lvl w:ilvl="0"><w:start w:val="1"/><w:numFmt w:val="decimal"/><w:lvlText w:val="%1)"/><w:pPr><w:ind w:left="720" w:hanging="360"/></w:pPr></w:lvl></w:abstractNum>
      <w:num w:numId="1"><w:abstractNumId w:val="0"/></w:num><w:num w:numId="2"><w:abstractNumId w:val="0"/></w:num>
      <w:num w:numId="3"><w:abstractNumId w:val="0"/><w:lvlOverride w:ilvl="0"><w:startOverride w:val="5"/></w:lvlOverride></w:num>`;
    const item = (id: number): string => `<w:p><w:pPr><w:numPr><w:ilvl w:val="0"/><w:numId w:val="${id}"/></w:numPr></w:pPr><w:r><w:t>x</w:t></w:r></w:p>`;
    const { document } = await readDocx(await docx([1, 1, 2, 3, 3].map(item).join(''), { numbering }));
    expect(listMarkers(document)).toEqual(['1)', '2)', '3)', '5)', '6)']);
  });

  it('accepts tracked changes, follows field links, cuts at page breaks, and says what it left out', async () => {
    const run = (xml: string): string => `<w:r>${xml}</w:r>`;
    const { document, warnings } = await readDocx(await docx(`<w:p><w:del>${run('<w:delText>old</w:delText>')}</w:del><w:ins>${run('<w:t>new</w:t>')}</w:ins>${run('<w:footnoteReference w:id="1"/>')}</w:p>
      <w:p>${run('<w:fldChar w:fldCharType="begin"/>')}${run('<w:instrText> HYPERLINK "https://example.com" </w:instrText>')}${run('<w:fldChar w:fldCharType="separate"/>')}${run('<w:t>site</w:t>')}${run('<w:fldChar w:fldCharType="end"/>')}${run('<w:t> a</w:t><w:br w:type="page"/><w:t>b</w:t>')}</w:p>`));
    expect(document.blocks).toMatchObject([{ content: [{ text: 'new' }] }, { content: [{ text: 'site', style: { link: 'https://example.com' } }, { text: ' a' }] }, { pageBreakBefore: true, content: [{ text: 'b' }] }]);
    expect(warnings).toEqual(['Tracked changes were accepted.', 'Footnotes and endnotes were left out.']);
  });

  it('does not make a link of a javascript: address', async () => {
    const { document } = await readDocx(await docx('<w:p><w:hyperlink r:id="x"><w:r><w:t>click</w:t></w:r></w:hyperlink></w:p>', {}, '<Relationship Id="x" Type="hyperlink" Target="javascript:alert(1)" TargetMode="External"/>'));
    expect(document.blocks[0]).toEqual(paragraph('click'));
  });

  it('explains what is wrong with a file that is no .docx', async () => {
    await expect(readDocx(new Uint8Array([0xd0, 0xcf, 0x11, 0xe0]))).rejects.toThrow('old .doc file');
    await expect(readDocx(new TextEncoder().encode('hello'))).rejects.toThrow('not a .docx file');
    await expect(readDocx(await buildZip([{ name: 'a.txt', data: 'x' }]))).rejects.toThrow('not a .docx document');
  });
});

describe('html of the clipboard', () => {
  it('brings its own blocks back', () => {
    const doc = createDocument([
      paragraph('Head', 'Heading1'),
      paragraph([text('a  b\tc '), text('bold', { bold: true, color: '#ff0000' }), text(' link', { link: 'https://example.com' })], 'Normal', { format: { align: 'center' } }),
      paragraph('one', 'ListParagraph', { list: { id: '1', level: 0 } }),
      paragraph('deep', 'ListParagraph', { list: { id: '1', level: 1 } }),
      paragraph('two', 'ListParagraph', { list: { id: '1', level: 0 } }),
    ], { lists: { '1': LIST_PRESETS.number } });
    const back = fromHtml(toHtml(doc, doc), 468);
    expect(back.blocks).toEqual(doc.blocks);
    expect(back.lists).toEqual(doc.lists);
  });

  it('reads a web page: scripts, sizes in pixels, a table, a remote picture', () => {
    const { blocks } = fromHtml('<script>x()</script><h2>T</h2> <div>a\n b<br></div><p style="font-size:16px"><b>x</b><img src="https://e.com/a.png"></p><table><tr><th colspan=2>h</th></tr><tr><td>1</td><td>2</td></tr></table>', 200);
    expect(blocks).toMatchObject([
      { style: 'Heading2', content: [{ text: 'T' }] },
      { content: [{ text: 'a b' }] },
      { content: [{ text: 'x', style: { bold: true, size: 12 } }] },
      { type: 'table', columns: [100, 100], rows: [{ cells: [{ colSpan: 2 }] }, { cells: [{}, {}] }] },
    ]);
  });

  it('reads the lists that Word copies as paragraphs', () => {
    const { blocks } = fromHtml('<p class="MsoListParagraph" style="mso-list:l0 level2 lfo1"><span style="mso-list:Ignore">a.<span>&nbsp;</span></span>item</p>', 200);
    expect(blocks).toMatchObject([{ style: 'ListParagraph', list: { level: 1 }, content: [{ text: 'item' }] }]);
  });
});
