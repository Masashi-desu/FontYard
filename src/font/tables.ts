import { unicode, type Project } from '../model.ts';
import { concat, searchParams, Writer } from './binary.ts';
import { EM, SCALE, type InkContour, inkContours } from './geometry.ts';

export function nameTable(family: string) {
  const ps = [...family].map(char => /[a-z0-9-]/i.test(char) ? char :
    /\s/.test(char) ? '' : 'u' + char.codePointAt(0)!.toString(16)).join('').slice(0, 54) || 'FontYard';
  const names = [family, 'Regular', 'FontYard 1.000 ' + family, family + ' Regular', 'Version 1.000', ps + '-Regular'];
  const header = new Writer().u16(0, names.length, 6 + names.length * 12);
  const strings = new Writer();
  names.forEach((name, index) => {
    // Windows Unicode, en-US. JS code units already represent UTF-16.
    header.u16(3, 1, 0x409, index + 1, name.length * 2, strings.length);
    for (let i = 0; i < name.length; i++) strings.u16(name.charCodeAt(i));
  });
  return concat([header.bytes(), strings.bytes()]);
}

export function cmap(codes: number[]) {
  const groups: { start: number; end: number; index: number }[] = [];
  codes.forEach((cp, i) => {
    const last = groups.at(-1);
    if (last && last.end + 1 === cp) last.end = cp;
    else groups.push({ start: cp, end: cp, index: i + 1 });
  });
  const full = new Writer().u16(12, 0).u32(16 + groups.length * 12, 0, groups.length);
  for (const g of groups) full.u32(g.start, g.end, g.index);
  // Format 4 is limited to 65535 bytes and must terminate with a sentinel.
  const bmp = groups.filter(g => g.start < 0xffff).map(g => ({ ...g, end: Math.min(g.end, 0xfffe) }));
  bmp.push({ start: 0xffff, end: 0xffff, index: 0 });
  const n = bmp.length;
  const small = new Writer();
  const hasSmall = 16 + 8 * n <= 65535 && n > 1;
  if (hasSmall) {
    small.u16(4, 16 + 8 * n, 0, 2 * n, ...searchParams(n, 2));
    for (const g of bmp) small.u16(g.end);
    small.u16(0);
    for (const g of bmp) small.u16(g.start);
    for (const g of bmp) small.u16(g.index - g.start);
    for (const _g of bmp) small.u16(0);
  }
  const count = hasSmall ? 4 : 2;
  const offset = 4 + count * 8;
  const header = new Writer().u16(0, count);
  if (hasSmall) header.u16(0, 3).u32(offset);
  header.u16(0, 4).u32(offset + small.length);
  if (hasSmall) header.u16(3, 1).u32(offset);
  header.u16(3, 10).u32(offset + small.length);
  return concat([header.bytes(), small.bytes(), full.bytes()]);
}

function simpleGlyph(contours: InkContour[], baseline: number, advance: number, codePoint: number) {
  const points = contours.flat();
  const body = new Writer();
  const metrics = { xMin: 0, xMax: 0, yMin: 0, yMax: 0, advance, points: points.length, contours: contours.length };
  if (!points.length) return { ...metrics, bytes: body.bytes() };
  if (points.length > 65535 || contours.length > 32767) throw new Error(unicode(codePoint) + ' の輪郭が複雑すぎます。');
  const xs = points.map(p => p.X);
  const ys = points.map(p => baseline - p.Y);
  metrics.xMin = Math.min(...xs);
  metrics.xMax = Math.max(...xs);
  metrics.yMin = Math.min(...ys);
  metrics.yMax = Math.max(...ys);
  body.u16(contours.length, metrics.xMin, metrics.yMin, metrics.xMax, metrics.yMax);
  let end = -1;
  for (const contour of contours) body.u16(end += contour.length);
  body.u16(0); // No hinting instructions
  const xBytes = new Writer(), yBytes = new Writer();
  function delta(out: Writer, diff: number, short: number, positiveOrSame: number) {
    if (diff === 0) return positiveOrSame;
    if (Math.abs(diff) <= 255) {
      out.byte(Math.abs(diff));
      return short | (diff > 0 ? positiveOrSame : 0);
    }
    out.u16(diff);
    return 0;
  }
  for (let i = 0; i < points.length; i++) {
    const x = delta(xBytes, xs[i] - (xs[i - 1] ?? 0), 2, 16);
    const y = delta(yBytes, ys[i] - (ys[i - 1] ?? 0), 4, 32);
    body.byte((points[i].control ? 0 : 1) | x | y);
  }
  return { ...metrics, bytes: concat([body.bytes(), xBytes.bytes(), yBytes.bytes()]) };
}

function unicodeRanges(codes: number[]) {
  const bits = [0, 0, 0, 0];
  const ranges = [
    [0, 0, 0x7f], [1, 0x80, 0xff], [2, 0x100, 0x17f], [3, 0x180, 0x24f],
    [7, 0x370, 0x3ff], [9, 0x400, 0x52f], [11, 0x590, 0x5ff], [13, 0x600, 0x6ff],
    [31, 0x2000, 0x206f], [37, 0x2190, 0x21ff], [38, 0x2200, 0x22ff],
    [42, 0x2460, 0x24ff], [45, 0x25a0, 0x25ff],
    [46, 0x2600, 0x26ff], [47, 0x2700, 0x27bf], [48, 0x3000, 0x303f],
    [49, 0x3040, 0x309f], [50, 0x30a0, 0x30ff], [56, 0xac00, 0xd7af],
    [57, 0x10000, 0x10ffff], [59, 0x3400, 0x9fff], [60, 0xe000, 0xf8ff], [68, 0xff00, 0xffef],
  ];
  for (const [bit, from, to] of ranges) {
    if (codes.some(cp => cp >= from && cp <= to)) bits[bit >>> 5] |= 1 << (bit % 32);
  }
  return bits;
}

export function makeTables(project: Project) {
  const { glyphs, settings } = project;
  if (!glyphs.length) throw new Error('書き出す文字がありません。グリフを作成してください。');
  const codes = glyphs.map(g => g.codePoint);
  const asc = Math.round(settings.baseline * SCALE), desc = asc - EM;
  // A visible .notdef at glyph ID zero. The inner contour winds in reverse.
  const box = (x1: number, y1: number, x2: number, y2: number) =>
    [{ X: x1, Y: y1 }, { X: x2, Y: y1 }, { X: x2, Y: y2 }, { X: x1, Y: y2 }];
  const missing = simpleGlyph([box(64, 128, 576, 832), box(116, 180, 524, 780).reverse()], asc, 640, 0);
  const items = [missing, ...glyphs.map(g => simpleGlyph(
    inkContours(g, settings), asc, Math.round(g.advance * SCALE), g.codePoint,
  ))];
  const hmtx = new Writer(), loca = new Writer();
  let offset = 0;
  for (const g of items) {
    hmtx.u16(g.advance, g.xMin);
    loca.u32(offset);
    offset += Math.ceil(g.bytes.length / 4) * 4;
  }
  loca.u32(offset);
  const ink = items.filter(g => g.points);
  const xMin = Math.min(...ink.map(g => g.xMin)), yMin = Math.min(...ink.map(g => g.yMin));
  const xMax = Math.max(...ink.map(g => g.xMax)), yMax = Math.max(...ink.map(g => g.yMax));
  const rsb = Math.min(...ink.map(g => g.advance - g.xMax));
  const adv = items.map(g => g.advance).filter(a => a > 0);
  const avg = Math.round(adv.reduce((a, b) => a + b, 0) / adv.length);
  const created = Date.UTC(2026, 0, 1) / 1000 + 2082844800; // Reproducible OpenType epoch timestamp
  const head = new Writer().u32(0x10000, 0x10000, 0, 0x5f0f3cf5).u16(3, EM)
    .u32(0, created, 0, created).u16(xMin, yMin, xMax, yMax, 0, 8, 2, 1, 0);
  const hhea = new Writer().u32(0x10000).u16(asc, desc, 0, Math.max(...adv), xMin, rsb, xMax,
    1, 0, 0, 0, 0, 0, 0, 0, items.length);
  const maxp = new Writer().u32(0x10000).u16(items.length,
    Math.max(...ink.map(g => g.points)), Math.max(...ink.map(g => g.contours)),
    0, 0, 1, 0, 0, 0, 0, 0, 0, 0, 0);
  const os2 = new Writer().u16(4, avg, 400, 5, 0, 666, 614, 0, 143, 666, 614, 0, 491, 54, 290, 0)
    .u16(0, 0, 0, 0, 0).u32(...unicodeRanges(codes)).tag('FYRD')
    .u16(0xc0, Math.min(65535, codes[0]), Math.min(65535, codes.at(-1)!),
      asc, desc, 0, Math.max(yMax, asc), Math.max(-yMin, -desc))
    .u32((codes.includes(65) ? 1 : 0) | (codes.includes(0x3042) ? 1 << 17 : 0), 0)
    .u16(asc - Math.round(settings.xLine*SCALE), asc - Math.round(settings.capLine*SCALE), 0, 32, 1);
  const post = new Writer().u32(0x30000, 0).u16(-90, 56).u32(0, 0, 0, 0, 0);
  return {
    'OS/2': os2.bytes(), cmap: cmap(codes), glyf: concat(items.map(g => g.bytes), true),
    head: head.bytes(), hhea: hhea.bytes(), hmtx: hmtx.bytes(), loca: loca.bytes(),
    maxp: maxp.bytes(), name: nameTable(project.name), post: post.bytes(),
  };
}
