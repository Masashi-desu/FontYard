import { zlibSync } from 'fflate';
import type { Project } from '../model.ts';
import { aligned, checksum, concat, searchParams, Writer, type Bytes } from './binary.ts';
import { makeTables } from './tables.ts';

export type FontFormat = 'ttf' | 'woff';
const version = 0x00010000;

/** Write a TrueType sfnt or its losslessly compressed WOFF 1.0 container. */
export function fontBytes(project: Project, format: FontFormat): Bytes {
  const parts = Object.entries(makeTables(project)).sort(([a], [b]) => a < b ? -1 : 1);
  const count = parts.length;
  const dir = new Writer().u32(version).u16(count, ...searchParams(count, 16));
  let size = 12 + 16 * count, sum = 0;
  const tables = parts.map(([tag, data]) => {
    const check = checksum(data);
    dir.tag(tag).u32(check, size, data.length);
    size += aligned(data.length);
    sum = (sum + check) >>> 0;
    return { tag, data, check };
  });
  const header = dir.bytes();
  const head = tables.find(t => t.tag === 'head')!.data;
  new DataView(head.buffer).setUint32(8, (0xb1b0afba - checksum(header) - sum) >>> 0);
  if (format === 'ttf') return concat([header, ...tables.map(t => t.data)], true);
  const directory = new Writer();
  let offset = 44 + 20 * count;
  const blocks = tables.map(({ tag, data, check }) => {
    const zipped = zlibSync(data);
    const block = zipped.length < data.length ? zipped : data;
    directory.tag(tag).u32(offset, block.length, data.length, check);
    offset += aligned(block.length);
    return block;
  });
  const woff = new Writer().tag('wOFF').u32(version, offset).u16(count, 0).u32(size).u16(1, 0).u32(0, 0, 0, 0, 0);
  return concat([woff.bytes(), directory.bytes(), ...blocks], true);
}
