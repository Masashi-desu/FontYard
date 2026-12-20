export type Bytes = Uint8Array<ArrayBuffer>;

/** Big-endian numbers, including two's complement signed fields. */
export class Writer {
  data: number[] = [];
  get length() { return this.data.length; }
  byte(value: number) { this.data.push(value & 255); return this; }
  u16(...values: number[]) {
    for (const v of values) this.byte(v >>> 8).byte(v);
    return this;
  }
  u32(...values: number[]) {
    for (const v of values) this.u16(v >>> 16, v);
    return this;
  }
  tag(s: string) {
    for (let i = 0; i < s.length; i++) this.byte(s.charCodeAt(i));
    return this;
  }
  bytes(): Bytes { return Uint8Array.from(this.data); }
}

export const aligned = (length: number) => Math.ceil(length / 4) * 4;

export function concat(parts: Bytes[], pad = false): Bytes {
  const result = new Uint8Array(parts.reduce((n, p) => n + (pad ? aligned(p.length) : p.length), 0));
  let offset = 0;
  for (const p of parts) {
    result.set(p, offset);
    offset += pad ? aligned(p.length) : p.length;
  }
  return result;
}

export function checksum(bytes: Uint8Array) {
  let sum = 0;
  for (let i = 0; i < bytes.length; i += 4) {
    const word = bytes[i] << 24 | bytes[i + 1] << 16 | bytes[i + 2] << 8 | bytes[i + 3];
    sum = (sum + word) >>> 0;
  }
  return sum;
}

export function searchParams(count: number, unit: number) {
  const exponent = Math.floor(Math.log2(count));
  const size = 2 ** exponent * unit;
  return [size, exponent, count * unit - size];
}
