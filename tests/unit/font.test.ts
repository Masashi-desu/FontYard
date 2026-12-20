import { strict as assert } from 'node:assert';
import { readFile, readdir } from 'node:fs/promises';
import { test } from 'node:test';
import { gunzipSync, inflateSync } from 'node:zlib';
import { yardSans } from '../../scripts/yard-sans/index.ts';
import { fontBytes } from '../../src/font/export.ts';
import { outlines, SCALE } from '../../src/font/geometry.ts';
import { cmap } from '../../src/font/tables.ts';
import { defaults, newGlyph, newProject, replaceGlyphs, validateProject } from '../../src/model.ts';

const font = replaceGlyphs(newProject('フォント ABC'), [
  newGlyph(32, defaults),
  { codePoint: 65, advance: 17.5, paths: [{ closed: true, kind: 'stroke', width: 2,
    points: [{ x: 2, y: 4 }, { x: 15, y: 4 }, { x: 15, y: 26 }, { x: 2, y: 26 }] }] },
  newGlyph(66, defaults),
  newGlyph(0x1f642, defaults),
]);

function sum(b: Buffer) {
  const padded = Buffer.concat([b, Buffer.alloc((4 - b.length % 4) % 4)]);
  let result = 0;
  for (let i = 0; i < padded.length; i += 4) result += padded.readUInt32BE(i);
  return result >>> 0;
}

function readTables(bytes: Buffer) {
  const woff = bytes.toString('ascii', 0, 4) === 'wOFF';
  const data = new Map<string, Buffer>();
  const n = bytes.readUInt16BE(woff ? 12 : 4);
  for (let j = 0; j < n; j++) {
    const dir = woff ? 44 + 20 * j : 12 + 16 * j;
    const tag = bytes.toString('ascii', dir, dir + 4);
    const offset = bytes.readUInt32BE(dir + (woff ? 4 : 8));
    const len = bytes.readUInt32BE(dir + 12);
    const check = bytes.readUInt32BE(dir + (woff ? 16 : 4));
    const size = woff ? bytes.readUInt32BE(dir + 8) : len;
    assert.equal(offset % 4, 0);
    assert.ok(offset + size <= bytes.length);
    let content = bytes.subarray(offset, offset + size);
    if (size < len) content = inflateSync(content);
    assert.equal(content.length, len);
    const copy = Buffer.from(content);
    if (tag === 'head') copy.writeUInt32BE(0, 8);
    assert.equal(sum(copy), check, tag);
    data.set(tag, content);
  }
  return data;
}

test('TTF tables have valid checksums, advances, .notdef, blank glyphs and counters', () => {
  assert.throws(() => fontBytes(newProject(), 'ttf'));
  const ttf = Buffer.from(fontBytes(font, 'ttf'));
  assert.equal(ttf.readUInt32BE(0), 0x00010000);
  assert.equal(sum(ttf), 0xb1b0afba);
  const tables = readTables(ttf);
  assert.deepEqual([...tables.keys()], ['OS/2','cmap','glyf','head','hhea','hmtx','loca','maxp','name','post']);
  const head = tables.get('head')!, loca = tables.get('loca')!, glyf = tables.get('glyf')!;
  assert.equal(head.readUInt32BE(12), 0x5f0f3cf5);
  assert.equal(head.readUInt16BE(18), 1024);
  assert.equal(head.readInt16BE(50), 1);
  assert.equal(tables.get('maxp')!.readUInt16BE(4), 5);
  assert.equal(tables.get('hhea')!.readUInt16BE(34), 5);
  assert.equal(tables.get('hmtx')!.readUInt16BE(8), 17.5 * 32);
  assert.equal(glyf.readInt16BE(0), 2);
  assert.equal(loca.readUInt32BE(4), loca.readUInt32BE(8));
  assert.equal(glyf.readInt16BE(loca.readUInt32BE(8)), 2);
  assert.equal(loca.readUInt32BE(20), glyf.length);
  const name = tables.get('name')!;
  const from = name.readUInt16BE(4);
  assert.equal(Buffer.from(name.subarray(from, from + name.readUInt16BE(14))).swap16().toString('utf16le'), font.name);
});

test('cmap encodes consecutive BMP glyphs and supplementary planes without inventing missing slots', () => {
  const table = Buffer.from(cmap(font.glyphs.map(g => g.codePoint)));
  assert.equal(table.readUInt16BE(2), 4);
  const small = table.subarray(table.readUInt32BE(8));
  assert.equal(small.readUInt16BE(0), 4);
  const n = small.readUInt16BE(6) / 2;
  assert.equal(n, 3);
  assert.equal(small.readUInt16BE(14 + 2), 66);
  assert.equal(small.readUInt16BE(16 + n * 2 + 2), 65);
  assert.equal((small.readInt16BE(16 + n * 4 + 2) + 65) & 65535, 2);
  const full = table.subarray(table.readUInt32BE(16));
  assert.equal(full.readUInt16BE(0), 12);
  assert.equal(full.readUInt32BE(12), 3);
  const groups = Array.from({ length: 3 }, (_, j) => [0,4,8].map(k => full.readUInt32BE(16 + 12*j + k)));
  assert.deepEqual(groups, [[32,32,1], [65,66,2], [0x1f642,0x1f642,4]]);
  for (const codes of [[0x10000, 0x10ffff], Array.from({ length: 9000 }, (_, i) => 2 * i)]) {
    const block = Buffer.from(cmap(codes));
    assert.equal(block.readUInt16BE(2), 2);
    assert.equal(block.readUInt16BE(block.readUInt32BE(8)), 12);
  }
});

test('WOFF is a lossless wrapper of the same TrueType tables', () => {
  const ttf = Buffer.from(fontBytes(font, 'ttf'));
  const woff = Buffer.from(fontBytes(font, 'woff'));
  assert.equal(woff.toString('ascii', 0, 4), 'wOFF');
  assert.equal(woff.readUInt32BE(8), woff.length);
  assert.equal(woff.readUInt32BE(16), ttf.length);
  assert.deepEqual(readTables(woff), readTables(ttf));
});

test('Yard Sans consists only of editable closed shapes and preserves every quadratic on export', () => {
  const project = yardSans();
  const { glyphs, settings } = project;
  assert.equal(glyphs.length, 470);
  assert.deepEqual(glyphs.filter(g => !g.paths.length).map(g => g.codePoint), [32, 160, 0x3000]);
  const tables = readTables(Buffer.from(fontBytes(project, 'ttf')));
  const glyf = tables.get('glyf')!, loca = tables.get('loca')!;
  for (const [i, g] of glyphs.entries()) {
    const char = String.fromCodePoint(g.codePoint);
    const start = loca.readUInt32BE((i + 1) * 4), end = loca.readUInt32BE((i + 2) * 4);
    if (!g.paths.length) {
      assert.equal(start, end, char);
      continue;
    }
    assert.ok(g.paths.some(path => path.kind === 'fill'), char);
    for (const path of g.paths) {
      assert.ok(path.closed && path.kind !== 'stroke' && !path.width && !path.cap, char);
      assert.equal(outlines({ ...g, paths: [{ ...path, kind: 'fill' }] }, settings).length, 1, char);
    }
    const n = glyf.readInt16BE(start);
    assert.equal(n, g.paths.length, char);
    const points = glyf.readUInt16BE(start + 8 + 2 * n) + 1;
    const flags = start + 12 + 2 * n + glyf.readUInt16BE(start + 10 + 2 * n);
    // The FontYard writer emits one flag byte per point, without repeats.
    const controls = glyf.subarray(flags, flags + points).filter(flag => !(flag & 1)).length;
    assert.equal(controls, g.paths.flatMap(p => p.points).filter(p => p.control).length, char);
  }
});

test('Yard Sans keeps nested components, voiced marks and symbol counters distinct', () => {
  const { glyphs, settings } = yardSans();
  const get = (char: string) => glyphs.find(g => g.codePoint === char.codePointAt(0))!;
  const filled = (char: string, x: number, y: number) => {
    let inside = false;
    for (const ring of outlines(get(char), settings)) {
      for (const [i, a] of ring.entries()) {
        const b = ring.at(i - 1)!;
        if ((a.Y > y * SCALE) === (b.Y > y * SCALE)) continue;
        if (x * SCALE < a.X + (b.X - a.X) * (y * SCALE - a.Y) / (b.Y - a.Y)) inside = !inside;
      }
    }
    return inside;
  };
  assert.ok(filled('囲', 12.7, 10.7) && !filled('囲', 16, 14));
  assert.ok(filled('個', 20, 10) && !filled('個', 20, 19));
  assert.ok(filled('同', 9, 18) && !filled('同', 16, 18));
  assert.equal(get('ヴ').paths.filter(p => p.kind === 'fill').length, 3);
  for (const c of 'あぬぽヴ同@&%8A') {
    const g = get(c);
    if (c !== 'ヴ') assert.ok(g.paths.some(p => p.kind === 'cutout'), c);
    assert.deepEqual(outlines(g, settings), outlines(g, { ...settings, strokeWidth: 8, cap: 'round' }), c);
  }
});

test('the bundled UI typeface can be rebuilt from its editable FontYard sample', async () => {
  const source = gunzipSync(await readFile('fonts/yard-sans.fontyard.gz'));
  const project = validateProject(JSON.parse(source.toString()));
  for (const ext of ['woff', 'ttf'] as const) {
    const bytes = Buffer.from(fontBytes(project, ext));
    assert.ok(bytes.equals(await readFile('fonts/yard-sans.' + ext)), ext + ' is stale');
  }
  const available = new Set(project.glyphs.map(g => String.fromCodePoint(g.codePoint)));
  const missing = new Set<string>();
  for (const dir of ['src', 'src/font', 'server']) {
    for (const file of await readdir(dir)) {
      if (!file.endsWith('.ts')) continue;
      const text = await readFile(dir + '/' + file, 'utf8');
      for (const c of text) if (c >= ' ' && !available.has(c)) missing.add(c);
    }
  }
  assert.deepEqual([...missing], [], 'missing UI glyphs');
});
