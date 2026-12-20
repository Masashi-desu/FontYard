import { isScalar, MAX_CODE, parseCode, type Glyph } from './model.ts';

const range = (a: number, b: number) => Array.from({ length: b - a + 1 }, (_, i) => a + i);
const alphabet = range(65, 90).concat(range(97, 122));
const numbers = range(48, 57);
const punctuation = range(32, 47).concat(range(58, 64), range(91, 96), range(123, 126));
const latin = [...alphabet, ...numbers, ...punctuation, ...range(160, 255)];
const kana = range(0x3040, 0x30ff);
const common = [...latin, ...kana, ...range(0x3000, 0x303f)];

export const categories = {
  common: '基本セット', latin: 'ラテン文字', alphabet: '英字', numbers: '数字', punctuation: '記号',
  hiragana: 'ひらがな', katakana: 'カタカナ', cjk: '漢字', greek: 'ギリシャ文字', cyrillic: 'キリル文字',
  symbols: '矢印・記号', emoji: '絵文字', private: '私用領域', unicode: '全Unicode',
} as const;
export type Category = keyof typeof categories;
export type Status = 'all' | 'set' | 'empty';
export type Filter = { category: Category; status: Status; query: string; page: number };
export const defaultFilter: Filter = { category: 'common', status: 'all', query: '', page: 0 };

type Span = { start: number; end: number };
const groups: Record<Exclude<Category, 'common'>, number[] | Span> = {
  latin, alphabet, numbers, punctuation,
  hiragana: range(0x3040, 0x309f), katakana: range(0x30a0, 0x30ff),
  cjk: { start: 0x4e00, end: 0x9fff }, greek: range(0x370, 0x3ff), cyrillic: range(0x400, 0x4ff),
  symbols: { start: 0x2190, end: 0x27bf }, emoji: { start: 0x1f300, end: 0x1faff },
  private: { start: 0xe000, end: 0xf8ff }, unicode: { start: 0, end: MAX_CODE },
};

function search(query: string): number[] | Span {
  const value = [...query].length === 1 ? query : query.trim();
  const characters = value.match(/^(.)\s*(?:-|\.\.|–)\s*(.)$/u);
  if (characters) {
    const start = characters[1].codePointAt(0)!, end = characters[2].codePointAt(0)!;
    return isScalar(start) && isScalar(end) && start <= end ? { start, end } : [];
  }
  const match = value.match(/^((?:U\+|0x)?[a-f\d]{1,6})\s*(?:-|\.\.|–)\s*((?:U\+|0x)?[a-f\d]{1,6})$/i);
  if (match) {
    const [start, end] = match.slice(1).map(s => parseInt(s.replace(/^U\+/i, ''), 16));
    return start <= end && end <= MAX_CODE ? { start, end } : [];
  }
  const code = parseCode(value);
  if (code !== undefined) return [code];
  if (/^(U\+|0x)|^[\da-f]{4,6}$/i.test(value)) return [];
  return [...new Set([...value].map(c => c.codePointAt(0)!).filter(isScalar))];
}

// Keep the complete common set scrollable. Large Unicode blocks are paged
// instead of allocating a million code points and DOM nodes.
export const PAGE_SIZE = 256;
export function browse(glyphs: Glyph[], filter: Filter) {
  const set = new Set(glyphs.map(g => g.codePoint));
  const group = filter.query ? search(filter.query) : filter.category === 'common'
    ? [...new Set([...common, ...set])] : groups[filter.category];
  const allowed = (cp: number) => filter.status === 'all' || set.has(cp) === (filter.status === 'set');
  if (Array.isArray(group)) {
    const filtered = group.filter(allowed);
    const size = group.length > 1024 ? PAGE_SIZE : Math.max(1, group.length);
    const pages = Math.max(1, Math.ceil(filtered.length / size));
    const page = Math.max(0, Math.min(filter.page, pages - 1));
    return {
      codes: filtered.slice(page * size, (page + 1) * size),
      count: filtered.length, total: group.length, assigned: group.filter(cp => set.has(cp)).length,
      page, pages,
    };
  }
  const { start, end } = group;
  const skip = Math.max(0, Math.min(end, 0xdfff) - Math.max(start, 0xd800) + 1);
  const total = end - start + 1 - skip;
  const inRange = [...set].filter(cp => cp >= start && cp <= end).sort((a, b) => a - b);
  const assigned = inRange.length;
  const count = filter.status === 'set' ? assigned : filter.status === 'empty' ? total - assigned : total;
  const pages = Math.max(1, Math.ceil(count / PAGE_SIZE));
  const page = Math.max(0, Math.min(filter.page, pages - 1));
  const offset = page * PAGE_SIZE;
  const codes: number[] = [];
  if (filter.status === 'set') {
    codes.push(...inRange.slice(offset, offset + PAGE_SIZE));
  } else {
    // Locate the first visible scalar, accounting for excluded glyphs and the surrogate gap.
    let first = start + offset;
    const skipGap = () => { if (skip && first >= Math.max(start, 0xd800)) first += skip; };
    skipGap();
    if (filter.status === 'empty') {
      for (const cp of inRange) {
        if (cp > first) break;
        if (++first === 0xd800) first = 0xe000;
      }
    }
    for (let i = first; i <= end && codes.length < PAGE_SIZE; i++) {
      if (isScalar(i) && allowed(i)) codes.push(i);
    }
  }
  return { codes, count, assigned, total, page, pages };
}

type Page = ReturnType<typeof browse>;

// Follow the list as it was when the editor opened. Drawing in an empty slot
// must not shift the remaining entries in an "empty" result set mid-session.
export function adjacent(glyphs: Glyph[], filter: Filter, view: Page | undefined, code: number, step: 1 | -1):
  { code: number; view?: Page } | null {
  const index = view?.codes.indexOf(code) ?? -1;
  if (!view || index < 0 || view.count === 1) {
    const next = code + step;
    if (next === 0xd800) return { code: 0xe000 };
    if (next === 0xdfff) return { code: 0xd7ff };
    return isScalar(next) ? { code: next } : null;
  }
  const next = view.codes[index + step];
  if (next !== undefined) return { code: next };
  const page = view.page + step;
  if (page < 0 || page >= view.pages) return null;
  const target = browse(glyphs, { ...filter, page });
  const value = step === 1 ? target.codes[0] : target.codes.at(-1);
  return value === undefined ? null : { code: value, view: target };
}

export function displayCharacter(cp: number) {
  const char = String.fromCodePoint(cp);
  if (cp === 32 || cp === 160 || cp === 0x3000) return 'Space';
  if (/\p{C}|\p{Z}/u.test(char)) return '';
  return char;
}

// Keep invisible characters and standalone combining marks legible in the reference cell.
export function referenceCharacter(cp: number) {
  const char = String.fromCodePoint(cp);
  if (/\p{Zs}/u.test(char)) return '\u2423';
  if (/[\p{C}\p{Z}\p{Default_Ignorable_Code_Point}]/u.test(char)) return '–';
  return /\p{M}/u.test(char) ? '\u25CC' + char : char;
}
