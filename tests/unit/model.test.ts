import { strict as assert } from 'node:assert';
import { test } from 'node:test';
import {
  configure, defaults, glyphSchema, isScalar, newGlyph, newProject, parseCode, pathSchema,
  replaceGlyphs, serializeProject, unicode, validateProject, withoutGlyph,
} from '../../src/model.ts';
import { adjacent, browse, defaultFilter, displayCharacter, referenceCharacter, PAGE_SIZE, type Filter } from '../../src/unicode.ts';

test('Unicode scalars, not UTF-16 code units, identify slots', () => {
  for (const v of ['🙂', 'U+1F642', '1f642', '0x1f642', ' u+1f642 ']) assert.equal(parseCode(v), 0x1f642);
  assert.equal(parseCode(' '), 32);
  assert.equal(parseCode('A'), 65);
  assert.equal(parseCode('7'), 55);
  assert.equal(parseCode('0041'), 65);
  for (const v of ['', 'U+', 'U+D800', 'DFFF', 'U+110000', '👍🏽', '\udbff']) assert.equal(parseCode(v), undefined);
  assert.equal(unicode(0), 'U+0000');
  assert.equal(unicode(0x10ffff), 'U+10FFFF');
  assert.equal(isScalar(-1), false);
  assert.equal(isScalar(1.5), false);
  assert.equal(displayCharacter(0x3000), 'Space');
  assert.equal(displayCharacter(0), '');
  assert.equal(displayCharacter(0x3042), 'あ');
});

test('reference cells preserve real characters and give invisible slots a readable marker', () => {
  for (const char of ['A', 'あ', '🌉', '<', 'א']) assert.equal(referenceCharacter(char.codePointAt(0)!), char);
  for (const cp of [0x20, 0xa0, 0x2002, 0x3000]) assert.equal(referenceCharacter(cp), '\u2423');
  for (const cp of [0, 0x200d, 0x202e, 0xe000, 0xfe0f, 0x10ffff]) assert.equal(referenceCharacter(cp), '–');
  assert.equal(referenceCharacter(0x3099), '\u25cc\u3099');
});

test('project validation sorts glyphs and rejects duplicate slots and invalid guides', () => {
  const a = newGlyph(65, defaults);
  const z = newGlyph(90, defaults);
  const p = newProject('  Test  ');
  assert.equal(p.name, 'Test');
  const q = validateProject({ ...p, glyphs: [z, a] });
  assert.deepEqual(q.glyphs, [a, z]);
  assert.throws(() => validateProject({ ...p, glyphs: [a, a] }), /U\+0041/);
  assert.throws(() => validateProject({ ...p, version: 2 }));
  assert.throws(() => configure(p, { capLine: 10, xLine: 9 }));
  assert.throws(() => configure(p, { baseline: 12, xLine: 12 }));
  assert.throws(() => configure(p, { name: ' ' }));
  const r = configure(q, { name: 'かな', strokeWidth: 2, cap: 'round' });
  assert.equal(r.glyphs, q.glyphs);
  assert.equal(r.settings.strokeWidth, 2);
  assert.equal(q.settings.strokeWidth, defaults.strokeWidth);
  const json = serializeProject(r);
  assert.equal(json, serializeProject(validateProject(JSON.parse(json))));
});

test('adding, changing and removing a glyph keeps earlier undo snapshots untouched', () => {
  const p = newProject();
  const q = replaceGlyphs(p, [newGlyph(0x4e00, defaults), newGlyph(32, defaults)]);
  const r = replaceGlyphs(q, [{ ...q.glyphs[0], advance: 0 }, newGlyph(0x41, defaults)]);
  assert.deepEqual(p.glyphs, []);
  assert.equal(q.glyphs[0].advance, 8);
  assert.equal(r.glyphs[0].advance, 0);
  assert.equal(r.glyphs[1].advance, defaults.defaultAdvance);
  assert.equal(r.glyphs[2].advance, 32);
  assert.equal(q.glyphs[1], r.glyphs[2]);
  assert.equal(withoutGlyph(r, 32).glyphs.length, 2);
  assert.equal(r.glyphs.length, 3);
  assert.throws(() => replaceGlyphs(q, [newGlyph(65, defaults), newGlyph(0xd800, defaults)]));
  assert.equal(q.glyphs.length, 2);
});

test('path defaults, explicit blanks and quadratic controls validate as a unit', () => {
  const a = { x: 0, y: 0 }, b = { x: 32, y: 32 }, c = { x: 1, y: 12, control: true };
  assert.deepEqual(pathSchema.parse({ points: [a, c, b] }), { points: [a, c, b], closed: false, kind: 'stroke' });
  assert.doesNotThrow(() => pathSchema.parse({ points: [a, b, c], closed: true, kind: 'fill' }));
  for (const path of [
    { points: [a, a] }, { points: [a, b, a], closed: true }, { points: [a, b], closed: true },
    { points: [a, b], kind: 'cutout' }, { points: [c, b] }, { points: [a, c, c, b] },
    { points: [a, c] }, { points: [a, { x: -1, y: 1 }] }, { points: [a, b], width: 0 },
  ]) assert.equal(pathSchema.safeParse(path).success, false);
  const blank = { codePoint: 32, advance: 6, paths: [] };
  assert.deepEqual(glyphSchema.parse(blank), blank);
  assert.throws(() => glyphSchema.parse({ ...blank, advance: 49 }));
  assert.throws(() => glyphSchema.parse({ ...blank, codePoint: 0xdfff }));
});

const slots = [0, 32, 65, 66, 0x3042, 0x1f642, 0x10ffff].map(c => newGlyph(c, defaults));
const list = (options: Partial<Filter>) => browse(slots, { ...defaultFilter, ...options });

test('assigned blanks count as set, empty slots stay visible and common includes custom glyphs', () => {
  assert.deepEqual(list({ category: 'alphabet' }).codes.slice(0, 3), [65, 66, 67]);
  assert.equal(list({ category: 'alphabet', status: 'empty' }).count, 50);
  assert.deepEqual(list({ category: 'alphabet', status: 'set' }).codes, [65, 66]);
  assert.equal(list({ status: 'set' }).count, slots.length);
  assert.equal(list({ query: ' ', status: 'set' }).assigned, 1);
  assert.equal(list({ query: ' ', status: 'empty' }).count, 0);
  assert.deepEqual(list({ query: 'ひ🙂あひ', category: 'alphabet' }).codes, [0x3072, 0x1f642, 0x3042]);
  assert.deepEqual(list({ query: 'U+0041..U+0044', status: 'empty' }).codes, [67, 68]);
  assert.deepEqual(list({ query: 'A-D' }).codes, [65, 66, 67, 68]);
  assert.equal(list({ query: '0-9' }).codes[0], 48);
  assert.equal(list({ query: 'あ-お' }).codes.at(-1), 0x304a);
  assert.deepEqual(list({ query: 'U+1F642' }).codes, [0x1f642]);
  assert.deepEqual(list({ query: 'U+D800' }).codes, []);
  assert.deepEqual(list({ query: 'U+FFFF-U+0099' }).codes, []);
});

test('Unicode paging covers both edges, skips surrogate ranges and clamps stale pages', () => {
  const u = list({ category: 'unicode' });
  assert.equal(u.total, 0x110000 - 0x800);
  assert.equal(u.count, u.total);
  assert.equal(u.pages, u.total / PAGE_SIZE);
  assert.equal(list({ category: 'unicode', page: 216 }).codes[0], 0xe000);
  assert.equal(list({ category: 'unicode', page: 5000 }).codes.at(-1), 0x10ffff);
  assert.deepEqual(list({ query: 'D7FF-E001' }).codes, [0xd7ff, 0xe000, 0xe001]);
  assert.deepEqual(list({ query: 'D900-E001' }).codes, [0xe000, 0xe001]);
  assert.deepEqual(list({ query: 'D800-DFFF' }).codes, []);
  assert.deepEqual(list({ category: 'unicode', status: 'set' }).codes, slots.map(g => g.codePoint));
});

test('filtered pages neither skip nor repeat slots across the surrogate gap', () => {
  const codes = Array.from({ length: 0xe360 - 0xd500 + 1 }, (_, i) => 0xd500 + i).filter(isScalar);
  const glyphs = codes.filter(c => c % 3 === 0 || c % 13 === 0).map(c => newGlyph(c, defaults));
  for (const status of ['all', 'set', 'empty'] as const) {
    const filter: Filter = { ...defaultFilter, status, query: 'D500-E360' };
    const { count, pages } = browse(glyphs, filter);
    const combined = Array.from({ length: pages }, (_, page) => browse(glyphs, { ...filter, page }).codes).flat();
    const expected = codes.filter(c => status === 'all' || glyphs.some(g => g.codePoint === c) === (status === 'set'));
    assert.equal(count, expected.length);
    assert.deepEqual(combined, expected);
  }
});

test('next and previous glyph follow filtered pages in both directions', () => {
  const filter: Filter = { ...defaultFilter, category: 'unicode', status: 'empty' };
  const first = list(filter);
  const next = adjacent(slots, filter, first, first.codes.at(-1)!, 1);
  assert.ok(next?.view);
  assert.equal(next.code, first.codes.at(-1)! + 1);
  assert.equal(next.view.page, 1);
  assert.equal(adjacent(slots, filter, next.view, next.code, -1)?.code, first.codes.at(-1));
  assert.equal(adjacent(slots, filter, first, first.codes[0], -1), null);
  const end = list({ ...filter, page: 5000 });
  assert.equal(adjacent(slots, filter, end, end.codes.at(-1)!, 1), null);
  assert.equal(adjacent(slots, filter, undefined, 0xd7ff, 1)?.code, 0xe000);
  assert.equal(adjacent(slots, filter, undefined, 0xe000, -1)?.code, 0xd7ff);
  assert.equal(adjacent(slots, filter, undefined, 0x10ffff, 1), null);
});
