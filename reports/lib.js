// Shared helpers for the milestone reports (same look as the Milestone 1 design document).
const fs = require('fs');
const {
  Document, Packer, Paragraph, TextRun, Table, TableRow, TableCell, WidthType, ShadingType,
  HeadingLevel, AlignmentType, BorderStyle, LevelFormat, Footer, PageNumber, ImageRun,
} = require('docx');

const FONT = 'Arial';
const W = 9360; // content width, US Letter with 1" margins (DXA)
const GREEN = '24452F';

const t = (text, o = {}) => new TextRun({ text, font: FONT, size: o.size || 21, bold: o.bold, italics: o.italics, color: o.color });

// Inline **bold** and `code` support inside a string.
function runs(str, o = {}) {
  const out = [];
  const re = /(\*\*[^*]+\*\*|`[^`]+`)/g;
  let last = 0, m;
  while ((m = re.exec(str))) {
    if (m.index > last) out.push(t(str.slice(last, m.index), o));
    const s = m[0];
    if (s.startsWith('**')) out.push(t(s.slice(2, -2), { ...o, bold: true }));
    else out.push(new TextRun({ text: s.slice(1, -1), font: 'Courier New', size: (o.size || 21) - 2, color: '1F4E79' }));
    last = m.index + s.length;
  }
  if (last < str.length) out.push(t(str.slice(last), o));
  return out;
}

const p = (str, o = {}) => new Paragraph({ children: runs(str, o), spacing: { after: 100 }, alignment: o.align });
const h1 = (s) => new Paragraph({ heading: HeadingLevel.HEADING_1, children: [new TextRun({ text: s, font: FONT })] });
const h2 = (s) => new Paragraph({ heading: HeadingLevel.HEADING_2, children: [new TextRun({ text: s, font: FONT })] });
const h3 = (s) => new Paragraph({ heading: HeadingLevel.HEADING_3, children: [new TextRun({ text: s, font: FONT })] });
const bullet = (str, level = 0) => new Paragraph({ numbering: { reference: 'bullets', level }, children: runs(str), spacing: { after: 40 } });
const num = (str, ref = 'steps') => new Paragraph({ numbering: { reference: ref, level: 0 }, children: runs(str), spacing: { after: 40 } });

const border = { style: BorderStyle.SINGLE, size: 4, color: 'BFBFBF' };
const borders = { top: border, bottom: border, left: border, right: border };

// rows: array of arrays of strings; first row = header. widths: relative numbers.
function table(rows, widths, o = {}) {
  const total = widths.reduce((a, b) => a + b, 0);
  const cols = widths.map((w) => Math.round((w / total) * W));
  cols[cols.length - 1] += W - cols.reduce((a, b) => a + b, 0);
  return new Table({
    width: { size: W, type: WidthType.DXA },
    columnWidths: cols,
    rows: rows.map((r, i) => new TableRow({
      tableHeader: i === 0,
      cantSplit: true,
      children: r.map((c, j) => new TableCell({
        borders,
        width: { size: cols[j], type: WidthType.DXA },
        shading: i === 0 ? { fill: GREEN, type: ShadingType.CLEAR, color: 'auto' } : (o.zebra !== false && i % 2 === 0 ? { fill: 'F3F1EA', type: ShadingType.CLEAR, color: 'auto' } : undefined),
        margins: { top: 50, bottom: 50, left: 90, right: 90 },
        children: String(c).split('\n').map((line) => new Paragraph({ children: runs(line, { size: 18, bold: i === 0 ? true : undefined, color: i === 0 ? 'FFFFFF' : undefined }) })),
      })),
    })),
  });
}

// Command output / log excerpt, monospaced on a grey background.
function code(text, label) {
  const lines = String(text).replace(/\t/g, '  ').split('\n');
  const out = [];
  if (label) out.push(new Paragraph({ children: [t(label, { bold: true, size: 18, color: '555555' })], spacing: { before: 80, after: 20 } }));
  out.push(new Table({
    width: { size: W, type: WidthType.DXA },
    columnWidths: [W],
    rows: [new TableRow({ children: [new TableCell({
      borders, width: { size: W, type: WidthType.DXA },
      shading: { fill: 'F4F4F4', type: ShadingType.CLEAR, color: 'auto' },
      margins: { top: 60, bottom: 60, left: 100, right: 100 },
      children: lines.map((l) => new Paragraph({ children: [new TextRun({ text: l || ' ', font: 'Courier New', size: 15 })] })),
    })] })],
  }));
  out.push(new Paragraph({ children: [], spacing: { after: 60 } }));
  return out;
}

// "Evidence: ..." line, labeled with the requirement ID (rubric: evidence must be labeled).
const evidence = (id, str) => new Paragraph({ children: [t(`Evidence ${id}: `, { bold: true, color: GREEN }), ...runs(str)], spacing: { after: 120 } });
const note = (str) => new Paragraph({ children: runs(str, { italics: true, color: '7F4F00' }), spacing: { after: 120 } });

function image(path, width, height) {
  return new Paragraph({ alignment: AlignmentType.CENTER, children: [new ImageRun({ type: 'png', data: fs.readFileSync(path), transformation: { width, height } })] });
}

function build(file, title, children) {
  const doc = new Document({
    creator: 'Ivan Vakal',
    title,
    styles: {
      default: { document: { run: { font: FONT, size: 21 } } },
      paragraphStyles: [
        { id: 'Heading1', name: 'Heading 1', basedOn: 'Normal', next: 'Normal', quickFormat: true, run: { font: FONT, size: 30, bold: true, color: GREEN }, paragraph: { spacing: { before: 320, after: 140 }, keepNext: true, outlineLevel: 0 } },
        { id: 'Heading2', name: 'Heading 2', basedOn: 'Normal', next: 'Normal', quickFormat: true, run: { font: FONT, size: 25, bold: true, color: GREEN }, paragraph: { spacing: { before: 240, after: 100 }, keepNext: true, outlineLevel: 1 } },
        { id: 'Heading3', name: 'Heading 3', basedOn: 'Normal', next: 'Normal', quickFormat: true, run: { font: FONT, size: 22, bold: true, color: '333333' }, paragraph: { spacing: { before: 180, after: 80 }, keepNext: true, outlineLevel: 2 } },
      ],
    },
    numbering: {
      config: [
        { reference: 'bullets', levels: [0, 1].map((level) => ({ level, format: LevelFormat.BULLET, text: level ? '–' : '•', alignment: AlignmentType.LEFT, style: { paragraph: { indent: { left: 540 + level * 360, hanging: 270 } } } })) },
        ...Array.from({ length: 12 }, (_, i) => ({ reference: i ? `steps${i}` : 'steps', levels: [{ level: 0, format: LevelFormat.DECIMAL, text: '%1.', alignment: AlignmentType.LEFT, style: { paragraph: { indent: { left: 540, hanging: 300 } } } }] })),
      ],
    },
    sections: [{
      properties: { page: { size: { width: 12240, height: 15840 }, margin: { top: 1440, bottom: 1440, left: 1440, right: 1440 } } },
      footers: { default: new Footer({ children: [new Paragraph({ alignment: AlignmentType.CENTER, children: [t(`${title} · Ivan Vakal · page `, { size: 16, color: '777777' }), new TextRun({ children: [PageNumber.CURRENT], font: FONT, size: 16, color: '777777' })] })] }) },
      children,
    }],
  });
  return Packer.toBuffer(doc).then((b) => fs.writeFileSync(file, b));
}

module.exports = { p, h1, h2, h3, bullet, num, table, code, evidence, note, image, build, t, runs, Paragraph, TextRun, AlignmentType };
